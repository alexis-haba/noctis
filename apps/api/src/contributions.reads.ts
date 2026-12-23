// S67, part Lot 2 (D84) : contributions individuelles de la soirée. Calcul dans le domaine ; la lecture ne fait que
// rassembler lignes, remises et paiements, puis restreint selon S45 (gérant : comptoirs tenus ; serveur : lui-même).
import { decideFor, withClub } from '@noctis/db';
import { contributions, fg, type Contribution } from '@noctis/domain';
import type pg from 'pg';
import type { ClubContext } from './club.service.ts';
import { ApiError } from './errors.ts';

export interface ContributionsView {
  night: { id: string; label: string; status: string } | null;
  /** Étendue de la lecture : toute l'équipe, les comptoirs tenus, ou soi-même. */
  scope: 'all' | 'counters' | 'own';
  members: (Contribution & { name: string; role: string | null })[];
  totalSalesFg: number;
}

const KEY = 's45.lire_le_classement_simple';

export async function contributionsView(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
  nightId?: string,
): Promise<ContributionsView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const night = (
      await c.query<{ id: string; label: string; status: string }>(
        `SELECT id, label, status FROM club.night WHERE club_id = $1 AND ($2::uuid IS NULL OR id = $2)
          ORDER BY opened_at DESC LIMIT 1`,
        [clubId, nightId ?? null],
      )
    ).rows[0];
    const s = { clubId, memberId: ctx.memberId, at, ...(night ? { nightId: night.id } : {}) };
    const scope: ContributionsView['scope'] | null = (await decideFor(c, s, KEY, {})).allowed
      ? 'all'
      : (await decideFor(c, s, KEY, { assigned: true })).allowed
        ? 'counters'
        : (await decideFor(c, s, KEY, { ownRecord: true })).allowed
          ? 'own'
          : null;
    if (!scope) throw new ApiError(403, 'RIGHT_DENIED', 'Lecture des résultats non autorisée');
    if (!night) return { night: null, scope, members: [], totalSalesFg: 0 };
    // Gérant affecté : lignes des comptoirs qu'il a tenus pendant la soirée.
    const counters =
      scope === 'counters'
        ? (
            await c.query<{ counter_id: string }>(
              `SELECT DISTINCT counter_id FROM club.shift
                WHERE club_id = $1 AND night_id = $2 AND holder_member_id = $3`,
              [clubId, night.id, ctx.memberId],
            )
          ).rows.map((r) => r.counter_id)
        : null;
    const lines = (
      await c.query<{
        id: string;
        taker: string;
        kind: string;
        qty: number;
        unit_net: number;
        deliveries: { memberId: string; qty: number }[] | null;
      }>(
        `SELECT l.id, o.waiter_member_id AS taker, o.kind,
                greatest(0, l.qty - l.cancelled_qty - l.refused_qty) AS qty,
                l.unit_price_fg - l.unit_discount_fg AS unit_net,
                (SELECT json_agg(json_build_object('memberId', d.delivered_by, 'qty', d.qty))
                   FROM club.line_delivery d WHERE d.club_id = l.club_id AND d.line_id = l.id) AS deliveries
           FROM club.order_line l
           JOIN club.service_order o ON o.club_id = l.club_id AND o.id = l.order_id
          WHERE l.club_id = $1 AND l.night_id = $2 AND l.status IN ('accepted', 'delivered')
            AND ($3::uuid[] IS NULL OR l.counter_id = ANY($3::uuid[]))`,
        [clubId, night.id, counters],
      )
    ).rows;
    const payments = (
      await c.query<{ received_by: string; amount_fg: number }>(
        `SELECT p.received_by, p.amount_fg FROM club.payment p
          WHERE p.club_id = $1 AND p.night_id = $2 AND p.status <> 'rejected'
            AND ($3::uuid[] IS NULL OR p.shift_id IN (SELECT id FROM club.shift WHERE club_id = $1 AND counter_id = ANY($3::uuid[])))`,
        [clubId, night.id, counters],
      )
    ).rows;
    const result = contributions(
      lines.map((l) => ({
        lineId: l.id,
        takerId: l.taker,
        direct: l.kind === 'direct',
        qty: l.qty,
        unitNetFg: fg(l.unit_net),
        deliveries: (l.deliveries ?? []).map((d) => ({ memberId: d.memberId, qty: d.qty })),
      })),
      payments.map((p) => ({ receivedBy: p.received_by, amountFg: fg(p.amount_fg) })),
    );
    const names = new Map(
      (
        await c.query<{ id: string; name: string; role: string | null }>(
          `SELECT m.id, m.display_name AS name, club.role_at($1, m.id, $3) AS role
             FROM club.member m WHERE m.club_id = $1 AND m.id = ANY($2::uuid[])`,
          [clubId, result.members.map((m) => m.memberId), at],
        )
      ).rows.map((r) => [r.id, r]),
    );
    const members = result.members
      .filter((m) => scope !== 'own' || m.memberId === ctx.memberId)
      .map((m) => ({
        ...m,
        name: names.get(m.memberId)?.name ?? '—',
        role: names.get(m.memberId)?.role ?? null,
      }));
    return {
      night,
      scope,
      members,
      // Le serveur ne voit que sa part ; le total de l'équipe n'est pas une donnée personnelle à lui.
      totalSalesFg:
        scope === 'own' ? members.reduce((a, m) => a + m.salesFg, 0) : result.totalSalesFg,
    };
  });
}
