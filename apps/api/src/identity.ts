// Identité (étape 0.9) : invitation → activation → mot de passe → PIN par appareil ; session unique ;
// jetons opaques hachés ; 2FA TOTP obligatoire pour la plateforme ; limitation des tentatives.
import { randomBytes, randomInt } from 'node:crypto';
import { approvalKeyAad, open, seal, withClub } from '@noctis/db';
import type pg from 'pg';
import type { ApiConfig } from './config.ts';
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

export type Scope = 'full' | 'mfa_setup';

export interface AuthContext {
  sessionId: string;
  accountId: string;
  deviceId: string;
  scope: Scope;
  activeClubId: string | null;
  /** Session révoquée avec l'appareil : seul l'envoi des opérations en attente reste possible (D21). */
  drainOnly: boolean;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  scope: Scope;
}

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
  readonly cfg: ApiConfig;
  readonly log: Logger;
  readonly now: () => number;
  constructor(pool: pg.Pool, cfg: ApiConfig, log: Logger, now: () => number = Date.now) {
    this.pool = pool;
    this.cfg = cfg;
    this.log = log;
    this.now = now;
  }

  // ---------------------------------------------------------------- limitation des tentatives
  /** Clés hachées : ni numéro ni adresse en clair dans la base. */
  private async throttleCheck(keys: string[]): Promise<void> {
    const r = await this.pool.query<{ blocked_until: Date | null }>(
      'SELECT blocked_until FROM platform.auth_throttle WHERE key = ANY($1) AND blocked_until > $2',
      [keys.map(sha256), new Date(this.now())],
    );
    if (r.rowCount) {
      const until = Math.max(...r.rows.map((x) => x.blocked_until?.getTime() ?? 0));
      throw new ApiError(429, 'TOO_MANY_ATTEMPTS', 'Trop de tentatives. Réessayez plus tard.', {
        retryAfterSeconds: Math.ceil((until - this.now()) / 1000),
      });
    }
  }
  private async throttleFail(keys: string[]): Promise<void> {
    const now = new Date(this.now());
    const windowStart = new Date(this.now() - this.cfg.throttleWindowMs);
    for (const k of keys.map(sha256)) {
      await this.pool.query(
        `INSERT INTO platform.auth_throttle (key, failures, window_start) VALUES ($1, 1, $2)
         ON CONFLICT (key) DO UPDATE SET
           failures = CASE WHEN platform.auth_throttle.window_start < $3 THEN 1 ELSE platform.auth_throttle.failures + 1 END,
           window_start = CASE WHEN platform.auth_throttle.window_start < $3 THEN $2 ELSE platform.auth_throttle.window_start END,
           blocked_until = CASE
             WHEN (CASE WHEN platform.auth_throttle.window_start < $3 THEN 1 ELSE platform.auth_throttle.failures + 1 END) >= $4
             THEN $2::timestamptz + make_interval(secs => $5) ELSE NULL END`,
        [k, now, windowStart, this.cfg.throttleMaxFailures, this.cfg.throttleBlockMs / 1000],
      );
    }
  }
  private async throttleReset(keys: string[]): Promise<void> {
    await this.pool.query(
      'UPDATE platform.auth_throttle SET failures = 0, blocked_until = NULL WHERE key = ANY($1)',
      [keys.map(sha256)],
    );
  }

  // ---------------------------------------------------------------- sessions
  /** Session unique (S06) : toute nouvelle session révoque la précédente, sur n'importe quel appareil. */
  private async openSession(
    c: pg.PoolClient,
    accountId: string,
    deviceId: string,
    scope: Scope,
    activeClubId: string | null,
  ): Promise<Tokens> {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 6006))', [accountId]);
    await c.query(
      `UPDATE platform.session SET revoked_at = $2, revoke_reason = 'replaced'
        WHERE account_id = $1 AND revoked_at IS NULL`,
      [accountId, new Date(this.now())],
    );
    const t = this.newTokens(scope);
    await c.query(
      `INSERT INTO platform.session (account_id, device_id, refresh_hash, family_id, expires_at, access_hash,
         access_expires_at, scope, active_club_id, created_at, last_used_at)
       VALUES ($1, $2, $3, uuidv7(), $4, $5, $6, $7, $8, $9, $9)`,
      [
        accountId,
        deviceId,
        sha256(t.refreshToken),
        new Date(this.now() + this.cfg.sessionTtlMs),
        sha256(t.accessToken),
        t.accessExpiresAt,
        scope,
        activeClubId,
        new Date(this.now()),
      ],
    );
    return t;
  }

  private newTokens(scope: Scope): Tokens {
    return {
      accessToken: newToken('nat'),
      refreshToken: newToken('nrt'),
      accessExpiresAt: new Date(this.now() + this.cfg.accessTtlMs).toISOString(),
      scope,
    };
  }

  async authenticate(accessToken: string): Promise<AuthContext> {
    const r = await this.pool.query<{
      id: string;
      account_id: string;
      device_id: string;
      scope: Scope;
      active_club_id: string | null;
      access_expires_at: Date;
      expires_at: Date;
      revoked_at: Date | null;
      revoke_reason: string | null;
      account_status: string;
    }>(
      `SELECT s.id, s.account_id, s.device_id, s.scope, s.active_club_id, s.access_expires_at, s.expires_at,
              s.revoked_at, s.revoke_reason, a.status AS account_status
         FROM platform.session s JOIN platform.account a ON a.id = s.account_id
        WHERE s.access_hash = $1`,
      [sha256(accessToken)],
    );
    const s = r.rows[0];
    if (!s) throw unauthorized('SESSION_INVALID', 'Session invalide');
    const now = this.now();
    const drainOnly = s.revoked_at !== null && s.revoke_reason === 'device_revoked';
    if (s.revoked_at && !drainOnly)
      throw unauthorized('SESSION_REVOKED', 'Session fermée : une autre connexion a eu lieu');
    if (s.access_expires_at.getTime() <= now || s.expires_at.getTime() <= now)
      throw unauthorized('SESSION_EXPIRED', 'Session expirée');
    if (s.account_status !== 'active') throw unauthorized('ACCOUNT_DISABLED', 'Compte désactivé');
    return {
      sessionId: s.id,
      accountId: s.account_id,
      deviceId: s.device_id,
      scope: s.scope,
      activeClubId: s.active_club_id,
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
        expires_at: Date;
        revoked_at: Date | null;
        revoke_reason: string | null;
      }>(
        'SELECT id, scope, expires_at, revoked_at, revoke_reason FROM platform.session WHERE refresh_hash = $1 FOR UPDATE',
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
        return unauthorized('SESSION_REVOKED', 'Session fermée : une autre connexion a eu lieu');
      if (s.expires_at.getTime() <= this.now())
        return unauthorized('SESSION_EXPIRED', 'Session expirée');
      const t = this.newTokens(s.scope);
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
    const keys = [`pin-ip:${ip}`];
    await this.throttleCheck(keys);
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
        const locked = failures >= this.cfg.pinMaxFailures;
        await c.query(
          `UPDATE platform.device_binding SET pin_failures = $3, pin_locked_at = $4
            WHERE account_id = $1 AND device_id = $2`,
          [input.accountId, input.deviceId, failures, locked ? new Date(this.now()) : null],
        );
        await this.throttleFail(keys);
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
          WHERE account_id = $1 AND device_id = $2 AND revoked_at IS NULL AND expires_at > $3 FOR UPDATE`,
        [input.accountId, input.deviceId, new Date(this.now())],
      );
      const session = s.rows[0];
      if (!session)
        throw unauthorized(
          'SESSION_REVOKED',
          'Session fermée : connectez-vous avec votre mot de passe',
        );
      const t = this.newTokens(session.scope);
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
  async login(
    input: { phone: string; password: string; deviceId: string; platform?: string; totp?: string },
    ip: string,
  ): Promise<Tokens> {
    const keys = [`login:${input.phone}`, `ip:${ip}`];
    await this.throttleCheck(keys);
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
    const ok = a?.password_hash
      ? await verifySecret(input.password, a.password_hash)
      : (await verifySecret(input.password, await dummyHash()), false);
    if (!a || !ok || a.status !== 'active') {
      await this.throttleFail(keys);
      throw unauthorized('INVALID_CREDENTIALS', 'Numéro ou mot de passe incorrect');
    }
    let scope: Scope = 'full';
    let totpStep: number | null = null;
    if (a.staff_active !== null) {
      if (!a.staff_active)
        throw unauthorized('INVALID_CREDENTIALS', 'Numéro ou mot de passe incorrect');
      if (a.totp_enabled_at && a.totp_secret_enc) {
        if (!input.totp)
          throw unauthorized('MFA_REQUIRED', 'Code de double authentification requis');
        totpStep = verifyTotp(open(a.totp_secret_enc, totpAad(a.id)), input.totp, this.now());
        if (totpStep === null || totpStep <= (a.totp_last_step ?? -1)) {
          await this.throttleFail(keys);
          throw unauthorized('MFA_INVALID', 'Code de double authentification incorrect');
        }
      } else scope = 'mfa_setup'; // D19 : rien d'autre que la configuration de la 2FA
    }
    await this.throttleReset(keys);
    return tx(this.pool, async (c) => {
      if (totpStep !== null)
        await c.query(
          'UPDATE platform.platform_staff SET totp_last_step = $2 WHERE account_id = $1',
          [a.id, totpStep],
        );
      await this.bindDevice(c, a.id, input.deviceId, input.platform);
      const last = await c.query<{ active_club_id: string | null }>(
        `SELECT active_club_id FROM platform.session WHERE account_id = $1 AND active_club_id IS NOT NULL
          ORDER BY created_at DESC LIMIT 1`,
        [a.id],
      );
      return this.openSession(c, a.id, input.deviceId, scope, last.rows[0]?.active_club_id ?? null);
    });
  }

  // ---------------------------------------------------------------- invitations
  async createInvitation(
    clubId: string,
    createdByAccount: string,
    input: { role: string; displayName: string; phone?: string | undefined },
  ): Promise<{ token: string; invitationId: string; expiresAt: string }> {
    const token = newToken('nin');
    const expiresAt = new Date(this.now() + this.cfg.invitationTtlMs);
    const r = await withClub(this.pool, clubId, (c) =>
      c.query<{ id: string }>(
        `INSERT INTO platform.invitation (club_id, role, invitee_phone, token_hash, expires_at, created_by, display_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          clubId,
          input.role,
          input.phone ?? null,
          sha256(token),
          expiresAt,
          createdByAccount,
          input.displayName,
        ],
      ),
    );
    return { token, invitationId: r.rows[0]?.id ?? '', expiresAt: expiresAt.toISOString() };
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
  ): Promise<Tokens & { clubId: string; memberId: string }> {
    const keys = [`activate-ip:${ip}`];
    await this.throttleCheck(keys);
    const found = await this.pool.query<{
      id: string;
      club_id: string;
      role: string;
      display_name: string | null;
      invitee_phone: string | null;
      expires_at: Date;
      used_at: Date | null;
      revoked_at: Date | null;
    }>('SELECT * FROM platform.invitation_find($1)', [sha256(input.token)]);
    const inv = found.rows[0];
    if (!inv) {
      await this.throttleFail(keys);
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
      if (!(await verifySecret(input.password, hash))) {
        await this.throttleFail(keys);
        throw unauthorized('INVALID_CREDENTIALS', 'Mot de passe du compte existant incorrect');
      }
    } else {
      const problem = passwordProblem(input.password);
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
      const dup = await c.query(
        'SELECT 1 FROM club.member WHERE club_id = $1 AND account_id = $2',
        [inv.club_id, accountId],
      );
      if (dup.rowCount)
        throw new ApiError(409, 'ALREADY_MEMBER', 'Déjà membre de cet établissement');
      const at = new Date(this.now()).toISOString();
      const m = await c.query<{ id: string }>(
        `INSERT INTO club.member (club_id, id, account_id, display_name, joined_at)
         VALUES ($1, uuidv7(), $2, $3, $4) RETURNING id`,
        [inv.club_id, accountId, name, at],
      );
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
      await this.bindDevice(c, accountId, input.deviceId, input.platform);
      const t = await this.openSession(c, accountId, input.deviceId, 'full', inv.club_id);
      return { ...t, clubId: inv.club_id, memberId };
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
    const shortCode = await withClub(this.pool, clubId, async (c) => {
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
          [clubId, auth.deviceId, code, m.memberId],
        );
        if (ins.rowCount) return code;
      }
      throw new ApiError(409, 'SHORT_CODE_EXHAUSTED', "Plus de code d'appareil disponible");
    });
    await this.pool.query('UPDATE platform.session SET active_club_id = $2 WHERE id = $1', [
      auth.sessionId,
      clubId,
    ]);
    return { clubId, memberId: m.memberId, role: m.role, deviceShortCode: shortCode };
  }
}
