// D38 : récupération du compte. Trois méthodes :
// - SMS au numéro du compte, ou e-mail à l'adresse VÉRIFIÉE du compte : code à 6 chiffres, 5 minutes,
//   usage unique, 5 essais, renvoi après 60 s (paramètres versionnés, D35) ;
// - procédure assistée : un responsable nommé (droit d'inviter ce rôle) remet un lien à usage unique, avec
//   un motif journalisé (invariant 14 : aucune décision sensible automatique).
// Réussite : nouveau mot de passe et fermeture de TOUTES les sessions du compte. Les saisies hors ligne en
// attente ne sont jamais supprimées : elles restent sur les téléphones et repartent à la reconnexion (D21).
// Rien ne révèle si un numéro a un compte : la réponse est la même, avec ou sans compte.
import { randomInt } from 'node:crypto';
import { securityPolicy, withClub, type PolicyVersion } from '@noctis/db';
import { passwordMinFor } from '@noctis/domain';
import type pg from 'pg';
import { hashSecret, newToken, passwordProblem, sha256 } from './crypto.ts';
import { ApiError, forbidden } from './errors.ts';
import type { Logger } from './logger.ts';
import type { Messaging } from './messaging.ts';
import { Throttle } from './throttle.ts';

export type RecoveryChannel = 'sms' | 'email';

export interface RecoveryStarted {
  requestId: string;
  channel: RecoveryChannel;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  /** Fournisseur simulé (développement) : aucun message réel n'est parti. */
  simulated: boolean;
}

const code6 = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
const codeHash = (id: string, code: string) => sha256(`${id}:${code}`);

const invalid = () =>
  new ApiError(410, 'RECOVERY_INVALID', 'Demande expirée ou déjà utilisée : recommencez.');

export class RecoveryService {
  private readonly pool: pg.Pool;
  private readonly messaging: Messaging;
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly throttle: Throttle;
  constructor(pool: pg.Pool, messaging: Messaging, log: Logger, now: () => number = Date.now) {
    this.pool = pool;
    this.messaging = messaging;
    this.log = log;
    this.now = now;
    this.throttle = new Throttle(pool, now, () => this.policy());
  }

  private policy(): Promise<PolicyVersion> {
    return securityPolicy(this.pool, new Date(this.now()));
  }

  private text(channel: RecoveryChannel, code: string, minutes: number) {
    return channel === 'sms'
      ? `NOCTIS : votre code de récupération est ${code}. Valable ${String(minutes)} min. Ne le communiquez à personne, même à votre gérant.`
      : `Bonjour,\n\nVotre code de récupération NOCTIS est ${code}. Il est valable ${String(minutes)} minutes et ne sert qu'une fois.\n\nSi vous n'avez rien demandé, ignorez ce message : votre mot de passe reste inchangé.`;
  }

  // ---------------------------------------------------------------- SMS ou e-mail
  async start(
    input: { phone: string; channel: RecoveryChannel },
    ip: string,
  ): Promise<RecoveryStarted> {
    const acct = [`recovery:${input.phone}`];
    const net = [`recovery-net:${ip}`];
    await this.throttle.check(acct);
    await this.throttle.check(net, true);
    // Chaque demande compte : on ne peut pas envoyer des SMS sans limite à un numéro (coût, harcèlement).
    await this.throttle.fail(acct, 'account');
    await this.throttle.fail(net, 'network');
    // Canal indisponible : on le dit tout de suite, que le numéro ait un compte ou non.
    const provider = await this.messaging.provider(input.channel);
    const p = await this.policy();
    const a = await this.pool.query<{
      id: string;
      email: string | null;
      email_verified_at: Date | null;
    }>(
      `SELECT id, email, email_verified_at FROM platform.account WHERE phone_e164 = $1 AND status = 'active'`,
      [input.phone],
    );
    const acc = a.rows[0];
    const to =
      input.channel === 'sms'
        ? acc
          ? input.phone
          : null
        : acc?.email_verified_at
          ? acc.email
          : null;
    const now = this.now();
    const r = await this.pool.query<{ id: string }>(
      `INSERT INTO platform.recovery_request (account_id, channel, code_expires_at, sends, resend_after)
       VALUES ($1, $2, $3, 1, $4) RETURNING id`,
      [
        to ? (acc?.id ?? null) : null,
        input.channel,
        new Date(now + p.recoveryCodeMinutes * 60_000),
        new Date(now + p.recoveryResendSeconds * 1000),
      ],
    );
    const id = r.rows[0]?.id ?? '';
    if (to) await this.sendCode(id, input.channel, to, p);
    return {
      requestId: id,
      channel: input.channel,
      expiresInSeconds: p.recoveryCodeMinutes * 60,
      resendAfterSeconds: p.recoveryResendSeconds,
      simulated: provider.simulated,
    };
  }

  private async sendCode(id: string, channel: RecoveryChannel, to: string, p: PolicyVersion) {
    const code = code6();
    await this.pool.query('UPDATE platform.recovery_request SET code_hash = $2 WHERE id = $1', [
      id,
      codeHash(id, code),
    ]);
    await this.messaging.send({
      channel,
      to,
      purpose: 'recovery',
      ...(channel === 'email' ? { subject: 'NOCTIS — code de récupération' } : {}),
      text: this.text(channel, code, p.recoveryCodeMinutes),
    });
    this.log.info('récupération : code envoyé', { channel });
  }

  async resend(requestId: string, ip: string): Promise<RecoveryStarted> {
    await this.throttle.check([`recovery-net:${ip}`], true);
    const p = await this.policy();
    const r = await this.pool.query<{
      account_id: string | null;
      channel: RecoveryChannel | 'assisted';
      sends: number;
      resend_after: Date | null;
      verified_at: Date | null;
      completed_at: Date | null;
      cancelled_at: Date | null;
      created_at: Date;
    }>(
      `SELECT account_id, channel, sends, resend_after, verified_at, completed_at, cancelled_at, created_at
         FROM platform.recovery_request WHERE id = $1`,
      [requestId],
    );
    const q = r.rows[0];
    if (!q || q.channel === 'assisted' || q.verified_at || q.completed_at || q.cancelled_at)
      throw invalid();
    const now = this.now();
    if (q.resend_after && q.resend_after.getTime() > now)
      throw new ApiError(429, 'RESEND_TOO_SOON', 'Patientez avant de demander un nouveau code.', {
        retryAfterSeconds: Math.ceil((q.resend_after.getTime() - now) / 1000),
      });
    if (q.sends >= p.recoveryMaxSends)
      throw new ApiError(
        429,
        'RESEND_LIMIT',
        'Nombre maximal de codes atteint pour cette demande : recommencez plus tard ou utilisez une autre méthode.',
      );
    const provider = await this.messaging.provider(q.channel);
    // Nouveau code : l'ancien ne vaut plus rien ; le compteur d'essais repart pour ce code.
    await this.pool.query(
      `UPDATE platform.recovery_request
          SET sends = sends + 1, attempts = 0, code_hash = NULL, code_expires_at = $2, resend_after = $3
        WHERE id = $1`,
      [
        requestId,
        new Date(now + p.recoveryCodeMinutes * 60_000),
        new Date(now + p.recoveryResendSeconds * 1000),
      ],
    );
    if (q.account_id) {
      const a = await this.pool.query<{ phone_e164: string | null; email: string | null }>(
        'SELECT phone_e164, email FROM platform.account WHERE id = $1',
        [q.account_id],
      );
      const to = q.channel === 'sms' ? a.rows[0]?.phone_e164 : a.rows[0]?.email;
      if (to) await this.sendCode(requestId, q.channel, to, p);
    }
    return {
      requestId,
      channel: q.channel,
      expiresInSeconds: p.recoveryCodeMinutes * 60,
      resendAfterSeconds: p.recoveryResendSeconds,
      simulated: provider.simulated,
    };
  }

  /** Code juste : renvoie un jeton court pour choisir le nouveau mot de passe. Le code ne resservira pas. */
  async verify(
    requestId: string,
    code: string,
    ip: string,
  ): Promise<{ resetToken: string; expiresInSeconds: number }> {
    const net = [`recovery-net:${ip}`];
    await this.throttle.check(net, true);
    const p = await this.policy();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query<{
        account_id: string | null;
        channel: string;
        code_hash: string | null;
        code_expires_at: Date | null;
        attempts: number;
        verified_at: Date | null;
        completed_at: Date | null;
        cancelled_at: Date | null;
      }>(
        `SELECT account_id, channel, code_hash, code_expires_at, attempts, verified_at, completed_at, cancelled_at
           FROM platform.recovery_request WHERE id = $1 FOR UPDATE`,
        [requestId],
      );
      const q = r.rows[0];
      let out: { resetToken: string; expiresInSeconds: number } | ApiError;
      if (!q || q.channel === 'assisted' || q.verified_at || q.completed_at || q.cancelled_at)
        out = invalid();
      else if (q.attempts >= p.recoveryMaxAttempts)
        out = new ApiError(
          410,
          'RECOVERY_LOCKED',
          "Trop d'essais pour ce code : demandez-en un nouveau.",
        );
      else if (!q.code_expires_at || q.code_expires_at.getTime() <= this.now())
        out = new ApiError(410, 'RECOVERY_EXPIRED', 'Code expiré : demandez-en un nouveau.');
      else if (!q.account_id || q.code_hash !== codeHash(requestId, code)) {
        const attempts = q.attempts + 1;
        await c.query('UPDATE platform.recovery_request SET attempts = $2 WHERE id = $1', [
          requestId,
          attempts,
        ]);
        await this.throttle.fail(net, 'network');
        const remaining = Math.max(0, p.recoveryMaxAttempts - attempts);
        out =
          remaining === 0
            ? new ApiError(
                410,
                'RECOVERY_LOCKED',
                "Trop d'essais pour ce code : demandez-en un nouveau.",
              )
            : new ApiError(400, 'RECOVERY_CODE_INVALID', 'Code incorrect.', { remaining });
      } else {
        const resetToken = newToken('nrc');
        await c.query(
          `UPDATE platform.recovery_request
              SET verified_at = $2, code_hash = NULL, reset_hash = $3, reset_expires_at = $4
            WHERE id = $1`,
          [
            requestId,
            new Date(this.now()),
            sha256(resetToken),
            new Date(this.now() + p.recoveryResetMinutes * 60_000),
          ],
        );
        out = { resetToken, expiresInSeconds: p.recoveryResetMinutes * 60 };
      }
      await c.query('COMMIT');
      if (out instanceof ApiError) throw out;
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  /**
   * Nouveau mot de passe (après un code juste ou un lien assisté). Ferme toutes les sessions du compte ;
   * les saisies en attente restent sur les téléphones (D21) et partiront après la reconnexion.
   */
  async complete(
    input: { resetToken: string; password: string },
    ip: string,
  ): Promise<{ done: true; sessionsClosed: number }> {
    const net = [`recovery-net:${ip}`];
    await this.throttle.check(net, true);
    const r = await this.pool.query<{
      id: string;
      account_id: string | null;
      channel: string;
      staff: boolean;
      club_id: string | null;
      assisted_by: string | null;
    }>(
      `SELECT r.id, r.account_id, r.channel, s.account_id IS NOT NULL AS staff, r.club_id, r.assisted_by
         FROM platform.recovery_request r LEFT JOIN platform.platform_staff s ON s.account_id = r.account_id
        WHERE r.reset_hash = $1 AND r.completed_at IS NULL AND r.cancelled_at IS NULL AND r.reset_expires_at > $2`,
      [sha256(input.resetToken), new Date(this.now())],
    );
    const q = r.rows[0];
    if (!q?.account_id) {
      await this.throttle.fail(net, 'network');
      throw invalid();
    }
    const problem = passwordProblem(input.password, passwordMinFor(await this.policy(), q.staff));
    if (problem) throw new ApiError(400, 'PASSWORD_WEAK', problem);
    const hash = await hashSecret(input.password);
    const accountId = q.account_id;
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const done = await c.query(
        `UPDATE platform.recovery_request SET completed_at = $2 WHERE id = $1 AND completed_at IS NULL`,
        [q.id, new Date(this.now())],
      );
      if (!done.rowCount) throw invalid();
      await c.query(
        'UPDATE platform.account SET password_hash = $2, password_set_at = $3 WHERE id = $1',
        [accountId, hash, new Date(this.now())],
      );
      const closed = await c.query(
        `UPDATE platform.session SET revoked_at = $2, revoke_reason = 'recovery'
          WHERE account_id = $1 AND revoked_at IS NULL`,
        [accountId, new Date(this.now())],
      );
      // Le mot de passe débloque aussi les PIN bloqués (comme une connexion par mot de passe).
      await c.query(
        `UPDATE platform.device_binding SET pin_failures = 0, pin_locked_at = NULL WHERE account_id = $1`,
        [accountId],
      );
      await c.query(
        `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, club_id, after)
         VALUES ($1, 'account.recovered', 'account', $2, NULL, $3)`,
        [
          q.assisted_by ?? accountId,
          accountId,
          { channel: q.channel, sessionsClosed: closed.rowCount ?? 0 },
        ],
      );
      await c.query('COMMIT');
      this.log.info('récupération : mot de passe changé', { channel: q.channel });
      return { done: true, sessionsClosed: closed.rowCount ?? 0 };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  // ---------------------------------------------------------------- procédure assistée
  /**
   * Un responsable de l'établissement, après avoir vérifié l'identité de la personne en face de lui, lui
   * remet un lien à usage unique (30 min). Son nom et son motif sont journalisés. Le responsable ne voit
   * jamais le nouveau mot de passe.
   */
  async assisted(input: {
    clubId: string;
    actorAccountId: string;
    actorMemberId: string;
    targetAccountId: string;
    targetMemberId: string;
    reason: string;
  }): Promise<{ resetToken: string; expiresAt: string }> {
    if (input.actorAccountId === input.targetAccountId)
      throw forbidden(
        'RIGHT_DENIED',
        'Votre propre compte se récupère par SMS ou par e-mail, pas par la procédure assistée',
      );
    const p = await this.policy();
    const token = newToken('nrc');
    const expiresAt = new Date(this.now() + p.recoveryAssistedMinutes * 60_000);
    await withClub(this.pool, input.clubId, async (c) => {
      // Une seule demande assistée ouverte à la fois pour ce compte : la précédente est annulée.
      await c.query(
        `UPDATE platform.recovery_request SET cancelled_at = $2
          WHERE account_id = $1 AND channel = 'assisted' AND completed_at IS NULL AND cancelled_at IS NULL`,
        [input.targetAccountId, new Date(this.now())],
      );
      await c.query(
        `INSERT INTO platform.recovery_request (account_id, channel, reset_hash, reset_expires_at, club_id,
           assisted_by, reason, verified_at)
         VALUES ($1, 'assisted', $2, $3, $4, $5, $6, $7)`,
        [
          input.targetAccountId,
          sha256(token),
          expiresAt,
          input.clubId,
          input.actorAccountId,
          input.reason,
          new Date(this.now()),
        ],
      );
      await c.query(
        `INSERT INTO club.audit_event (club_id, actor_member_id, action, entity, entity_id, reason)
         VALUES ($1, $2, 'account.recovery_assisted', 'member', $3, $4)`,
        [input.clubId, input.actorMemberId, input.targetMemberId, input.reason],
      );
    });
    return { resetToken: token, expiresAt: expiresAt.toISOString() };
  }

  // ---------------------------------------------------------------- adresse e-mail vérifiée
  async emailStart(
    accountId: string,
    email: string,
  ): Promise<{
    challengeId: string;
    expiresInSeconds: number;
    resendAfterSeconds: number;
    simulated: boolean;
  }> {
    const key = [`email-verify:${accountId}`];
    await this.throttle.check(key);
    await this.throttle.fail(key, 'account');
    const provider = await this.messaging.provider('email');
    const p = await this.policy();
    const code = code6();
    const now = this.now();
    const r = await this.pool.query<{ id: string }>(
      `INSERT INTO platform.email_challenge (account_id, email, code_hash, expires_at, resend_after)
       VALUES ($1, $2, 'en-attente', $3, $4) RETURNING id`,
      [
        accountId,
        email,
        new Date(now + p.recoveryCodeMinutes * 60_000),
        new Date(now + p.recoveryResendSeconds * 1000),
      ],
    );
    const id = r.rows[0]?.id ?? '';
    await this.pool.query('UPDATE platform.email_challenge SET code_hash = $2 WHERE id = $1', [
      id,
      codeHash(id, code),
    ]);
    await this.messaging.send({
      channel: 'email',
      to: email,
      purpose: 'email_verify',
      subject: 'NOCTIS — vérification de votre adresse',
      text: `Bonjour,\n\nVotre code de vérification NOCTIS est ${code}. Il est valable ${String(p.recoveryCodeMinutes)} minutes.\n\nCette adresse servira à récupérer votre compte si vous oubliez votre mot de passe.`,
    });
    return {
      challengeId: id,
      expiresInSeconds: p.recoveryCodeMinutes * 60,
      resendAfterSeconds: p.recoveryResendSeconds,
      simulated: provider.simulated,
    };
  }

  async emailVerify(
    accountId: string,
    challengeId: string,
    code: string,
  ): Promise<{ email: string }> {
    const p = await this.policy();
    const r = await this.pool.query<{
      email: string;
      code_hash: string;
      expires_at: Date;
      attempts: number;
      verified_at: Date | null;
    }>(
      `SELECT email, code_hash, expires_at, attempts, verified_at FROM platform.email_challenge
        WHERE id = $1 AND account_id = $2`,
      [challengeId, accountId],
    );
    const q = r.rows[0];
    if (!q || q.verified_at) throw invalid();
    if (q.attempts >= p.recoveryMaxAttempts)
      throw new ApiError(
        410,
        'RECOVERY_LOCKED',
        "Trop d'essais pour ce code : demandez-en un nouveau.",
      );
    if (q.expires_at.getTime() <= this.now())
      throw new ApiError(410, 'RECOVERY_EXPIRED', 'Code expiré : demandez-en un nouveau.');
    if (q.code_hash !== codeHash(challengeId, code)) {
      await this.pool.query(
        'UPDATE platform.email_challenge SET attempts = attempts + 1 WHERE id = $1',
        [challengeId],
      );
      const remaining = Math.max(0, p.recoveryMaxAttempts - q.attempts - 1);
      throw new ApiError(400, 'RECOVERY_CODE_INVALID', 'Code incorrect.', { remaining });
    }
    try {
      await this.pool.query(
        `UPDATE platform.account SET email = $2, email_verified_at = $3 WHERE id = $1`,
        [accountId, q.email, new Date(this.now())],
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new ApiError(
          409,
          'EMAIL_TAKEN',
          'Cette adresse est déjà utilisée par un autre compte.',
        );
      throw e;
    }
    await this.pool.query('UPDATE platform.email_challenge SET verified_at = $2 WHERE id = $1', [
      challengeId,
      new Date(this.now()),
    ]);
    return { email: q.email };
  }
}
