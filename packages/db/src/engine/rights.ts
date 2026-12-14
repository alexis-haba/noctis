// Droits effectifs (D14, étape 0.10) : rôle daté + missions en cours + ajustements bornés + formule.
// UN SEUL point de décision, utilisé par l'API (requêtes) et par le moteur (opérations synchronisées).
import { permissions } from '@noctis/domain';
import type { Client } from '../pool.ts';

export interface RightsScope {
  clubId: string;
  memberId: string;
  /** Instant de référence : l'heure de saisie pour une opération, l'heure courante pour l'API. */
  at: string;
  nightId?: string | undefined;
  counterId?: string | undefined;
}

export async function roleAt(c: Client, s: RightsScope): Promise<permissions.Role | null> {
  const r = await c.query<{ role: permissions.Role | null }>(
    'SELECT club.role_at($1, $2, $3) AS role',
    [s.clubId, s.memberId, s.at],
  );
  return r.rows[0]?.role ?? null;
}

/** Formule : figée dans la soirée (D22) si l'action porte sur une soirée, sinon l'abonnement en cours. */
export async function planAt(
  c: Client,
  clubId: string,
  nightId?: string,
): Promise<permissions.Plan> {
  if (nightId) {
    const n = await c.query<{ plan: permissions.Plan }>(
      "SELECT entitlements_snapshot->>'plan' AS plan FROM club.night WHERE club_id = $1 AND id = $2",
      [clubId, nightId],
    );
    if (n.rows[0]) return n.rows[0].plan;
  }
  const s = await c.query<{ plan: permissions.Plan }>(
    'SELECT plan FROM platform.subscription WHERE club_id = $1',
    [clubId],
  );
  return s.rows[0]?.plan ?? 'standard';
}

export interface ActiveMission {
  id: string;
  kind: permissions.MissionKind;
  nightId: string | null;
  counterId: string | null;
  validTo: string | null;
}

/** Missions en cours à l'instant donné ; une mission expirée ou terminée ne donne plus aucun droit. */
export async function activeMissions(c: Client, s: RightsScope): Promise<ActiveMission[]> {
  const r = await c.query<ActiveMission>(
    `SELECT id, kind, night_id AS "nightId", counter_id AS "counterId", upper(valid)::text AS "validTo"
       FROM club.mission
      WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz
        AND (ended_at IS NULL OR ended_at > $3::timestamptz)
        AND ($4::uuid IS NULL OR night_id IS NULL OR night_id = $4)
        AND ($5::uuid IS NULL OR counter_id IS NULL OR counter_id = $5)
      ORDER BY lower(valid)`,
    [s.clubId, s.memberId, s.at, s.nightId ?? null, s.counterId ?? null],
  );
  return r.rows;
}

export async function adjustments(
  c: Client,
  s: RightsScope,
): Promise<{ key: string; effect: 'grant' | 'restrict'; reason: string }[]> {
  const r = await c.query<{ key: string; effect: 'grant' | 'restrict'; reason: string }>(
    `SELECT permission_key AS key, effect, reason FROM club.permission_adjustment
      WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz
      ORDER BY (effect = 'restrict') DESC`,
    [s.clubId, s.memberId, s.at],
  );
  return r.rows;
}

export type Facts = Omit<permissions.PermissionContext, 'plan' | 'adjustment'>;

/** Décision effective pour une clé de la matrice. */
export async function decideFor(
  c: Client,
  s: RightsScope,
  key: string,
  facts: Facts,
): Promise<permissions.Decision> {
  const role = await roleAt(c, s);
  if (!role) return { allowed: false, reason: 'Aucune fonction active à cet instant' };
  const adj = (await adjustments(c, s)).find((a) => a.key === key);
  // Une mission liée à une soirée ne vaut que pour cette soirée (D32).
  const missions = (await activeMissions(c, s)).filter(
    (m) => m.nightId === null || m.nightId === s.nightId,
  );
  return permissions.decideEffective(role, key, {
    ...facts,
    plan: await planAt(c, s.clubId, s.nightId),
    missions: missions.map((m) => m.kind),
    ...(adj ? { adjustment: adj.effect } : {}),
  });
}

/** Diagnostic (étape 0.10) : droits effectifs d'une personne sur toute la matrice, avec leur origine. */
export async function rightsReport(c: Client, s: RightsScope) {
  const role = await roleAt(c, s);
  const plan = await planAt(c, s.clubId);
  const missions = await activeMissions(c, s);
  const adj = await adjustments(c, s);
  const byKey = new Map(adj.map((a) => [a.key, a]));
  const rights = role
    ? permissions.MATRIX.map((row) => {
        const a = byKey.get(row.key);
        return permissions.explain(role, row.key, {
          plan,
          missions: missions.map((m) => m.kind),
          ...(a ? { adjustment: a.effect } : {}),
        });
      })
    : [];
  return { role, plan, at: s.at, missions, adjustments: adj, rights };
}
