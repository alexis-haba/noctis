// D35 : paramètres de sécurité en vigueur (dernière version publiée par le Super Admin, bornes du domaine).
// Une version invalide (hors bornes) n'est jamais appliquée : on retombe sur les valeurs par défaut validées.
import { DEFAULT_SECURITY_POLICY, securityPolicySchema, type SecurityPolicy } from '@noctis/domain';
import type pg from 'pg';

export interface PolicyVersion extends SecurityPolicy {
  /** 0 : valeurs par défaut (aucune version publiée). */
  version: number;
}

export async function securityPolicy(
  c: pg.Pool | pg.ClientBase,
  at: Date = new Date(),
): Promise<PolicyVersion> {
  const r = await c.query<{ version: number; policy: unknown }>(
    `SELECT version, policy FROM platform.security_policy WHERE effective_from <= $1
      ORDER BY effective_from DESC, version DESC LIMIT 1`,
    [at],
  );
  const row = r.rows[0];
  if (!row) return { ...DEFAULT_SECURITY_POLICY, version: 0 };
  const parsed = securityPolicySchema.safeParse(row.policy);
  return parsed.success
    ? { ...parsed.data, version: row.version }
    : { ...DEFAULT_SECURITY_POLICY, version: 0 };
}
