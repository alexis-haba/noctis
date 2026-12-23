// Lot 3 · 3.2 (S30, D17) : livraisons et registre des dommages. Lecture seule ; les écritures passent par le moteur
// (stock.receive, damage.decide), qui revérifie chaque droit. Le coût proposé est le dernier coût du bon, sinon le
// coût moyen du stock ; il reste modifiable et se fige à l'entrée.
import { decideFor, withClub } from '@noctis/db';
import type pg from 'pg';
import type { ClubContext } from './club.service.ts';
import { ApiError } from './errors.ts';

export interface ReceivingView {
  locations: { id: string; name: string; kind: string; counterName: string | null }[];
  products: { id: string; name: string; category: string; costFg: number | null }[];
  receipts: {
    id: string;
    at: string;
    locationName: string;
    supplierName: string | null;
    reference: string | null;
    receivedByName: string;
    valueFg: number;
    lines: {
      productName: string;
      expected: number | null;
      delivered: number;
      accepted: number;
      damaged: number;
      toReturn: number;
      unitCostFg: number;
    }[];
  }[];
  damages: {
    id: string;
    at: string;
    productName: string;
    locationName: string;
    cause: 'damaged' | 'to_return';
    source: 'receipt' | 'count';
    qty: number;
    left: number;
    valueFg: number;
    recordedByName: string;
    decisions: {
      decision: 'returned' | 'written_off';
      qty: number;
      reason: string;
      by: string;
      at: string;
    }[];
  }[];
  caps: { receive: boolean; decide: boolean };
}

export async function receivingView(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
): Promise<ReceivingView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const s = { clubId, memberId: ctx.memberId, at };
    const can = async (key: string) =>
      (await decideFor(c, s, key, {})).allowed ||
      (await decideFor(c, s, key, { assigned: true })).allowed;
    const caps = {
      receive: await can('s30.receptionner_une_livraison'),
      decide: await can('s44.examiner_les_ecarts_de_stock'),
    };
    if (!caps.receive && !caps.decide)
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé aux gérants affectés et au patron');
    const locations = (
      await c.query<{ id: string; name: string; kind: string; counter_name: string | null }>(
        `SELECT l.id, l.name, l.kind, ct.name AS counter_name FROM club.stock_location l
           LEFT JOIN club.counter ct ON ct.club_id = l.club_id AND ct.id = l.counter_id
          WHERE l.club_id = $1 AND l.active AND l.kind IN ('storeroom', 'fridge', 'counter_shelf')
          ORDER BY (l.kind = 'storeroom') DESC, ct.name NULLS FIRST, l.name`,
        [clubId],
      )
    ).rows.map((l) => ({ id: l.id, name: l.name, kind: l.kind, counterName: l.counter_name }));
    const products = (
      await c.query<{ id: string; name: string; category: string; cost: number | null }>(
        `SELECT p.id, p.name, p.category,
                coalesce(
                  (SELECT rl.unit_cost_fg FROM club.stock_receipt_line rl JOIN club.stock_receipt r
                      ON r.club_id = rl.club_id AND r.id = rl.receipt_id
                    WHERE rl.club_id = p.club_id AND rl.product_id = p.id ORDER BY r.at DESC LIMIT 1),
                  (SELECT CASE WHEN sum(b.balance) > 0 THEN (sum(b.value_fg) / sum(b.balance))::bigint END
                     FROM club.account_balance b JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
                    WHERE a.club_id = p.club_id AND a.product_id = p.id AND a.kind = 'stock_free')) AS cost
           FROM club.product p WHERE p.club_id = $1 AND p.active ORDER BY p.category, p.name`,
        [clubId],
      )
    ).rows.map((p) => ({ id: p.id, name: p.name, category: p.category, costFg: p.cost }));
    const receipts = (
      await c.query<{
        id: string;
        at: Date;
        location_name: string;
        supplier_name: string | null;
        reference: string | null;
        by_name: string;
        value_fg: number;
        lines: ReceivingView['receipts'][number]['lines'];
      }>(
        `SELECT r.id, r.at, l.name AS location_name, r.supplier_name, r.reference, m.display_name AS by_name, r.value_fg,
                (SELECT json_agg(json_build_object('productName', p.name, 'expected', x.qty_expected, 'delivered', x.qty_delivered,
                          'accepted', x.qty_accepted, 'damaged', x.qty_damaged, 'toReturn', x.qty_to_return,
                          'unitCostFg', x.unit_cost_fg) ORDER BY x.line_no)
                   FROM club.stock_receipt_line x JOIN club.product p ON p.club_id = x.club_id AND p.id = x.product_id
                  WHERE x.club_id = r.club_id AND x.receipt_id = r.id) AS lines
           FROM club.stock_receipt r
           JOIN club.stock_location l ON l.club_id = r.club_id AND l.id = r.location_id
           JOIN club.member m ON m.club_id = r.club_id AND m.id = r.received_by
          WHERE r.club_id = $1 ORDER BY r.at DESC LIMIT 20`,
        [clubId],
      )
    ).rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      locationName: r.location_name,
      supplierName: r.supplier_name,
      reference: r.reference,
      receivedByName: r.by_name,
      valueFg: r.value_fg,
      lines: r.lines,
    }));
    const damages = (
      await c.query<{
        id: string;
        at: Date;
        product_name: string;
        location_name: string;
        cause: 'damaged' | 'to_return';
        source: 'receipt' | 'count';
        qty: number;
        done: number;
        value_fg: number;
        by_name: string;
        decisions: ReceivingView['damages'][number]['decisions'] | null;
      }>(
        `SELECT d.id, d.at, p.name AS product_name, l.name AS location_name, d.cause, d.source, d.qty, d.value_fg,
                m.display_name AS by_name,
                coalesce((SELECT sum(x.qty) FROM club.damage_decision x WHERE x.club_id = d.club_id AND x.damage_id = d.id), 0)::int AS done,
                (SELECT json_agg(json_build_object('decision', x.decision, 'qty', x.qty, 'reason', x.reason,
                          'by', xm.display_name, 'at', x.at) ORDER BY x.at)
                   FROM club.damage_decision x JOIN club.member xm ON xm.club_id = x.club_id AND xm.id = x.decided_by
                  WHERE x.club_id = d.club_id AND x.damage_id = d.id) AS decisions
           FROM club.damage_record d
           JOIN club.product p ON p.club_id = d.club_id AND p.id = d.product_id
           JOIN club.stock_location l ON l.club_id = d.club_id AND l.id = d.location_id
           JOIN club.member m ON m.club_id = d.club_id AND m.id = d.recorded_by
          WHERE d.club_id = $1
          ORDER BY (d.qty > coalesce((SELECT sum(x.qty) FROM club.damage_decision x WHERE x.club_id = d.club_id AND x.damage_id = d.id), 0)) DESC,
                   d.at DESC
          LIMIT 50`,
        [clubId],
      )
    ).rows.map((d) => ({
      id: d.id,
      at: d.at.toISOString(),
      productName: d.product_name,
      locationName: d.location_name,
      cause: d.cause,
      source: d.source,
      qty: d.qty,
      left: d.qty - d.done,
      valueFg: d.value_fg,
      recordedByName: d.by_name,
      decisions: d.decisions ?? [],
    }));
    return { locations, products, receipts, damages, caps };
  });
}
