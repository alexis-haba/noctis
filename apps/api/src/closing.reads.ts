// Planche Indigo 10 : clôture provisoire. Lecture de la dernière soirée non clôturée définitivement, même
// après la fin du service (la vue de service ne porte que la soirée en exploitation) : comptoirs, comptages
// de caisse (attendu, compté, écart), contrôles et exceptions. Lecture seule ; les écritures passent par
// night.end_service, shift.close et night.close_provisional (applyOperation).
import { decideFor, roleAt, withClub } from '@noctis/db';
import type pg from 'pg';
import type { ClubContext } from './club.service.ts';
import { ApiError } from './errors.ts';

export interface ClosingView {
  night: { id: string; label: string; businessDate: string; status: string } | null;
  counters: {
    id: string;
    name: string;
    holderName: string | null;
    holderId: string | null;
    shiftId: string | null;
    open: boolean;
    count: {
      expectedFg: number;
      countedFg: number;
      varianceFg: number;
      by: string;
      at: string;
    } | null;
  }[];
  controls: {
    linesOpen: number;
    transfersInTransit: number;
    stockInTransit: number;
    paymentsToConfirm: number;
    variances: number;
    variancesFg: number;
    lateCash: number;
    lateCashFg: number;
  };
  caps: { endService: boolean; closeProvisional: boolean };
}

const n = (v: string | number | null) => Number(v ?? 0);

export async function closingView(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
): Promise<ClosingView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const role = await roleAt(c, { clubId, memberId: ctx.memberId, at });
    if (!['owner', 'partner', 'head_manager'].includes(role ?? ''))
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé au gérant principal et au patron');
    const night = (
      await c.query<{ id: string; label: string; business_date: string; status: string }>(
        `SELECT id, label, business_date::text, status FROM club.night
          WHERE club_id = $1 AND status <> 'closed_final' ORDER BY opened_at DESC LIMIT 1`,
        [clubId],
      )
    ).rows[0];
    const empty = {
      linesOpen: 0,
      transfersInTransit: 0,
      stockInTransit: 0,
      paymentsToConfirm: 0,
      variances: 0,
      variancesFg: 0,
      lateCash: 0,
      lateCashFg: 0,
    };
    if (!night)
      return {
        night: null,
        counters: [],
        controls: empty,
        caps: { endService: false, closeProvisional: false },
      };
    // Dernier poste de chaque comptoir de la soirée et son dernier comptage (relève ou clôture).
    const rows = await c.query<{
      id: string;
      name: string;
      shift_id: string | null;
      holder_id: string | null;
      holder_name: string | null;
      closed: boolean | null;
      expected_fg: string | null;
      counted_fg: string | null;
      counted_by: string | null;
      counted_at: Date | null;
    }>(
      `SELECT ct.id, ct.name, s.id AS shift_id, s.holder_member_id AS holder_id, m.display_name AS holder_name,
              s.closed_at IS NOT NULL AS closed, cc.expected_fg, cc.counted_fg, cb.display_name AS counted_by,
              cc.counted_at
         FROM club.counter ct
         LEFT JOIN LATERAL (SELECT * FROM club.shift x WHERE x.club_id = ct.club_id AND x.counter_id = ct.id
                              AND x.night_id = $2 ORDER BY x.opened_at DESC LIMIT 1) s ON true
         LEFT JOIN club.member m ON m.club_id = s.club_id AND m.id = s.holder_member_id
         LEFT JOIN club.cash_count cc ON cc.club_id = s.club_id AND cc.shift_id = s.id
         LEFT JOIN club.member cb ON cb.club_id = cc.club_id AND cb.id = cc.counted_by
        WHERE ct.club_id = $1 AND ct.active AND ct.kind = 'bar' ORDER BY ct.name`,
      [clubId, night.id],
    );
    const k = (
      await c.query<Record<keyof typeof empty, string>>(
        `WITH late AS (
           -- Saisie hors ligne arrivée après le comptage : reste dans le tiroir clos, à remettre (jamais fondue).
           SELECT b.balance FROM club.account_balance b
             JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
             JOIN club.shift s ON s.club_id = a.club_id AND s.id = a.shift_id
            WHERE b.club_id = $1 AND s.night_id = $2 AND a.kind = 'drawer' AND s.closed_at IS NOT NULL AND b.balance <> 0)
         SELECT
           (SELECT count(*) FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status IN ('pending', 'accepted')) AS "linesOpen",
           (SELECT count(*) FROM club.money_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'declared') AS "transfersInTransit",
           (SELECT count(*) FROM club.stock_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'sent') AS "stockInTransit",
           (SELECT count(*) FROM club.payment WHERE club_id = $1 AND night_id = $2 AND status = 'declared') AS "paymentsToConfirm",
           (SELECT count(*) FROM club.cash_variance WHERE club_id = $1 AND night_id = $2) AS variances,
           (SELECT coalesce(sum(amount_fg), 0) FROM club.cash_variance WHERE club_id = $1 AND night_id = $2) AS "variancesFg",
           (SELECT count(*) FROM late) AS "lateCash",
           (SELECT coalesce(sum(balance), 0) FROM late) AS "lateCashFg"`,
        [clubId, night.id],
      )
    ).rows[0];
    const scope = { clubId, memberId: ctx.memberId, at, nightId: night.id };
    const can = async (key: string) => (await decideFor(c, scope, key, {})).allowed;
    const lock = await can('s41.consolider_et_verrouiller_la_soiree');
    return {
      night: {
        id: night.id,
        label: night.label,
        businessDate: night.business_date,
        status: night.status,
      },
      counters: rows.rows.map((r) => ({
        id: r.id,
        name: r.name,
        holderName: r.holder_name,
        holderId: r.holder_id,
        shiftId: r.shift_id,
        open: r.shift_id !== null && r.closed === false,
        count:
          r.counted_fg === null || r.counted_at === null
            ? null
            : {
                expectedFg: n(r.expected_fg),
                countedFg: n(r.counted_fg),
                varianceFg: n(r.counted_fg) - n(r.expected_fg),
                by: r.counted_by ?? '',
                at: r.counted_at.toISOString(),
              },
      })),
      controls: {
        linesOpen: n(k?.linesOpen ?? 0),
        transfersInTransit: n(k?.transfersInTransit ?? 0),
        stockInTransit: n(k?.stockInTransit ?? 0),
        paymentsToConfirm: n(k?.paymentsToConfirm ?? 0),
        variances: n(k?.variances ?? 0),
        variancesFg: n(k?.variancesFg ?? 0),
        lateCash: n(k?.lateCash ?? 0),
        lateCashFg: n(k?.lateCashFg ?? 0),
      },
      caps: {
        endService: night.status === 'operating' && lock,
        closeProvisional: night.status !== 'operating' && lock,
      },
    };
  });
}
