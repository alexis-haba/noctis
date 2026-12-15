// Limitation des tentatives (D35, D40). Deux niveaux :
// - par compte (numéro, demande…) : seuil strict (throttleMaxFailures) ;
// - par réseau (adresse vue par le serveur) : seuil large (throttleNetworkMaxFailures), car des dizaines
//   d'employés partagent le même Wi-Fi. Au-delà, l'appelant décide qui reste autorisé (téléphones connus).
// Clés hachées : ni numéro ni adresse en clair dans la base. Un succès ne remet à zéro que la clé du compte :
// réussir sa propre connexion ne doit pas effacer les échecs d'un réseau.
import type { PolicyVersion } from '@noctis/db';
import type pg from 'pg';
import { sha256 } from './crypto.ts';
import { ApiError } from './errors.ts';

export type ThrottleScope = 'account' | 'network';

export const tooMany = (untilMs: number, nowMs: number, network = false) =>
  new ApiError(
    429,
    network ? 'TOO_MANY_ATTEMPTS_NETWORK' : 'TOO_MANY_ATTEMPTS',
    network
      ? 'Trop de tentatives depuis ce réseau. Connectez-vous depuis votre téléphone habituel ou réessayez plus tard.'
      : 'Trop de tentatives. Réessayez plus tard.',
    { retryAfterSeconds: Math.max(1, Math.ceil((untilMs - nowMs) / 1000)) },
  );

export class Throttle {
  private readonly pool: pg.Pool;
  private readonly now: () => number;
  private readonly policy: () => Promise<PolicyVersion>;
  constructor(pool: pg.Pool, now: () => number, policy: () => Promise<PolicyVersion>) {
    this.pool = pool;
    this.now = now;
    this.policy = policy;
  }

  /** Échéance du blocage le plus long parmi ces clés, ou null. */
  async blockedUntil(keys: string[]): Promise<number | null> {
    const r = await this.pool.query<{ blocked_until: Date | null }>(
      'SELECT blocked_until FROM platform.auth_throttle WHERE key = ANY($1) AND blocked_until > $2',
      [keys.map(sha256), new Date(this.now())],
    );
    if (!r.rowCount) return null;
    return Math.max(...r.rows.map((x) => x.blocked_until?.getTime() ?? 0));
  }

  async check(keys: string[], network = false): Promise<void> {
    const until = await this.blockedUntil(keys);
    if (until !== null) throw tooMany(until, this.now(), network);
  }

  async fail(keys: string[], scope: ThrottleScope): Promise<void> {
    const p = await this.policy();
    const max = scope === 'network' ? p.throttleNetworkMaxFailures : p.throttleMaxFailures;
    const now = new Date(this.now());
    const windowStart = new Date(this.now() - p.throttleWindowMinutes * 60_000);
    for (const k of keys.map(sha256)) {
      await this.pool.query(
        `INSERT INTO platform.auth_throttle (key, failures, window_start) VALUES ($1, 1, $2)
         ON CONFLICT (key) DO UPDATE SET
           failures = CASE WHEN platform.auth_throttle.window_start < $3 THEN 1 ELSE platform.auth_throttle.failures + 1 END,
           window_start = CASE WHEN platform.auth_throttle.window_start < $3 THEN $2 ELSE platform.auth_throttle.window_start END,
           blocked_until = CASE
             WHEN (CASE WHEN platform.auth_throttle.window_start < $3 THEN 1 ELSE platform.auth_throttle.failures + 1 END) >= $4
             THEN $2::timestamptz + make_interval(secs => $5) ELSE NULL END`,
        [k, now, windowStart, max, p.throttleBlockMinutes * 60],
      );
    }
  }

  async reset(keys: string[]): Promise<void> {
    await this.pool.query(
      'UPDATE platform.auth_throttle SET failures = 0, blocked_until = NULL WHERE key = ANY($1)',
      [keys.map(sha256)],
    );
  }
}
