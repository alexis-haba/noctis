// Équipe d'un établissement : liste paginée côté serveur (recherche, filtres, tri) et fiche d'un employé.
// Lecture réservée au patron, aux associés et au gérant principal ; les écritures passent par le journal
// d'opérations (rôle, retrait, affectations, droits) ou par les invitations (renvoi, réactivation, D53).
import { roleAt, withClub } from '@noctis/db';
import type pg from 'pg';
import { z } from 'zod';
import { forbidden, notFound, parse } from './errors.ts';

export const teamQuery = z.object({
  q: z.string().trim().max(80).optional(),
  role: z.enum(['owner', 'partner', 'head_manager', 'manager', 'waiter']).optional(),
  status: z.enum(['active', 'invited', 'left']).optional(),
  counter: z.uuid().optional(),
  sort: z.enum(['name', 'added']).default('name'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  size: z.coerce
    .number()
    .int()
    .refine((n) => n === 10 || n === 20 || n === 50, 'Taille de page : 10, 20 ou 50')
    .default(10),
});
export type TeamQuery = z.infer<typeof teamQuery>;

export interface TeamRow {
  kind: 'member' | 'invitation';
  id: string;
  name: string;
  role: string | null;
  status: 'active' | 'invited' | 'left';
  addedAt: string;
  counters: string[];
}

async function viewer(c: pg.PoolClient, clubId: string, memberId: string, at: string) {
  const role = await roleAt(c, { clubId, memberId, at });
  if (role !== 'owner' && role !== 'partner' && role !== 'head_manager')
    throw forbidden('RIGHT_DENIED', 'Équipe réservée au patron et au gérant principal');
  return role;
}

// Les personnes du club (membres et invitations en attente), avec leur rôle courant (ou le dernier, pour
// un membre retiré) et les comptoirs de leurs affectations de stock en cours.
const PEOPLE = `
  WITH people AS (
    SELECT 'member'::text AS kind, m.id, m.display_name AS name, a.phone_e164 AS phone,
           m.status, m.joined_at AS added_at, r.role,
           coalesce(cs.names, '{}') AS counters, coalesce(cs.ids, '{}') AS counter_ids
      FROM club.member m
      JOIN platform.account a ON a.id = m.account_id
      LEFT JOIN LATERAL (
        SELECT role FROM club.member_role_period
         WHERE club_id = m.club_id AND member_id = m.id ORDER BY lower(valid) DESC LIMIT 1) r ON true
      LEFT JOIN LATERAL (
        SELECT array_agg(DISTINCT c.name ORDER BY c.name) AS names, array_agg(DISTINCT c.id) AS ids
          FROM club.stock_assignment s
          JOIN club.stock_location l ON l.club_id = s.club_id AND l.id = s.location_id
          JOIN club.counter c ON c.club_id = l.club_id AND c.id = l.counter_id
         WHERE s.club_id = m.club_id AND s.member_id = m.id AND s.ended_at IS NULL AND s.valid @> $2::timestamptz
      ) cs ON true
     WHERE m.club_id = $1
    UNION ALL
    SELECT 'invitation', i.id, coalesce(i.display_name, '—'), i.invitee_phone, 'invited', i.created_at, i.role,
           '{}', '{}'
      FROM platform.invitation i
     WHERE i.club_id = $1 AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > $2::timestamptz
  )`;

export async function listTeam(
  pool: pg.Pool,
  clubId: string,
  memberId: string,
  at: string,
  raw: unknown,
) {
  const q = parse(teamQuery, raw);
  return withClub(pool, clubId, async (c) => {
    await viewer(c, clubId, memberId, at);
    const params: unknown[] = [clubId, at];
    const where: string[] = [];
    const text = q.q?.trim();
    if (text) {
      params.push(`%${text.replace(/[\\%_]/g, (x) => `\\${x}`)}%`);
      const digits = text.replace(/\D/g, '');
      if (digits.length >= 3) {
        params.push(`%${digits}%`);
        where.push(
          `(name ILIKE $${String(params.length - 1)} OR phone LIKE $${String(params.length)})`,
        );
      } else where.push(`name ILIKE $${String(params.length)}`);
    }
    if (q.role) {
      params.push(q.role);
      where.push(`role = $${String(params.length)}`);
    }
    if (q.status) {
      params.push(q.status);
      where.push(`status = $${String(params.length)}`);
    }
    if (q.counter) {
      params.push(q.counter);
      where.push(`$${String(params.length)}::uuid = ANY(counter_ids)`);
    }
    const order =
      q.sort === 'added' ? 'added_at DESC, lower(name), id' : 'lower(name), added_at, id';
    params.push(q.size, (q.page - 1) * q.size);
    const r = await c.query<{
      kind: 'member' | 'invitation';
      id: string;
      name: string;
      role: string | null;
      status: 'active' | 'invited' | 'left';
      added_at: Date;
      counters: string[];
      total: number;
    }>(
      `${PEOPLE}
       SELECT kind, id, name, role, status, added_at, counters, count(*) OVER ()::int AS total
         FROM people ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY ${order}
        LIMIT $${String(params.length - 1)} OFFSET $${String(params.length)}`,
      params,
    );
    let total = r.rows[0]?.total ?? 0;
    if (r.rows.length === 0 && q.page > 1) {
      // Page au-delà de la fin (filtres changés ailleurs) : on renvoie le total pour revenir en arrière.
      const t = await c.query<{ n: number }>(
        `${PEOPLE} SELECT count(*)::int AS n FROM people ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`,
        params.slice(0, -2),
      );
      total = t.rows[0]?.n ?? 0;
    }
    const counters = await c.query<{ id: string; name: string }>(
      'SELECT id, name FROM club.counter WHERE club_id = $1 AND active ORDER BY name',
      [clubId],
    );
    return {
      total,
      page: q.page,
      size: q.size,
      rows: r.rows.map((x): TeamRow => ({
        kind: x.kind,
        id: x.id,
        name: x.name,
        role: x.role,
        status: x.status,
        addedAt: x.added_at.toISOString(),
        counters: x.counters,
      })),
      counters: counters.rows,
    };
  });
}

/** Fiche d'un employé : identité, rôle, affectations, missions et ajustements de droits en cours. */
export async function teamCard(
  pool: pg.Pool,
  clubId: string,
  memberId: string,
  at: string,
  targetId: string,
) {
  return withClub(pool, clubId, async (c) => {
    const viewerRole = await viewer(c, clubId, memberId, at);
    const m = await c.query<{
      id: string;
      display_name: string;
      status: 'active' | 'invited' | 'left';
      joined_at: Date;
      left_at: Date | null;
      left_reason: string | null;
      phone: string;
    }>(
      `SELECT m.id, m.display_name, m.status, m.joined_at, m.left_at, m.left_reason, a.phone_e164 AS phone
         FROM club.member m JOIN platform.account a ON a.id = m.account_id
        WHERE m.club_id = $1 AND m.id = $2`,
      [clubId, targetId],
    );
    const row = m.rows[0];
    if (!row) throw notFound();
    const role = await c.query<{ role: string }>(
      `SELECT role FROM club.member_role_period WHERE club_id = $1 AND member_id = $2
        ORDER BY lower(valid) DESC LIMIT 1`,
      [clubId, targetId],
    );
    const assignments = await c.query<{
      id: string;
      location: string;
      kind: string;
      counter: string | null;
      since: Date;
    }>(
      `SELECT s.id, l.name AS location, l.kind, c.name AS counter, lower(s.valid) AS since
         FROM club.stock_assignment s
         JOIN club.stock_location l ON l.club_id = s.club_id AND l.id = s.location_id
         LEFT JOIN club.counter c ON c.club_id = l.club_id AND c.id = l.counter_id
        WHERE s.club_id = $1 AND s.member_id = $2 AND s.ended_at IS NULL AND s.valid @> $3::timestamptz
        ORDER BY l.kind, l.name`,
      [clubId, targetId, at],
    );
    const missions = await c.query<{ id: string; kind: string; until: Date | null }>(
      `SELECT id, kind, upper(valid) AS until FROM club.mission
        WHERE club_id = $1 AND member_id = $2 AND ended_at IS NULL AND valid @> $3::timestamptz
        ORDER BY lower(valid)`,
      [clubId, targetId, at],
    );
    const adjustments = await c.query<{
      permission_key: string;
      effect: 'grant' | 'restrict';
      until: Date | null;
      reason: string;
    }>(
      `SELECT permission_key, effect, upper(valid) AS until, reason FROM club.permission_adjustment
        WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz ORDER BY permission_key`,
      [clubId, targetId, at],
    );
    return {
      viewerRole,
      memberId: row.id,
      name: row.display_name,
      phone: row.phone,
      status: row.status,
      role: role.rows[0]?.role ?? null,
      joinedAt: row.joined_at.toISOString(),
      leftAt: row.left_at?.toISOString() ?? null,
      leftReason: row.left_reason,
      assignments: assignments.rows.map((a) => ({
        id: a.id,
        location: a.location,
        kind: a.kind,
        counter: a.counter,
        since: a.since.toISOString(),
      })),
      missions: missions.rows.map((x) => ({
        id: x.id,
        kind: x.kind,
        until: x.until?.toISOString() ?? null,
      })),
      adjustments: adjustments.rows.map((x) => ({
        key: x.permission_key,
        effect: x.effect,
        until: x.until?.toISOString() ?? null,
        reason: x.reason,
      })),
    };
  });
}

/** Invitation encore valable : son rôle, le nom prévu et le numéro imposé, pour la renvoyer. */
export async function pendingInvitation(
  pool: pg.Pool,
  clubId: string,
  invitationId: string,
  at: string,
) {
  return withClub(pool, clubId, async (c) => {
    const r = await c.query<{
      role: string;
      display_name: string | null;
      invitee_phone: string | null;
      reactivate_member_id: string | null;
      reason: string | null;
    }>(
      `SELECT role, display_name, invitee_phone, reactivate_member_id, reason FROM platform.invitation
        WHERE club_id = $1 AND id = $2 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $3`,
      [clubId, invitationId, at],
    );
    const inv = r.rows[0];
    if (!inv) throw notFound();
    return inv;
  });
}

export async function revokeInvitation(
  pool: pg.Pool,
  clubId: string,
  invitationId: string,
  at: string,
) {
  await withClub(pool, clubId, (c) =>
    c.query(
      'UPDATE platform.invitation SET revoked_at = $3 WHERE club_id = $1 AND id = $2 AND used_at IS NULL',
      [clubId, invitationId, at],
    ),
  );
}

/** Membre retiré : son dernier rôle, son nom et son numéro, pour l'inviter à revenir (D53). */
export async function leftMember(pool: pg.Pool, clubId: string, memberId: string) {
  return withClub(pool, clubId, async (c) => {
    const r = await c.query<{
      display_name: string;
      phone: string;
      role: string | null;
      status: string;
    }>(
      `SELECT m.display_name, a.phone_e164 AS phone, m.status,
              (SELECT role FROM club.member_role_period WHERE club_id = m.club_id AND member_id = m.id
                ORDER BY lower(valid) DESC LIMIT 1) AS role
         FROM club.member m JOIN platform.account a ON a.id = m.account_id
        WHERE m.club_id = $1 AND m.id = $2`,
      [clubId, memberId],
    );
    const m = r.rows[0];
    if (!m) throw notFound();
    return m;
  });
}

/** D53 : révoque toute invitation de réactivation encore vivante pour cette fiche (une seule à la fois). */
export async function revokeReactivations(
  pool: pg.Pool,
  clubId: string,
  memberId: string,
  at: string,
) {
  await withClub(pool, clubId, (c) =>
    c.query(
      `UPDATE platform.invitation SET revoked_at = $3
        WHERE club_id = $1 AND reactivate_member_id = $2 AND used_at IS NULL AND revoked_at IS NULL`,
      [clubId, memberId, at],
    ),
  );
}

/** Journal de l'établissement : auteur (membre), date, motif. */
export async function auditClub(
  pool: pg.Pool,
  clubId: string,
  actorMemberId: string,
  action: string,
  memberId: string,
  after: Record<string, unknown>,
  reason: string,
) {
  await withClub(pool, clubId, (c) =>
    c.query(
      `INSERT INTO club.audit_event (club_id, actor_member_id, action, entity, entity_id, after, reason)
       VALUES ($1, $2, $3, 'member', $4, $5, $6)`,
      [clubId, actorMemberId, action, memberId, after, reason],
    ),
  );
}

/**
 * Protection contre les doublons à l'invitation : un numéro déjà membre (actif ou désactivé) de
 * l'établissement, ou déjà invité, n'ouvre pas de nouvelle fiche ; on propose la bonne action.
 */
export async function phoneInClub(pool: pg.Pool, clubId: string, phone: string, at: string) {
  return withClub(pool, clubId, async (c) => {
    const m = await c.query<{
      id: string;
      display_name: string;
      status: string;
      role: string | null;
    }>(
      `SELECT m.id, m.display_name, m.status,
              (SELECT role FROM club.member_role_period WHERE club_id = m.club_id AND member_id = m.id
                ORDER BY lower(valid) DESC LIMIT 1) AS role
         FROM club.member m JOIN platform.account a ON a.id = m.account_id
        WHERE m.club_id = $1 AND a.phone_e164 = $2`,
      [clubId, phone],
    );
    const i = await c.query<{ id: string }>(
      `SELECT id FROM platform.invitation WHERE club_id = $1 AND invitee_phone = $2
          AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $3 LIMIT 1`,
      [clubId, phone, at],
    );
    return { member: m.rows[0] ?? null, invitationId: i.rows[0]?.id ?? null };
  });
}
