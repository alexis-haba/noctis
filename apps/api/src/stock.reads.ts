// Lot 3 · 3.2 (S30, D17) : livraisons et registre des dommages. Lecture seule ; les écritures passent par le moteur
// (stock.receive, damage.decide), qui revérifie chaque droit. Le coût proposé est le dernier coût du bon, sinon le
// coût moyen du stock ; il reste modifiable et se fige à l'entrée.
import { decideFor, ruleAt, withClub } from '@noctis/db';
import type pg from 'pg';
import type { ClubContext } from './club.service.ts';
import { ApiError } from './errors.ts';

export interface ReceivingView {
  locations: { id: string; name: string; kind: string; counterName: string | null }[];
  products: { id: string; name: string; category: string; costFg: number | null }[];
  /** D101 : conditionnements par produit et fournisseurs actifs (sélection dans « Nouvelle livraison »). */
  packagings: { id: string; productId: string; kind: string; label: string; units: number }[];
  suppliers: { id: string; name: string; occasional: boolean; phone: string | null }[];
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
  /** S33 / S43 : contrôle des restes de la soirée en cours, par emplacement (avant tout mouvement). */
  control: {
    mode: 'strict' | 'flexible';
    nightId: string;
    nightLabel: string;
    previousLabel: string | null;
    locations: { id: string; checked: boolean; moved: boolean; products: string[] }[];
  } | null;
  /** S28 : écarts à examiner, candidats au rapprochement, et rapprochements validés. */
  variances: {
    id: string;
    at: string;
    nightLabel: string | null;
    productId: string;
    productName: string;
    locationId: string;
    locationName: string;
    qty: number;
    valueFg: number;
    attribution: string | null;
    /** Comptage d'origine (recomptage possible) et dernière quantité saisie. */
    countId: string | null;
    lastCounted: number | null;
    countedBy: string | null;
  }[];
  matches: {
    id: string;
    at: string;
    productName: string;
    qty: number;
    plusLocation: string;
    minusLocation: string;
    reason: string;
    validatedBy: string;
    authorizedBy: string | null;
  }[];
  caps: { receive: boolean; decide: boolean; count: boolean; match: boolean };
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
      count: await can('s59.compter_le_magasin'),
      match: (await decideFor(c, s, 's28.valider_un_rapprochement', {})).allowed,
    };
    if (!caps.receive && !caps.decide && !caps.count)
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
                    WHERE rl.club_id = p.club_id AND rl.product_id = p.id AND NOT rl.cost_pending ORDER BY r.at DESC LIMIT 1),
                  (SELECT CASE WHEN sum(b.balance) > 0 THEN (sum(b.value_fg) / sum(b.balance))::bigint END
                     FROM club.account_balance b JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
                    WHERE a.club_id = p.club_id AND a.product_id = p.id AND a.unit = 'unit' AND a.kind = 'stock_free')) AS cost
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
    const night = (
      await c.query<{ id: string; label: string; previous: string | null }>(
        `SELECT n.id, n.label,
                (SELECT p.label FROM club.night p WHERE p.club_id = n.club_id AND p.opened_at < n.opened_at
                  ORDER BY p.opened_at DESC LIMIT 1) AS previous
           FROM club.night n WHERE n.club_id = $1 AND n.status IN ('operating', 'service_ended', 'closed_provisional')
          ORDER BY n.opened_at DESC LIMIT 1`,
        [clubId],
      )
    ).rows[0];
    let control: ReceivingView['control'] = null;
    if (night) {
      const st = await c.query<{
        id: string;
        checked: boolean;
        moved: boolean;
        products: string[] | null;
      }>(
        `SELECT l.id,
                EXISTS (SELECT 1 FROM club.stock_count k WHERE k.club_id = l.club_id AND k.night_id = $2
                          AND k.location_id = l.id AND k.kind = 'opening') AS checked,
                EXISTS (SELECT 1 FROM club.ledger_tx t
                          JOIN club.ledger_entry e ON e.club_id = t.club_id AND e.tx_id = t.id
                          JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
                         WHERE t.club_id = l.club_id AND t.night_id = $2 AND a.location_id = l.id) AS moved,
                (SELECT array_agg(a.product_id ORDER BY a.product_id) FROM club.account_balance b
                   JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
                  WHERE a.club_id = l.club_id AND a.location_id = l.id AND a.unit = 'unit' AND a.kind IN ('stock_free', 'stock_reserved')
                    AND b.balance > 0) AS products
           FROM club.stock_location l WHERE l.club_id = $1 AND l.active AND l.kind IN ('storeroom', 'fridge', 'counter_shelf')`,
        [clubId, night.id],
      );
      const late = (
        await ruleAt(c, clubId, 'stock.takeover.late_check', {}, new Date(at).toISOString())
      ).value;
      control = {
        mode: late === true ? 'flexible' : 'strict',
        nightId: night.id,
        nightLabel: night.label,
        previousLabel: night.previous,
        locations: st.rows.map((r) => ({
          id: r.id,
          checked: r.checked,
          moved: r.moved,
          products: [...new Set(r.products ?? [])],
        })),
      };
    }
    const variances = (
      await c.query<{
        id: string;
        created_at: Date;
        night_label: string | null;
        product_id: string;
        product_name: string;
        location_id: string;
        location_name: string;
        qty: number;
        value_fg: number;
        attribution: string | null;
        count_id: string | null;
        last_counted: number | null;
        counted_by: string | null;
      }>(
        `SELECT v.id, v.created_at, v.attribution,
                CASE WHEN v.source = 'count' THEN v.source_id END AS count_id,
                (SELECT k.counted_by FROM club.stock_count k WHERE k.club_id = v.club_id AND k.id = v.source_id) AS counted_by,
                CASE WHEN v.source = 'count' THEN (SELECT l.counted_qty FROM club.stock_count_line l
                   JOIN club.stock_count k ON k.club_id = l.club_id AND k.id = l.count_id
                  WHERE l.club_id = v.club_id AND l.product_id = v.product_id AND (k.id = v.source_id OR k.recount_of = v.source_id)
                  ORDER BY k.counted_at DESC, k.id DESC LIMIT 1) END AS last_counted, n.label AS night_label, v.product_id, p.name AS product_name, v.location_id,
                l.name AS location_name, v.qty, v.value_fg
           FROM club.stock_variance v
           JOIN club.product p ON p.club_id = v.club_id AND p.id = v.product_id
           JOIN club.stock_location l ON l.club_id = v.club_id AND l.id = v.location_id
           LEFT JOIN club.night n ON n.club_id = v.club_id AND n.id = v.night_id
          WHERE v.club_id = $1 AND v.status = 'to_review'
          ORDER BY v.created_at DESC LIMIT 60`,
        [clubId],
      )
    ).rows.map((v) => ({
      id: v.id,
      at: v.created_at.toISOString(),
      nightLabel: v.night_label,
      productId: v.product_id,
      productName: v.product_name,
      locationId: v.location_id,
      locationName: v.location_name,
      qty: v.qty,
      valueFg: v.value_fg,
      attribution: v.attribution,
      countId: v.count_id,
      lastCounted: v.last_counted,
      countedBy: v.counted_by,
    }));
    const matches = (
      await c.query<{
        id: string;
        at: Date;
        product_name: string;
        qty: number;
        plus_location: string;
        minus_location: string;
        reason: string;
        validated_by: string;
        authorized_by: string | null;
      }>(
        `SELECT m.id, m.at, p.name AS product_name, m.qty, lp.name AS plus_location, lm.name AS minus_location, m.reason,
                vm.display_name AS validated_by, am.display_name AS authorized_by
           FROM club.stock_match m
           JOIN club.product p ON p.club_id = m.club_id AND p.id = m.product_id
           JOIN club.stock_variance vp ON vp.club_id = m.club_id AND vp.id = m.plus_variance_id
           JOIN club.stock_variance vn ON vn.club_id = m.club_id AND vn.id = m.minus_variance_id
           JOIN club.stock_location lp ON lp.club_id = m.club_id AND lp.id = vp.location_id
           JOIN club.stock_location lm ON lm.club_id = m.club_id AND lm.id = vn.location_id
           JOIN club.member vm ON vm.club_id = m.club_id AND vm.id = m.validated_by
           LEFT JOIN club.member am ON am.club_id = m.club_id AND am.id = m.authorized_by
          WHERE m.club_id = $1 ORDER BY m.at DESC LIMIT 20`,
        [clubId],
      )
    ).rows.map((m) => ({
      id: m.id,
      at: m.at.toISOString(),
      productName: m.product_name,
      qty: m.qty,
      plusLocation: m.plus_location,
      minusLocation: m.minus_location,
      reason: m.reason,
      validatedBy: m.validated_by,
      authorizedBy: m.authorized_by,
    }));
    const packagings = (
      await c.query<{ id: string; product_id: string; kind: string; label: string; units: number }>(
        'SELECT id, product_id, kind, label, units FROM club.packaging WHERE club_id = $1 AND active ORDER BY units, label',
        [clubId],
      )
    ).rows.map((x) => ({
      id: x.id,
      productId: x.product_id,
      kind: x.kind,
      label: x.label,
      units: x.units,
    }));
    const suppliers = (
      await c.query<{ id: string; name: string; occasional: boolean; phone: string | null }>(
        `SELECT id, name, occasional, phone FROM club.supplier WHERE club_id = $1 AND active AND merged_into IS NULL
          ORDER BY occasional, name_key LIMIT 500`,
        [clubId],
      )
    ).rows;
    return {
      locations,
      products,
      packagings,
      suppliers,
      receipts,
      damages,
      control,
      variances,
      matches,
      caps,
    };
  });
}
