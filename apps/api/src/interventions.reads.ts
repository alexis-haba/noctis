// D82 : soirées nécessitant une intervention, paginées (les rapports détaillés relèvent du Lot 3). Une soirée y
// figure tant qu'il reste : une clôture à terminer, un écart non arbitré (D75), une quarantaine ouverte, un impayé
// non recouvré (D83) ou des espèces tardives (D77). Sert aussi de notification (cloche) aux personnes autorisées.
import { lateCashOf, roleAt, withClub } from '@noctis/db';
import type pg from 'pg';
import type { ClubContext } from './club.service.ts';
import { ApiError } from './errors.ts';

export interface InterventionNight {
  id: string;
  label: string;
  businessDate: string;
  status: string;
  variances: number;
  variancesFg: number;
  assignedToMe: number;
  quarantine: number;
  unpaid: number;
  unpaidFg: number;
  lateCash: number;
}

export interface InterventionsView {
  total: number;
  page: number;
  size: number;
  /** Écarts dont le traitement m'est confié, toutes soirées confondues (badge de la cloche). */
  assignedToMe: number;
  nights: InterventionNight[];
}

/** Reste dû réel d'une ligne réglable (même règle que le domaine : lineDue). */
const LINE_DUE = `greatest(0, (l.qty - l.cancelled_qty - l.refused_qty) * (l.unit_price_fg - l.unit_discount_fg)
                    - l.paid_fg - l.credited_fg)`;

export async function interventionsView(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
  page = 1,
  size = 20,
): Promise<InterventionsView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const role = await roleAt(c, { clubId, memberId: ctx.memberId, at });
    if (!['owner', 'partner', 'head_manager'].includes(role ?? ''))
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé au gérant principal et au patron');
    const candidates = `
      SELECT n.id FROM club.night n
       WHERE n.club_id = $1 AND (
         n.status IN ('service_ended', 'closed_provisional')
         OR EXISTS (SELECT 1 FROM club.cash_variance v WHERE v.club_id = n.club_id AND v.night_id = n.id AND v.status = 'to_review')
         OR EXISTS (SELECT 1 FROM club.stock_variance v WHERE v.club_id = n.club_id AND v.night_id = n.id AND v.status = 'to_review')
         OR EXISTS (SELECT 1 FROM club.quarantine_item q JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
                     WHERE q.club_id = n.club_id AND o.night_id = n.id AND q.status = 'open')
         OR EXISTS (SELECT 1 FROM club.unpaid_case u JOIN club.order_line l ON l.club_id = u.club_id AND l.tab_id = u.tab_id
                     WHERE u.club_id = n.club_id AND u.night_id = n.id AND l.status IN ('accepted', 'delivered')
                       AND ${LINE_DUE} > 0))`;
    const total =
      (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${candidates}) x`, [clubId]))
        .rows[0]?.n ?? 0;
    const rows = (
      await c.query<{
        id: string;
        label: string;
        business_date: string;
        status: string;
        variances: number;
        variances_fg: number;
        assigned: number;
        quarantine: number;
        unpaid: number;
        unpaid_fg: number;
      }>(
        `SELECT n.id, n.label, n.business_date::text, n.status,
                (SELECT count(*) FROM club.cash_variance v WHERE v.club_id = n.club_id AND v.night_id = n.id AND v.status = 'to_review')::int
                  + (SELECT count(*) FROM club.stock_variance v WHERE v.club_id = n.club_id AND v.night_id = n.id AND v.status = 'to_review')::int AS variances,
                (SELECT coalesce(sum(amount_fg), 0) FROM club.cash_variance v WHERE v.club_id = n.club_id AND v.night_id = n.id AND v.status = 'to_review')::bigint AS variances_fg,
                (SELECT count(*) FROM club.variance_assignment a
                  WHERE a.club_id = n.club_id AND a.night_id = n.id AND a.assignee_member_id = $2
                    AND a.created_at = (SELECT max(b.created_at) FROM club.variance_assignment b WHERE b.club_id = a.club_id AND b.variance_id = a.variance_id)
                    AND (EXISTS (SELECT 1 FROM club.cash_variance v WHERE v.club_id = a.club_id AND v.id = a.variance_id AND v.status = 'to_review')
                      OR EXISTS (SELECT 1 FROM club.stock_variance v WHERE v.club_id = a.club_id AND v.id = a.variance_id AND v.status = 'to_review')))::int AS assigned,
                (SELECT count(*) FROM club.quarantine_item q JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
                  WHERE q.club_id = n.club_id AND o.night_id = n.id AND q.status = 'open')::int AS quarantine,
                (SELECT count(DISTINCT u.tab_id) FROM club.unpaid_case u JOIN club.order_line l ON l.club_id = u.club_id AND l.tab_id = u.tab_id
                  WHERE u.club_id = n.club_id AND u.night_id = n.id AND l.status IN ('accepted', 'delivered') AND ${LINE_DUE} > 0)::int AS unpaid,
                (SELECT coalesce(sum(${LINE_DUE}), 0) FROM club.order_line l
                  WHERE l.club_id = n.club_id AND l.status IN ('accepted', 'delivered')
                    AND l.tab_id IN (SELECT u.tab_id FROM club.unpaid_case u WHERE u.club_id = n.club_id AND u.night_id = n.id))::bigint AS unpaid_fg
           FROM club.night n WHERE n.club_id = $1 AND n.id IN (${candidates})
          ORDER BY n.opened_at DESC LIMIT $3 OFFSET $4`,
        [clubId, ctx.memberId, size, (page - 1) * size],
      )
    ).rows;
    const nights: InterventionNight[] = [];
    for (const r of rows)
      nights.push({
        id: r.id,
        label: r.label,
        businessDate: r.business_date,
        status: r.status,
        variances: r.variances,
        variancesFg: r.variances_fg,
        assignedToMe: r.assigned,
        quarantine: r.quarantine,
        unpaid: r.unpaid,
        unpaidFg: r.unpaid_fg,
        lateCash: r.status === 'closed_final' ? 0 : (await lateCashOf(c, clubId, r.id)).length,
      });
    const assignedToMe =
      (
        await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM club.variance_assignment a
          WHERE a.club_id = $1 AND a.assignee_member_id = $2
            AND a.created_at = (SELECT max(b.created_at) FROM club.variance_assignment b WHERE b.club_id = a.club_id AND b.variance_id = a.variance_id)
            AND (EXISTS (SELECT 1 FROM club.cash_variance v WHERE v.club_id = a.club_id AND v.id = a.variance_id AND v.status = 'to_review')
              OR EXISTS (SELECT 1 FROM club.stock_variance v WHERE v.club_id = a.club_id AND v.id = a.variance_id AND v.status = 'to_review'))`,
          [clubId, ctx.memberId],
        )
      ).rows[0]?.n ?? 0;
    return { total, page, size, assignedToMe, nights };
  });
}
