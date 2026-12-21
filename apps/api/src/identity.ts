// Identité (étape 0.9) : invitation → activation → mot de passe → PIN par appareil ; session unique ;
// jetons opaques hachés ; 2FA TOTP obligatoire pour la plateforme ; limitation des tentatives.
import { randomBytes, randomInt } from 'node:crypto';
import {
  approvalKeyAad,
  open,
  seal,
  securityPolicy,
  withClub,
  type PolicyVersion,
} from '@noctis/db';
import { passwordMinFor, type SecurityPolicy } from '@noctis/domain';
import type pg from 'pg';
import {
  base32,
  dummyHash,
  hashSecret,
  newToken,
  passwordProblem,
  pinProblem,
  sha256,
  verifySecret,
  verifyTotp,
} from './crypto.ts';
import { ApiError, forbidden, notFound, unauthorized } from './errors.ts';
import type { Logger } from './logger.ts';
import { Throttle, tooMany } from './throttle.ts';

export type Scope = 'full' | 'mfa_setup';
/** D35 : session personnelle, ou ouverte sur le téléphone d'une autre personne (limitée à la soirée). */
export type SessionKind = 'personal' | 'borrowed';

/** Message de refus selon le motif de fermeture de la session (aucune donnée personnelle). */
function revokedError(reason: string | null): ApiError {
  switch (reason) {
    case 'night_ended':
      return unauthorized(
        'SESSION_ENDED',
        'Session sur téléphone emprunté terminée avec la soirée : reconnectez-vous sur votre téléphone',
      );
    case 'logout':
      return unauthorized('SESSION_REVOKED', 'Session fermée : reconnectez-vous');
    case 'replaced':
      return unauthorized(
        'SESSION_REPLACED',
        'Session fermée : une connexion a eu lieu sur un autre appareil',
      );
    case 'refresh_reuse':
      return unauthorized('SESSION_REVOKED', 'Session fermée par sécurité : reconnectez-vous');
    case 'recovery':
      return unauthorized(
        'SESSION_PASSWORD_RESET',
        'Session fermée : le mot de passe a été réinitialisé. Reconnectez-vous ; vos saisies en attente restent sur ce téléphone',
      );
    default:
      return unauthorized('SESSION_REVOKED', 'Session fermée : une autre connexion a eu lieu');
  }
}

export interface AuthContext {
  sessionId: string;
  accountId: string;
  deviceId: string;
  scope: Scope;
  activeClubId: string | null;
  kind: SessionKind;
  /** Session révoquée avec l'appareil : seul l'envoi des opérations en attente reste possible (D21). */
  drainOnly: boolean;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  scope: Scope;
  sessionKind: SessionKind;
  /** Vrai si la connexion a fermé une session ouverte sur un autre appareil (session unique, S06). */
  replacedOtherDevice?: boolean;
}

/**
 * D39 : identifiants vérifiés, mais une session est active sur un autre appareil. Rien n'est fermé tant que
 * la personne n'a pas choisi « Remplacer la session » (ticket à usage unique, lié à cet appareil).
 */
export interface ReplaceRequired {
  confirmRequired: 'replace_session';
  /** Nom de la personne (identifiants déjà vérifiés), comme sur la maquette 169. */
  displayName: string;
  ticket: string;
  expiresAt: string;
  otherSession: { platform: string; kind: SessionKind; lastUsedAt: string };
}
export type LoginOutcome = Tokens | ReplaceRequired;

/** D39 : délai pour confirmer le remplacement de la session. */
const REPLACE_TICKET_MS = 2 * 60_000;

const totpAad = (accountId: string) => `totp:${accountId}`;
const SHORT_CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I (D12)

async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export class IdentityService {
  readonly pool: pg.Pool;
  readonly log: Logger;
  readonly now: () => number;
  readonly throttle: Throttle;
  constructor(pool: pg.Pool, log: Logger, now: () => number = Date.now) {
    this.pool = pool;
    this.log = log;
    this.now = now;
    this.throttle = new Throttle(pool, now, () => this.policy());
  }

  /** D35 : paramètres de sécurité en vigueur (versionnés par le Super Admin, bornés par le domaine). */
  policy(): Promise<PolicyVersion> {
    return securityPolicy(this.pool, new Date(this.now()));
  }

  // ---------------------------------------------------------------- sessions
  /**
   * Session unique (S06) : toute nouvelle session révoque la précédente, sur n'importe quel appareil.
   * D35 : session personnelle (30 jours au plus) ou session sur téléphone emprunté (limitée à la soirée).
   */
  private async openSession(
    c: pg.PoolClient,
    accountId: string,
    deviceId: string,
    scope: Scope,
    activeClubId: string | null,
    kind: SessionKind = 'personal',
  ): Promise<Tokens> {
    const p = await this.policy();
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 6006))', [accountId]);
    const replaced = await c.query<{ device_id: string }>(
      `UPDATE platform.session SET revoked_at = $2, revoke_reason = 'replaced'
        WHERE account_id = $1 AND revoked_at IS NULL AND expires_at > $2 RETURNING device_id`,
      [accountId, new Date(this.now())],
    );
    await c.query(
      `UPDATE platform.session SET revoked_at = $2, revoke_reason = 'expired'
        WHERE account_id = $1 AND revoked_at IS NULL`,
      [accountId, new Date(this.now())],
    );
    const t = {
      ...this.newTokens(scope, p, kind),
      replacedOtherDevice: replaced.rows.some((r) => r.device_id !== deviceId),
    };
    const lifetimeMs =
      kind === 'borrowed' ? p.borrowedSessionMaxHours * 3600_000 : p.sessionDays * 86_400_000;
    await c.query(
      `INSERT INTO platform.session (account_id, device_id, refresh_hash, family_id, expires_at, access_hash,
         access_expires_at, scope, active_club_id, created_at, last_used_at, kind)
       VALUES ($1, $2, $3, uuidv7(), $4, $5, $6, $7, $8, $9, $9, $10)`,
      [
        accountId,
        deviceId,
        sha256(t.refreshToken),
        new Date(this.now() + lifetimeMs),
        sha256(t.accessToken),
        t.accessExpiresAt,
        scope,
        activeClubId,
        new Date(this.now()),
        kind,
      ],
    );
    return t;
  }

  private newTokens(scope: Scope, p: SecurityPolicy, kind: SessionKind): Tokens {
    return {
      accessToken: newToken('nat'),
      refreshToken: newToken('nrt'),
      accessExpiresAt: new Date(this.now() + p.accessMinutes * 60_000).toISOString(),
      scope,
      sessionKind: kind,
    };
  }

  async authenticate(accessToken: string): Promise<AuthContext> {
    const r = await this.pool.query<{
      id: string;
      account_id: string;
      device_id: string;
      scope: Scope;
      kind: SessionKind;
      active_club_id: string | null;
      access_expires_at: Date;
      expires_at: Date;
      revoked_at: Date | null;
      revoke_reason: string | null;
      account_status: string;
    }>(
      `SELECT s.id, s.account_id, s.device_id, s.scope, s.kind, s.active_club_id, s.access_expires_at, s.expires_at,
              s.revoked_at, s.revoke_reason, a.status AS account_status
         FROM platform.session s JOIN platform.account a ON a.id = s.account_id
        WHERE s.access_hash = $1`,
      [sha256(accessToken)],
    );
    const s = r.rows[0];
    if (!s) throw unauthorized('SESSION_INVALID', 'Session invalide');
    const now = this.now();
    const drainOnly = s.revoked_at !== null && s.revoke_reason === 'device_revoked';
    if (s.revoked_at && !drainOnly) throw revokedError(s.revoke_reason);
    if (s.access_expires_at.getTime() <= now || s.expires_at.getTime() <= now)
      throw unauthorized('SESSION_EXPIRED', 'Session expirée');
    if (s.account_status !== 'active') throw unauthorized('ACCOUNT_DISABLED', 'Compte désactivé');
    return {
      sessionId: s.id,
      accountId: s.account_id,
      deviceId: s.device_id,
      scope: s.scope,
      activeClubId: s.active_club_id,
      kind: s.kind,
      drainOnly,
    };
  }

  /** Rotation : chaque jeton de rafraîchissement ne sert qu'une fois ; une réutilisation ferme la session. */
  async refresh(refreshToken: string): Promise<Tokens> {
    const h = sha256(refreshToken);
    // La révocation pour réutilisation doit être validée (COMMIT) avant de répondre « invalide ».
    const out = await tx(this.pool, async (c): Promise<Tokens | ApiError> => {
      const r = await c.query<{
        id: string;
        scope: Scope;
        kind: SessionKind;
        expires_at: Date;
        revoked_at: Date | null;
        revoke_reason: string | null;
      }>(
        'SELECT id, scope, kind, expires_at, revoked_at, revoke_reason FROM platform.session WHERE refresh_hash = $1 FOR UPDATE',
        [h],
      );
      const s = r.rows[0];
      if (!s) {
        const used = await c.query<{ session_id: string }>(
          'SELECT session_id FROM platform.session_refresh_used WHERE refresh_hash = $1',
          [h],
        );
        const reused = used.rows[0];
        if (reused) {
          await c.query(
            `UPDATE platform.session SET revoked_at = $2, revoke_reason = 'refresh_reuse'
              WHERE id = $1 AND revoked_at IS NULL`,
            [reused.session_id, new Date(this.now())],
          );
          this.log.warn('réutilisation d’un jeton de rafraîchissement : session fermée', {
            sessionId: reused.session_id,
          });
        }
        return unauthorized('SESSION_INVALID', 'Session invalide');
      }
      if (s.revoked_at && s.revoke_reason !== 'device_revoked')
        return revokedError(s.revoke_reason);
      if (s.expires_at.getTime() <= this.now())
        return unauthorized('SESSION_EXPIRED', 'Session expirée');
      const t = this.newTokens(s.scope, await this.policy(), s.kind);
      await c.query(
        'INSERT INTO platform.session_refresh_used (refresh_hash, session_id) VALUES ($1, $2)',
        [h, s.id],
      );
      await c.query(
        `UPDATE platform.session SET refresh_hash = $2, access_hash = $3, access_expires_at = $4, last_used_at = $5
          WHERE id = $1`,
        [
          s.id,
          sha256(t.refreshToken),
          sha256(t.accessToken),
          t.accessExpiresAt,
          new Date(this.now()),
        ],
      );
      return t;
    });
    if (out instanceof ApiError) throw out;
    return out;
  }

  async logout(auth: AuthContext): Promise<void> {
    await this.pool.query(
      `UPDATE platform.session SET revoked_at = $2, revoke_reason = 'logout', access_hash = NULL
        WHERE id = $1 AND revoked_at IS NULL`,
      [auth.sessionId, new Date(this.now())],
    );
  }

  // ---------------------------------------------------------------- appareils
  private async bindDevice(
    c: pg.PoolClient,
    accountId: string,
    deviceId: string,
    platform: string | undefined,
  ): Promise<void> {
    await c.query(
      `INSERT INTO platform.device (id, platform_hint) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET last_seen_at = now()`,
      [deviceId, platform ?? null],
    );
    const b = await c.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM platform.device_binding WHERE account_id = $1 AND device_id = $2 FOR UPDATE',
      [accountId, deviceId],
    );
    if (b.rows[0]?.revoked_at) throw forbidden('DEVICE_REVOKED', 'Cet appareil a été révoqué');
    if (b.rowCount) {
      // Le mot de passe débloque le PIN (5 erreurs) : compteur remis à zéro.
      await c.query(
        `UPDATE platform.device_binding SET pin_failures = 0, pin_locked_at = NULL
          WHERE account_id = $1 AND device_id = $2`,
        [accountId, deviceId],
      );
    } else {
      await c.query('INSERT INTO platform.device_binding (account_id, device_id) VALUES ($1, $2)', [
        accountId,
        deviceId,
      ]);
    }
  }

  /** PIN à 6 chiffres propre à l'appareil, et clé d'accord D34 (rendue UNE fois, à garder chiffrée sur l'appareil). */
  async setPin(auth: AuthContext, pin: string): Promise<{ approvalKey: string }> {
    // D34/D35 : jamais de PIN (ni de clé d'accord) sur le téléphone d'une autre personne.
    if (auth.kind === 'borrowed')
      throw forbidden('BORROWED_DEVICE', 'Pas de PIN sur un téléphone emprunté');
    const problem = pinProblem(pin);
    if (problem) throw new ApiError(400, 'PIN_WEAK', problem);
    const key = randomBytes(32);
    const r = await this.pool.query(
      `UPDATE platform.device_binding
          SET pin_hash = $3, pin_set_at = $4, pin_failures = 0, pin_locked_at = NULL, approval_key_enc = $5
        WHERE account_id = $1 AND device_id = $2 AND revoked_at IS NULL`,
      [
        auth.accountId,
        auth.deviceId,
        await hashSecret(pin),
        new Date(this.now()),
        seal(key, approvalKeyAad(auth.accountId, auth.deviceId)),
      ],
    );
    if (!r.rowCount) throw forbidden('DEVICE_REVOKED', 'Cet appareil a été révoqué');
    return { approvalKey: key.toString('base64url') };
  }

  /**
   * Déverrouillage par PIN sur l'appareil enregistré : redonne un jeton d'accès si la session de cet appareil
   * est toujours la session active. 5 erreurs → PIN bloqué, le mot de passe est exigé.
   */
  async unlockWithPin(
    input: { accountId: string; deviceId: string; pin: string },
    ip: string,
  ): Promise<Tokens> {
    // Le PIN est déjà limité par appareil (5 erreurs) ; la clé réseau ne vise que les abus massifs (D40).
    const keys = [`pin-net:${ip}`];
    await this.throttle.check(keys, true);
    const out = await tx(this.pool, async (c): Promise<Tokens | ApiError> => {
      const r = await c.query<{
        pin_hash: string | null;
        pin_failures: number;
        pin_locked_at: Date | null;
        revoked_at: Date | null;
      }>(
        `SELECT pin_hash, pin_failures, pin_locked_at, revoked_at FROM platform.device_binding
          WHERE account_id = $1 AND device_id = $2 FOR UPDATE`,
        [input.accountId, input.deviceId],
      );
      const b = r.rows[0];
      if (!b?.pin_hash) throw unauthorized('PIN_NOT_SET', 'PIN non configuré sur cet appareil');
      if (b.revoked_at) throw forbidden('DEVICE_REVOKED', 'Cet appareil a été révoqué');
      if (b.pin_locked_at)
        throw new ApiError(
          423,
          'PIN_LOCKED',
          'PIN bloqué : connectez-vous avec votre mot de passe',
        );
      if (!(await verifySecret(input.pin, b.pin_hash))) {
        const failures = b.pin_failures + 1;
        const locked = failures >= (await this.policy()).pinMaxFailures;
        await c.query(
          `UPDATE platform.device_binding SET pin_failures = $3, pin_locked_at = $4
            WHERE account_id = $1 AND device_id = $2`,
          [input.accountId, input.deviceId, failures, locked ? new Date(this.now()) : null],
        );
        await this.throttle.fail(keys, 'network');
        // L'échec doit être enregistré (COMMIT) : on renvoie l'erreur au lieu de la lever.
        return locked
          ? new ApiError(423, 'PIN_LOCKED', 'PIN bloqué : connectez-vous avec votre mot de passe')
          : unauthorized('PIN_INVALID', 'PIN incorrect');
      }
      await c.query(
        'UPDATE platform.device_binding SET pin_failures = 0 WHERE account_id = $1 AND device_id = $2',
        [input.accountId, input.deviceId],
      );
      const s = await c.query<{ id: string; scope: Scope }>(
        `SELECT id, scope FROM platform.session
          WHERE account_id = $1 AND device_id = $2 AND revoked_at IS NULL AND expires_at > $3 AND kind = 'personal'
          FOR UPDATE`,
        [input.accountId, input.deviceId, new Date(this.now())],
      );
      const session = s.rows[0];
      if (!session) {
        const last = await c.query<{ revoke_reason: string | null }>(
          `SELECT revoke_reason FROM platform.session WHERE account_id = $1 AND device_id = $2
            ORDER BY created_at DESC LIMIT 1`,
          [input.accountId, input.deviceId],
        );
        const reason = last.rows[0]?.revoke_reason;
        if (reason === 'replaced' || reason === 'recovery') throw revokedError(reason);
        throw unauthorized(
          'SESSION_REVOKED',
          'Session fermée : connectez-vous avec votre mot de passe',
        );
      }
      const t = this.newTokens(session.scope, await this.policy(), 'personal');
      await c.query(
        `UPDATE platform.session SET access_hash = $2, access_expires_at = $3, refresh_hash = $4, last_used_at = $5
          WHERE id = $1`,
        [
          session.id,
          sha256(t.accessToken),
          t.accessExpiresAt,
          sha256(t.refreshToken),
          new Date(this.now()),
        ],
      );
      return t;
    });
    if (out instanceof ApiError) throw out;
    return out;
  }

  // ---------------------------------------------------------------- connexion
  /**
   * D35 : téléphone emprunté si la personne le déclare, ou si une autre personne y a configuré son PIN
   * (téléphone personnel d'un collègue) et pas elle.
   */
  private async isBorrowed(
    c: pg.PoolClient,
    accountId: string,
    deviceId: string,
    declared: boolean,
  ): Promise<boolean> {
    if (declared) return true;
    const r = await c.query<{ other: boolean; mine: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM platform.device_binding WHERE device_id = $1 AND account_id <> $2
                        AND revoked_at IS NULL AND pin_hash IS NOT NULL) AS other,
              EXISTS (SELECT 1 FROM platform.device_binding WHERE device_id = $1 AND account_id = $2
                        AND revoked_at IS NULL AND pin_hash IS NOT NULL) AS mine`,
      [deviceId, accountId],
    );
    const row = r.rows[0];
    return Boolean(row?.other && !row.mine);
  }

  /** Numéro, mot de passe et 2FA. Aucune session n'est encore ouverte. */
  private async verifyCredentials(
    input: { phone: string; password: string; deviceId: string; totp?: string },
    ip: string,
  ): Promise<{ accountId: string; scope: Scope }> {
    const acct = [`login:${input.phone}`];
    const net = [`net:${ip}`];
    await this.throttle.check(acct);
    const netUntil = await this.throttle.blockedUntil(net);
    const r = await this.pool.query<{
      id: string;
      password_hash: string | null;
      status: string;
      staff_active: boolean | null;
      totp_enabled_at: Date | null;
      totp_secret_enc: Buffer | null;
      totp_last_step: number | null;
    }>(
      `SELECT a.id, a.password_hash, a.status, s.active AS staff_active, s.totp_enabled_at, s.totp_secret_enc,
              s.totp_last_step
         FROM platform.account a LEFT JOIN platform.platform_staff s ON s.account_id = a.id
        WHERE a.phone_e164 = $1`,
      [input.phone],
    );
    const a = r.rows[0];
    // D40 : réseau saturé d'échecs (Wi-Fi partagé) : seuls les téléphones déjà liés au compte essaient encore.
    if (netUntil !== null && !(a && (await this.knownDevice(a.id, input.deviceId))))
      throw tooMany(netUntil, this.now(), true);
    const ok = a?.password_hash
      ? await verifySecret(input.password, a.password_hash)
      : (await verifySecret(input.password, await dummyHash()), false);
    const fail = async () => {
      await this.throttle.fail(acct, 'account');
      await this.throttle.fail(net, 'network');
    };
    if (!a || !ok || a.status !== 'active') {
      await fail();
      throw unauthorized('INVALID_CREDENTIALS', 'Numéro ou mot de passe incorrect');
    }
    let scope: Scope = 'full';
    if (a.staff_active !== null) {
      if (!a.staff_active)
        throw unauthorized('INVALID_CREDENTIALS', 'Numéro ou mot de passe incorrect');
      if (a.totp_enabled_at && a.totp_secret_enc) {
        if (!input.totp)
          throw unauthorized('MFA_REQUIRED', 'Code de double authentification requis');
        const step = verifyTotp(open(a.totp_secret_enc, totpAad(a.id)), input.totp, this.now());
        // Le code est consommé dès sa vérification : il ne resservira pas, même si la connexion attend
        // ensuite la confirmation « Remplacer la session ».
        const used =
          step === null
            ? null
            : await this.pool.query(
                `UPDATE platform.platform_staff SET totp_last_step = $2
                  WHERE account_id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)`,
                [a.id, step],
              );
        if (!used?.rowCount) {
          await fail();
          throw unauthorized('MFA_INVALID', 'Code de double authentification incorrect');
        }
      } else scope = 'mfa_setup'; // D19 : rien d'autre que la configuration de la 2FA
    }
    await this.throttle.reset(acct);
    return { accountId: a.id, scope };
  }

  private async knownDevice(accountId: string, deviceId: string): Promise<boolean> {
    const r = await this.pool.query(
      `SELECT 1 FROM platform.device_binding WHERE account_id = $1 AND device_id = $2 AND revoked_at IS NULL`,
      [accountId, deviceId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /** D39 : session encore active sur un AUTRE appareil (session unique, S06). */
  private async otherSession(accountId: string, deviceId: string) {
    const r = await this.pool.query<{
      platform_hint: string | null;
      kind: SessionKind;
      last_used_at: Date | null;
      created_at: Date;
    }>(
      `SELECT d.platform_hint, s.kind, s.last_used_at, s.created_at
         FROM platform.session s JOIN platform.device d ON d.id = s.device_id
        WHERE s.account_id = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND s.device_id <> $3
        ORDER BY s.created_at DESC LIMIT 1`,
      [accountId, new Date(this.now()), deviceId],
    );
    return r.rows[0];
  }

  async login(
    input: {
      phone: string;
      password: string;
      deviceId: string;
      platform?: string;
      totp?: string;
      borrowed?: boolean;
    },
    ip: string,
  ): Promise<LoginOutcome> {
    const { accountId, scope } = await this.verifyCredentials(input, ip);
    const other = await this.otherSession(accountId, input.deviceId);
    if (other) {
      const ticket = newToken('nlt');
      const expiresAt = new Date(this.now() + REPLACE_TICKET_MS);
      await this.pool.query(
        `INSERT INTO platform.login_ticket (ticket_hash, account_id, device_id, platform_hint, scope, borrowed, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          sha256(ticket),
          accountId,
          input.deviceId,
          input.platform ?? null,
          scope,
          input.borrowed === true,
          expiresAt,
        ],
      );
      return {
        confirmRequired: 'replace_session',
        displayName: await this.displayName(accountId),
        ticket,
        expiresAt: expiresAt.toISOString(),
        otherSession: {
          platform: other.platform_hint ?? 'other',
          kind: other.kind,
          lastUsedAt: (other.last_used_at ?? other.created_at).toISOString(),
        },
      };
    }
    return this.finishLogin(
      accountId,
      input.deviceId,
      input.platform,
      scope,
      input.borrowed === true,
    );
  }

  /** D39 : « Remplacer la session » : l'autre session n'est fermée qu'ici, après confirmation. */
  async confirmReplace(input: { ticket: string; deviceId: string }): Promise<Tokens> {
    const r = await this.pool.query<{
      account_id: string;
      platform_hint: string | null;
      scope: Scope;
      borrowed: boolean;
    }>(
      `UPDATE platform.login_ticket SET used_at = $3
        WHERE ticket_hash = $1 AND device_id = $2 AND used_at IS NULL AND expires_at > $3
        RETURNING account_id, platform_hint, scope, borrowed`,
      [sha256(input.ticket), input.deviceId, new Date(this.now())],
    );
    const t = r.rows[0];
    if (!t) throw unauthorized('LOGIN_TICKET_INVALID', 'Demande expirée : reconnectez-vous');
    return this.finishLogin(
      t.account_id,
      input.deviceId,
      t.platform_hint ?? undefined,
      t.scope,
      t.borrowed,
    );
  }

  private finishLogin(
    accountId: string,
    deviceId: string,
    platform: string | undefined,
    scope: Scope,
    borrowedDeclared: boolean,
  ): Promise<Tokens> {
    return tx(this.pool, async (c) => {
      const st = await c.query<{ status: string }>(
        'SELECT status FROM platform.account WHERE id = $1',
        [accountId],
      );
      if (st.rows[0]?.status !== 'active')
        throw unauthorized('INVALID_CREDENTIALS', 'Numéro ou mot de passe incorrect');
      const borrowed = await this.isBorrowed(c, accountId, deviceId, borrowedDeclared);
      await this.bindDevice(c, accountId, deviceId, platform);
      const last = await c.query<{ active_club_id: string | null }>(
        `SELECT active_club_id FROM platform.session WHERE account_id = $1 AND active_club_id IS NOT NULL
          ORDER BY created_at DESC LIMIT 1`,
        [accountId],
      );
      // Sur un téléphone emprunté, le club se choisit à chaque fois (la soirée en cours borne la session).
      return this.openSession(
        c,
        accountId,
        deviceId,
        scope,
        borrowed ? null : (last.rows[0]?.active_club_id ?? null),
        borrowed ? 'borrowed' : 'personal',
      );
    });
  }

  // ---------------------------------------------------------------- invitations
  async createInvitation(
    clubId: string,
    createdByAccount: string,
    input: {
      role: string;
      displayName: string;
      phone?: string | undefined;
      /** D53 : fiche à réactiver (motif obligatoire). */
      reactivateMemberId?: string;
      reason?: string;
    },
  ): Promise<{ token: string; invitationId: string; expiresAt: string }> {
    const token = newToken('nin');
    const expiresAt = new Date(this.now() + (await this.policy()).invitationHours * 3600_000);
    const r = await withClub(this.pool, clubId, (c) =>
      c.query<{ id: string }>(
        `INSERT INTO platform.invitation (club_id, role, invitee_phone, token_hash, expires_at, created_by, display_name,
                                          reactivate_member_id, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          clubId,
          input.role,
          input.phone ?? null,
          sha256(token),
          expiresAt,
          createdByAccount,
          input.displayName,
          input.reactivateMemberId ?? null,
          input.reason ?? null,
        ],
      ),
    );
    return { token, invitationId: r.rows[0]?.id ?? '', expiresAt: expiresAt.toISOString() };
  }

  /** Aperçu d'une invitation (maquette 164) : rien de personnel au-delà du nom prévu pour la personne invitée. */
  async invitationPreview(token: string, ip: string) {
    // Jetons d'invitation à forte entropie : seule une limite réseau large s'applique (D40).
    const keys = [`activate-net:${ip}`];
    await this.throttle.check(keys, true);
    const r = await this.pool.query<{
      club_name: string;
      role: string;
      display_name: string | null;
      inviter_name: string | null;
      phone_required: boolean;
      phone_fixed: boolean;
      expires_at: Date;
      used_at: Date | null;
      revoked_at: Date | null;
    }>('SELECT * FROM platform.invitation_preview($1)', [sha256(token)]);
    const inv = r.rows[0];
    if (!inv) {
      await this.throttle.fail(keys, 'network');
      throw new ApiError(404, 'INVITATION_INVALID', 'Invitation inconnue');
    }
    if (inv.used_at) throw new ApiError(410, 'INVITATION_USED', 'Invitation déjà utilisée');
    if (inv.revoked_at) throw new ApiError(410, 'INVITATION_REVOKED', 'Invitation annulée');
    if (inv.expires_at.getTime() <= this.now())
      throw new ApiError(410, 'INVITATION_EXPIRED', 'Invitation expirée');
    const p = await this.policy();
    return {
      clubName: inv.club_name,
      role: inv.role,
      displayName: inv.display_name,
      invitedBy: inv.inviter_name,
      phoneRequired: inv.phone_required,
      phoneFixed: inv.phone_fixed,
      expiresAt: inv.expires_at.toISOString(),
      passwordMinLength: p.passwordMinLength,
    };
  }

  /**
   * Activation : usage unique, expiration, rejeu refusé. Un compte existant (même numéro) rejoint le club
   * avec SON mot de passe (cas du serveur présent dans deux clubs) ; sinon le compte est créé.
   */
  async activate(
    input: {
      token: string;
      password: string;
      deviceId: string;
      platform?: string;
      phone?: string;
      displayName?: string;
    },
    ip: string,
  ): Promise<Tokens & { clubId: string; memberId: string; role: string }> {
    // Jetons d'invitation à forte entropie : seule une limite réseau large s'applique (D40).
    const keys = [`activate-net:${ip}`];
    await this.throttle.check(keys, true);
    const found = await this.pool.query<{
      id: string;
      club_id: string;
      role: string;
      display_name: string | null;
      invitee_phone: string | null;
      expires_at: Date;
      used_at: Date | null;
      revoked_at: Date | null;
      reactivate_member_id: string | null;
      reason: string | null;
      created_by: string | null;
    }>('SELECT * FROM platform.invitation_find($1)', [sha256(input.token)]);
    const inv = found.rows[0];
    if (!inv) {
      await this.throttle.fail(keys, 'network');
      throw new ApiError(404, 'INVITATION_INVALID', 'Invitation inconnue');
    }
    if (inv.used_at) throw new ApiError(410, 'INVITATION_USED', 'Invitation déjà utilisée');
    if (inv.revoked_at) throw new ApiError(410, 'INVITATION_REVOKED', 'Invitation annulée');
    if (inv.expires_at.getTime() <= this.now())
      throw new ApiError(410, 'INVITATION_EXPIRED', 'Invitation expirée');
    const phone = inv.invitee_phone ?? input.phone;
    if (!phone) throw new ApiError(400, 'VALIDATION', 'Numéro de téléphone requis');
    if (inv.invitee_phone && input.phone && input.phone !== inv.invitee_phone)
      throw new ApiError(400, 'VALIDATION', "Ce numéro ne correspond pas à l'invitation");
    const name = inv.display_name ?? input.displayName;
    if (!name) throw new ApiError(400, 'VALIDATION', 'Nom requis');

    const existing = await this.pool.query<{ id: string; password_hash: string | null }>(
      'SELECT id, password_hash FROM platform.account WHERE phone_e164 = $1',
      [phone],
    );
    let accountId = existing.rows[0]?.id;
    const hash = existing.rows[0]?.password_hash;
    if (hash) {
      await this.throttle.check([`login:${phone}`]);
      if (!(await verifySecret(input.password, hash))) {
        await this.throttle.fail([`login:${phone}`], 'account');
        await this.throttle.fail(keys, 'network');
        throw unauthorized('INVALID_CREDENTIALS', 'Mot de passe du compte existant incorrect');
      }
    } else {
      // D35 : le mot de passe d'un membre de club est son seul facteur → 15 caractères au moins.
      const problem = passwordProblem(input.password, passwordMinFor(await this.policy(), false));
      if (problem) throw new ApiError(400, 'PASSWORD_WEAK', problem);
    }
    const newHash = hash ? null : await hashSecret(input.password);

    return tx(this.pool, async (c) => {
      if (!accountId) {
        const a = await c.query<{ id: string }>(
          `INSERT INTO platform.account (display_name, phone_e164, password_hash, password_set_at)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [name, phone, newHash, new Date(this.now())],
        );
        accountId = a.rows[0]?.id ?? '';
      } else if (newHash) {
        await c.query(
          'UPDATE platform.account SET password_hash = $2, password_set_at = $3 WHERE id = $1',
          [accountId, newHash, new Date(this.now())],
        );
      }
      await c.query("SELECT set_config('app.club_id', $1, true)", [inv.club_id]);
      const used = await c.query(
        `UPDATE platform.invitation SET used_at = $2, used_by_account_id = $3
          WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2`,
        [inv.id, new Date(this.now()), accountId],
      );
      if (!used.rowCount) throw new ApiError(410, 'INVITATION_USED', 'Invitation déjà utilisée');
      const dup = await c.query<{ id: string; status: string }>(
        'SELECT id, status FROM club.member WHERE club_id = $1 AND account_id = $2',
        [inv.club_id, accountId],
      );
      const former = dup.rows[0];
      if (former && former.status !== 'left')
        throw new ApiError(409, 'ALREADY_MEMBER', 'Déjà membre de cet établissement');
      // D53 : un ancien employé ne revient que par une invitation de réactivation de SA fiche, jamais par
      // une invitation ordinaire (pas de doublon, réactivation décidée par une personne autorisée).
      if (former && inv.reactivate_member_id !== former.id)
        throw new ApiError(
          409,
          'FORMER_MEMBER',
          'Vous avez déjà une fiche dans cet établissement : demandez sa réactivation au responsable',
        );
      const at = new Date(this.now()).toISOString();
      let m: { rows: { id: string }[] };
      if (inv.reactivate_member_id) {
        const target = await c.query<{ account_id: string; status: string }>(
          'SELECT account_id, status FROM club.member WHERE club_id = $1 AND id = $2 FOR UPDATE',
          [inv.club_id, inv.reactivate_member_id],
        );
        const t = target.rows[0];
        if (t?.status !== 'left')
          throw new ApiError(409, 'ALREADY_DONE', 'Cette fiche est déjà active');
        if (t.account_id !== accountId) {
          // D53 : numéro changé. La fiche (historique, dettes, avances, écarts) passe au compte du nouveau
          // numéro, sur décision nominative du patron (invitation au nouveau numéro, avec motif) ; tracé.
          await c.query('UPDATE club.member SET account_id = $3 WHERE club_id = $1 AND id = $2', [
            inv.club_id,
            inv.reactivate_member_id,
            accountId,
          ]);
          await c.query(
            `INSERT INTO club.audit_event (club_id, actor_member_id, action, entity, entity_id, after, reason, device_id)
             VALUES ($1, $2, 'member.account_changed', 'member', $2, $3, $4, $5)`,
            [
              inv.club_id,
              inv.reactivate_member_id,
              { fromAccount: t.account_id, toAccount: accountId, invitation: inv.id },
              inv.reason,
              input.deviceId,
            ],
          );
        }
        m = await c.query<{ id: string }>(
          `UPDATE club.member SET status = 'active', left_at = NULL, left_reason = NULL
            WHERE club_id = $1 AND id = $2 RETURNING id`,
          [inv.club_id, inv.reactivate_member_id],
        );
        await c.query(
          `INSERT INTO club.audit_event (club_id, actor_member_id, action, entity, entity_id, after, reason, device_id)
           VALUES ($1, $2, 'member.reactivated', 'member', $2, $3, $4, $5)`,
          [
            inv.club_id,
            inv.reactivate_member_id,
            { role: inv.role, invitation: inv.id, invitedBy: inv.created_by },
            inv.reason,
            input.deviceId,
          ],
        );
      } else {
        m = await c.query<{ id: string }>(
          `INSERT INTO club.member (club_id, id, account_id, display_name, joined_at)
           VALUES ($1, uuidv7(), $2, $3, $4) RETURNING id`,
          [inv.club_id, accountId, name, at],
        );
      }
      const memberId = m.rows[0]?.id ?? '';
      await c.query(
        `INSERT INTO club.member_role_period (club_id, member_id, role, valid)
         VALUES ($1, $2, $3, tstzrange($4::timestamptz, NULL))`,
        [inv.club_id, memberId, inv.role, at],
      );
      await c.query(
        `INSERT INTO club.audit_event (club_id, actor_member_id, action, entity, entity_id, after, device_id)
         VALUES ($1, $2, 'member.joined', 'invitation', $3, $4, $5)`,
        [inv.club_id, memberId, inv.id, { role: inv.role }, input.deviceId],
      );
      await c.query("SELECT set_config('app.club_id', '', true)");
      const borrowed = await this.isBorrowed(c, accountId, input.deviceId, false);
      await this.bindDevice(c, accountId, input.deviceId, input.platform);
      const t = await this.openSession(
        c,
        accountId,
        input.deviceId,
        'full',
        inv.club_id,
        borrowed ? 'borrowed' : 'personal',
      );
      return { ...t, clubId: inv.club_id, memberId, role: inv.role };
    });
  }

  // ---------------------------------------------------------------- 2FA de la plateforme
  private async staffRow(accountId: string) {
    const r = await this.pool.query<{
      totp_enabled_at: Date | null;
      totp_secret_enc: Buffer | null;
    }>(
      'SELECT totp_enabled_at, totp_secret_enc FROM platform.platform_staff WHERE account_id = $1 AND active',
      [accountId],
    );
    return r.rows[0] ?? null;
  }

  async mfaSetup(auth: AuthContext): Promise<{ secret: string; otpauthUri: string }> {
    const s = await this.staffRow(auth.accountId);
    if (!s) throw notFound();
    if (s.totp_enabled_at) throw new ApiError(409, 'MFA_ALREADY_ENABLED', '2FA déjà active');
    const secret = randomBytes(20);
    await this.pool.query(
      'UPDATE platform.platform_staff SET totp_secret_enc = $2 WHERE account_id = $1',
      [auth.accountId, seal(secret, totpAad(auth.accountId))],
    );
    const b32 = base32(secret);
    return {
      secret: b32,
      otpauthUri: `otpauth://totp/NOCTIS?secret=${b32}&issuer=NOCTIS&digits=6&period=30`,
    };
  }

  async mfaEnable(auth: AuthContext, code: string): Promise<{ scope: Scope }> {
    const s = await this.staffRow(auth.accountId);
    if (!s?.totp_secret_enc)
      throw new ApiError(409, 'MFA_NOT_STARTED', 'Configurer la 2FA d’abord');
    if (s.totp_enabled_at) throw new ApiError(409, 'MFA_ALREADY_ENABLED', '2FA déjà active');
    const step = verifyTotp(open(s.totp_secret_enc, totpAad(auth.accountId)), code, this.now());
    if (step === null)
      throw unauthorized('MFA_INVALID', 'Code de double authentification incorrect');
    await tx(this.pool, async (c) => {
      await c.query(
        'UPDATE platform.platform_staff SET totp_enabled_at = $2, totp_last_step = $3 WHERE account_id = $1',
        [auth.accountId, new Date(this.now()), step],
      );
      await c.query("UPDATE platform.session SET scope = 'full' WHERE id = $1", [auth.sessionId]);
      await c.query(
        `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id)
         VALUES ($1, 'mfa.enabled', 'account', $2)`,
        [auth.accountId, auth.accountId],
      );
    });
    return { scope: 'full' };
  }

  // ---------------------------------------------------------------- gestion des sessions (écran E03)
  /** Nom affiché du compte (jamais le numéro de téléphone dans les journaux). */
  /** D38 : moyens de récupération du compte (pour l'écran « Mon compte »). */
  async recoveryContacts(
    accountId: string,
  ): Promise<{ email: string | null; emailVerified: boolean }> {
    const r = await this.pool.query<{ email: string | null; email_verified_at: Date | null }>(
      'SELECT email, email_verified_at FROM platform.account WHERE id = $1',
      [accountId],
    );
    const a = r.rows[0];
    return { email: a?.email ?? null, emailVerified: Boolean(a?.email_verified_at) };
  }

  async displayName(accountId: string): Promise<string> {
    const r = await this.pool.query<{ display_name: string }>(
      'SELECT display_name FROM platform.account WHERE id = $1',
      [accountId],
    );
    return r.rows[0]?.display_name ?? '';
  }

  /** Session en cours, dernières sessions et téléphones liés au compte (PIN configuré ou non). */
  async sessions(auth: AuthContext) {
    const s = await this.pool.query<{
      id: string;
      device_id: string;
      kind: SessionKind;
      created_at: Date;
      last_used_at: Date | null;
      expires_at: Date;
      revoked_at: Date | null;
      revoke_reason: string | null;
      platform_hint: string | null;
    }>(
      `SELECT s.id, s.device_id, s.kind, s.created_at, s.last_used_at, s.expires_at, s.revoked_at, s.revoke_reason,
              d.platform_hint
         FROM platform.session s JOIN platform.device d ON d.id = s.device_id
        WHERE s.account_id = $1 ORDER BY s.created_at DESC LIMIT 10`,
      [auth.accountId],
    );
    const d = await this.pool.query<{
      device_id: string;
      platform_hint: string | null;
      created_at: Date;
      pin_set_at: Date | null;
      pin_locked_at: Date | null;
      revoked_at: Date | null;
      revoked_reason: string | null;
    }>(
      `SELECT b.device_id, dv.platform_hint, b.created_at, b.pin_set_at, b.pin_locked_at, b.revoked_at, b.revoked_reason
         FROM platform.device_binding b JOIN platform.device dv ON dv.id = b.device_id
        WHERE b.account_id = $1 ORDER BY b.created_at DESC`,
      [auth.accountId],
    );
    const p = await this.policy();
    return {
      policy: { sessionDays: p.sessionDays, borrowedSessionMaxHours: p.borrowedSessionMaxHours },
      sessions: s.rows.map((r) => ({
        id: r.id,
        current: r.id === auth.sessionId,
        deviceId: r.device_id,
        thisDevice: r.device_id === auth.deviceId,
        platform: r.platform_hint,
        kind: r.kind,
        createdAt: r.created_at.toISOString(),
        lastUsedAt: r.last_used_at?.toISOString() ?? null,
        expiresAt: r.expires_at.toISOString(),
        endedAt: r.revoked_at?.toISOString() ?? null,
        endReason: r.revoke_reason,
      })),
      devices: d.rows.map((r) => ({
        deviceId: r.device_id,
        thisDevice: r.device_id === auth.deviceId,
        platform: r.platform_hint,
        linkedAt: r.created_at.toISOString(),
        pinSet: r.pin_set_at !== null,
        pinLocked: r.pin_locked_at !== null,
        revokedAt: r.revoked_at?.toISOString() ?? null,
        revokedReason: r.revoked_reason,
      })),
    };
  }

  /**
   * « Oublier ce téléphone » : la personne retire elle-même son PIN et sa clé d'accord d'un AUTRE téléphone
   * (perdu, vendu, rendu). Ses saisies en attente sur ce téléphone restent transmissibles (D21).
   */
  async forgetDevice(auth: AuthContext, deviceId: string): Promise<{ deviceId: string }> {
    if (deviceId === auth.deviceId)
      throw new ApiError(409, 'CURRENT_DEVICE', 'Utilisez « Se déconnecter » sur ce téléphone');
    const r = await this.pool.query(
      `UPDATE platform.device_binding SET revoked_at = $3, revoked_reason = 'forgotten_by_owner',
              pin_hash = NULL, approval_key_enc = NULL
        WHERE account_id = $1 AND device_id = $2 AND revoked_at IS NULL`,
      [auth.accountId, deviceId, new Date(this.now())],
    );
    if (!r.rowCount) throw notFound();
    return { deviceId };
  }

  // ---------------------------------------------------------------- clubs du compte
  async memberships(accountId: string) {
    const r = await this.pool.query<{
      club_id: string;
      club_name: string;
      member_id: string;
      status: string;
      role: string | null;
      is_demo: boolean;
    }>('SELECT * FROM platform.account_memberships($1)', [accountId]);
    return r.rows.map((m) => ({
      clubId: m.club_id,
      clubName: m.club_name,
      memberId: m.member_id,
      status: m.status,
      role: m.role,
      demo: m.is_demo,
    }));
  }

  /**
   * S01 : choisir le club actif. Refus « introuvable » si le compte n'en est pas membre actif.
   * L'appareil reçoit un code court propre au club (D12), attribué une fois.
   */
  async selectClub(auth: AuthContext, clubId: string) {
    const m = (await this.memberships(auth.accountId)).find(
      (x) => x.clubId === clubId && x.status === 'active' && x.role !== null,
    );
    if (!m) throw notFound();
    let nightId: string | null = null;
    const shortCode = await withClub(this.pool, clubId, async (c) => {
      // D35 : sur un téléphone emprunté, la session est liée à la soirée en cours (fermée à sa fin de service).
      if (auth.kind === 'borrowed') {
        const n = await c.query<{ id: string }>(
          "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating' LIMIT 1",
          [clubId],
        );
        nightId = n.rows[0]?.id ?? null;
      }
      const reg = await c.query<{ short_code: string; revoked_at: Date | null }>(
        'SELECT short_code, revoked_at FROM club.device_registration WHERE club_id = $1 AND device_id = $2',
        [clubId, auth.deviceId],
      );
      const existing = reg.rows[0];
      if (existing?.revoked_at) throw forbidden('DEVICE_REVOKED', 'Cet appareil a été révoqué');
      if (existing) return existing.short_code;
      for (let i = 0; i < 50; i++) {
        const code = `${SHORT_CODE[randomInt(SHORT_CODE.length)] ?? 'A'}${SHORT_CODE[randomInt(SHORT_CODE.length)] ?? 'A'}`;
        const ins = await c.query(
          `INSERT INTO club.device_registration (club_id, device_id, short_code, member_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT DO NOTHING`,
          // Un téléphone emprunté n'est jamais enregistré au nom de l'emprunteur.
          [clubId, auth.deviceId, code, auth.kind === 'borrowed' ? null : m.memberId],
        );
        if (ins.rowCount) return code;
      }
      throw new ApiError(409, 'SHORT_CODE_EXHAUSTED', "Plus de code d'appareil disponible");
    });
    await this.pool.query(
      'UPDATE platform.session SET active_club_id = $2, night_id = $3 WHERE id = $1',
      [auth.sessionId, clubId, nightId],
    );
    return {
      clubId,
      memberId: m.memberId,
      role: m.role,
      deviceShortCode: shortCode,
      sessionKind: auth.kind,
      nightId,
    };
  }
}
