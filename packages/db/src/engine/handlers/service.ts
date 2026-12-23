// Service : factures, commandes, décisions, remises physiques, annulations, ventes directes.
// D16 : réservation à l'acceptation, sortie à la remise physique ; D17 : prix et coût figés.
import { keptBottleEntries, recordPours, releaseDoses, reserveDoses } from './bottles.ts';
import { assertTakenOver } from './takeover.ts';
import type { CancelOutcome, Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { Entry } from '../ledger.ts';
import { checkAuthorization } from './authorization.ts';
import { sharedWith } from './share.ts';
import type { HandlerResult } from './types.ts';

interface LineRow {
  id: string;
  order_id: string;
  night_id: string;
  tab_id: string | null;
  counter_id: string;
  product_id: string;
  sale_format_id: string;
  qty: number;
  unit_price_fg: number;
  unit_discount_fg: number;
  status: string;
  decided_by: string | null;
  reserved_qty: number;
  delivered_qty: number;
  cancelled_qty: number;
  refused_qty: number;
  paid_fg: number;
  credited_fg: number;
  refunded_fg: number;
  credit_released_fg: number;
  cost_fg: number;
  units_out: number | null;
  /** 3.4 : vente à la dose (ml) ; exclusif de units_out. */
  dose_ml: number | null;
  waiter_member_id: string;
  captured_offline: boolean;
}

const LINE_SELECT = `SELECT l.id, l.order_id, l.night_id, l.tab_id, l.counter_id, l.product_id, l.sale_format_id, l.qty,
    l.unit_price_fg, l.unit_discount_fg, l.status, l.decided_by, l.reserved_qty, l.delivered_qty, l.cancelled_qty, l.refused_qty,
    l.paid_fg, l.credited_fg, l.refunded_fg, l.credit_released_fg, l.cost_fg, f.units_out, f.dose_ml, o.waiter_member_id, o.captured_offline
  FROM club.order_line l
  JOIN club.sale_format f ON f.club_id = l.club_id AND f.id = l.sale_format_id
  JOIN club.service_order o ON o.club_id = l.club_id AND o.id = l.order_id`;

export async function lockLine(ctx: OpContext, lineId: string): Promise<LineRow> {
  // Verrou de ligne : sérialise décisions, remises, annulations et paiements concurrents (multi-appareils).
  return ctx.one<LineRow>(
    `${LINE_SELECT} WHERE l.club_id = $1 AND l.id = $2 FOR UPDATE OF l`,
    [ctx.clubId, lineId],
    'Ligne',
  );
}

/** Quantité encore ouverte d'une ligne : ni annulée ni refusée (D56). */
export const openQty = (l: LineRow): number => l.qty - l.cancelled_qty - l.refused_qty;
/** Quantité de stock par unité vendue : unités (bouteilles) ou ml (dose, 3.4). */
const perUnit = (l: LineRow): number => l.units_out ?? l.dose_ml ?? 1;

/** Emplacement de service d'un comptoir (étagère ou frigo). */
async function counterLocation(ctx: OpContext, counterId: string): Promise<string> {
  const r = await ctx.one<{ id: string }>(
    `SELECT id FROM club.stock_location WHERE club_id = $1 AND counter_id = $2 AND active
       AND kind IN ('counter_shelf', 'fridge') ORDER BY (kind = 'counter_shelf') DESC, id LIMIT 1`,
    [ctx.clubId, counterId],
    'Emplacement du comptoir',
  );
  return r.id;
}

/** Tarif en vigueur à l'instant de la commande : espace VIP > espace > tarif général (S34, S64). */
async function priceFor(
  ctx: OpContext,
  saleFormatId: string,
  scope: { areaId: string | null; vipSectionId: string | null },
): Promise<{ id: string; price_fg: number; units_out: number | null; product_id: string }> {
  const r = await ctx.q<{
    id: string;
    price_fg: number;
    units_out: number | null;
    product_id: string;
  }>(
    `SELECT p.id, p.price_fg, f.units_out, f.product_id FROM club.price p
       JOIN club.sale_format f ON f.club_id = p.club_id AND f.id = p.sale_format_id
      WHERE p.club_id = $1 AND p.sale_format_id = $2 AND p.valid_from <= $3::timestamptz AND f.active
        AND (p.vip_section_id IS NULL OR p.vip_section_id = $4) AND (p.area_id IS NULL OR p.area_id = $5)
      ORDER BY (p.vip_section_id IS NOT NULL) DESC, (p.area_id IS NOT NULL) DESC, p.valid_from DESC LIMIT 1`,
    [ctx.clubId, saleFormatId, ctx.at, scope.vipSectionId, scope.areaId],
  );
  const price = r[0] ?? fail('PRICE_MISSING', 'Aucun tarif en vigueur pour ce format');
  return price;
}

async function insertLines(
  ctx: OpContext,
  order: { id: string; nightId: string; tabId: string | null; counterId: string },
  lines: Payload<'order.create'>['lines'],
  scope: { areaId: string | null; vipSectionId: string | null },
  discountAuthorization?: Payload<'order.create'>['discountAuthorization'],
): Promise<
  { lineId: string; unitPriceFg: number; unitsOut: number; productId: string; qty: number }[]
> {
  const out = [];
  let discountChecked = false;
  for (const l of lines) {
    const price = await priceFor(ctx, l.saleFormatId, scope);
    const discount = l.unitDiscountFg ?? 0;
    if (discount > 0 && !discountChecked) {
      // S35 + D34 : toute remise porte l'accord nominatif d'un responsable.
      const auth =
        discountAuthorization ?? fail('RIGHT_DENIED', "Remise sans accord d'un responsable");
      await checkAuthorization(ctx, 's35.accorder_une_remise', auth, {
        nightId: order.nightId,
      });
      discountChecked = true;
    }
    if (discount > price.price_fg) fail('VALIDATION', 'Remise supérieure au prix');
    await ctx.c.query(
      `INSERT INTO club.order_line (club_id, id, order_id, night_id, tab_id, counter_id, sale_format_id, product_id, qty,
         unit_price_fg, unit_discount_fg, price_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        ctx.clubId,
        l.lineId,
        order.id,
        order.nightId,
        order.tabId,
        order.counterId,
        l.saleFormatId,
        price.product_id,
        l.qty,
        price.price_fg,
        discount,
        price.id,
      ],
    );
    out.push({
      lineId: l.lineId,
      unitPriceFg: price.price_fg - discount,
      unitsOut: price.units_out ?? 1,
      productId: price.product_id,
      qty: l.qty,
    });
  }
  return out;
}

export async function orderCreate(
  ctx: OpContext,
  p: Payload<'order.create'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId);
  await ctx.one(
    'SELECT 1 FROM club.counter WHERE club_id = $1 AND id = $2 AND active',
    [ctx.clubId, p.counterId],
    'Comptoir',
  );
  let tabId = p.tab.tabId;
  let scope = { areaId: null as string | null, vipSectionId: null as string | null };
  if (p.tab.isNew) {
    await ctx.require('s36.presenter_une_commande_par_qr', {
      nightId: n.id,
      ownRecord: true,
      assigned: (await ctx.heldShift(n.id, p.counterId)) !== undefined,
    });
    const number = await ctx.nextNumber(`tab:${n.id}`);
    await ctx.c.query(
      `INSERT INTO club.tab (club_id, id, night_id, number, holder_member_id, table_id, customer_label, opened_at, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        ctx.clubId,
        tabId,
        n.id,
        number,
        ctx.actor,
        p.tab.tableId ?? null,
        p.tab.customerLabel ?? null,
        ctx.at,
        ctx.env.id,
      ],
    );
    if (p.tab.tableId) {
      const t = await ctx.one<{ area_id: string; vip_section_id: string | null }>(
        'SELECT area_id, vip_section_id FROM club.venue_table WHERE club_id = $1 AND id = $2 AND active',
        [ctx.clubId, p.tab.tableId],
        'Table',
      );
      scope = { areaId: t.area_id, vipSectionId: t.vip_section_id };
    }
  } else {
    const t = await ctx.one<{
      id: string;
      night_id: string;
      status: string;
      holder_member_id: string;
      area_id: string | null;
      vip_section_id: string | null;
    }>(
      `SELECT t.id, t.night_id, t.status, t.holder_member_id, vt.area_id, vt.vip_section_id FROM club.tab t
         LEFT JOIN club.venue_table vt ON vt.club_id = t.club_id AND vt.id = t.table_id
        WHERE t.club_id = $1 AND t.id = $2`,
      [ctx.clubId, p.tab.tabId],
      'Facture',
    );
    if (t.night_id !== n.id) fail('VALIDATION', 'La facture appartient à une autre soirée');
    if (t.status !== 'open') fail('LINE_STATE', 'Facture fermée');
    // D50 : le titulaire, ou un serveur qui a obtenu son accord explicite (facture partagée).
    await ctx.require('s36.presenter_une_commande_par_qr', {
      nightId: n.id,
      ownRecord: t.holder_member_id === ctx.actor || (await sharedWith(ctx, t.id)),
      assigned: (await ctx.heldShift(n.id, p.counterId)) !== undefined,
    });
    tabId = t.id;
    scope = { areaId: t.area_id, vipSectionId: t.vip_section_id };
  }
  if (!scope.areaId) {
    const c = await ctx.one<{ default_area_id: string | null }>(
      'SELECT default_area_id FROM club.counter WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.counterId],
      'Comptoir',
    );
    scope.areaId = c.default_area_id;
  }
  const number = await ctx.nextNumber(`order:${n.id}`);
  await ctx.c.query(
    `INSERT INTO club.service_order (club_id, id, night_id, number, kind, tab_id, counter_id, waiter_member_id, occurred_at,
       captured_offline, operation_id)
     VALUES ($1, $2, $3, $4, 'table', $5, $6, $7, $8, $9, $10)`,
    [
      ctx.clubId,
      p.orderId,
      n.id,
      number,
      tabId,
      p.counterId,
      ctx.actor,
      ctx.at,
      ctx.env.capturedOffline,
      ctx.env.id,
    ],
  );
  const lines = await insertLines(
    ctx,
    { id: p.orderId, nightId: n.id, tabId, counterId: p.counterId },
    p.lines,
    scope,
    p.discountAuthorization,
  );
  return {
    nightId: n.id,
    result: {
      orderNumber: number,
      lines: lines.map((l) => ({ lineId: l.lineId, unitPriceFg: l.unitPriceFg })),
    },
  };
}

/**
 * Réserve du stock pour une ligne. En ligne, un stock insuffisant est refusé ; une saisie faite hors ligne
 * est acceptée (le service a eu lieu) : le manque est tiré de « inexpliqué » et un écart est ouvert.
 */
async function reserve(
  ctx: OpContext,
  line: LineRow,
  qty: number,
  offline: boolean,
): Promise<Entry[]> {
  const loc = await counterLocation(ctx, line.counter_id);
  // D99 (mode strict) : aucune vente avant la prise en charge de l'emplacement.
  await assertTakenOver(ctx, loc, line.night_id);
  // 3.4 (S21) : à la dose, le volume est pris sur les bouteilles entamées (restes d'abord).
  if (line.units_out === null)
    return reserveDoses(ctx, line, loc, qty * (line.dose_ml ?? 0), offline);
  const free = await ctx.ledger.account('stock_free', { location: loc }, line.product_id);
  const reserved = await ctx.ledger.account('stock_reserved', { location: loc }, line.product_id);
  const unexplained = await ctx.ledger.account(
    'stock_unexplained',
    { location: loc },
    line.product_id,
  );
  await ctx.ledger.lock(free, reserved, unexplained);
  const units = qty * line.units_out;
  const b = await ctx.ledger.balance(free);
  const entries: Entry[] = [];
  const short = units - b.qty;
  if (short > 0) {
    if (!offline)
      fail('STOCK_INSUFFICIENT', 'Stock insuffisant au comptoir', {
        available: b.qty,
        requested: units,
      });
    const unit = b.qty > 0 ? Math.floor(b.valueFg / b.qty) : 0;
    entries.push(
      { account: unexplained, amount: -short, valueFg: -unit * short },
      { account: free, amount: short, valueFg: unit * short },
    );
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'offline_excess', $7)`,
      [ctx.clubId, line.night_id, loc, line.product_id, -short, -unit * short, line.id],
    );
  }
  const avail = {
    qty: b.qty + Math.max(short, 0),
    valueFg: b.valueFg + (entries[1]?.valueFg ?? 0),
  };
  const value =
    avail.qty === units ? avail.valueFg : Math.floor((avail.valueFg * units) / avail.qty);
  entries.push(
    { account: free, amount: -units, valueFg: -value },
    { account: reserved, amount: units, valueFg: value },
  );
  return entries;
}

export async function lineDecide(
  ctx: OpContext,
  p: Payload<'line.decide'>,
): Promise<HandlerResult> {
  let nightId: string | null = null;
  const out = [];
  for (const d of p.decisions) {
    const line = await lockLine(ctx, d.lineId);
    const n = await ctx.night(line.night_id, { mode: 'followup' });
    nightId = n.id;
    const held = (await ctx.heldShift(n.id, line.counter_id)) !== undefined;
    // D74 (clôture) : ligne arrivée après la fermeture de la caisse de son comptoir ; plus personne ne la tient.
    // Qui consolide la soirée la refuse avec un motif (aucun stock ne bouge) ; l'accepter reste impossible.
    if (!d.accept && !held && n.status !== 'operating') {
      await ctx.require('s41.consolider_et_verrouiller_la_soiree', { nightId: n.id });
      if (!d.reason?.trim()) fail('VALIDATION', 'Motif obligatoire pour refuser à la clôture');
    } else
      await ctx.require('s36.accepter_une_commande_recue_par_qr', {
        nightId: n.id,
        assigned: held,
      });
    if (line.status !== 'pending')
      fail('LINE_STATE', `Ligne déjà décidée (${line.status})`, { lineId: line.id });
    const remaining = openQty(line);
    if (d.accept) {
      const entries = await reserve(ctx, line, remaining, ctx.env.capturedOffline);
      await ctx.ledger.post(
        'stock_reserve',
        {
          nightId: n.id,
          occurredAt: ctx.at,
          operationId: ctx.env.id,
          source: ['order_line', line.id],
        },
        entries,
      );
      await ctx.c.query(
        `UPDATE club.order_line SET status = 'accepted', decided_by = $3, decided_at = $4, reserved_qty = $5
          WHERE club_id = $1 AND id = $2`,
        [ctx.clubId, line.id, ctx.actor, ctx.at, remaining],
      );
    } else {
      await ctx.c.query(
        `UPDATE club.order_line SET status = 'refused', decided_by = $3, decided_at = $4, refuse_reason = $5, refused_qty = $6
          WHERE club_id = $1 AND id = $2`,
        [ctx.clubId, line.id, ctx.actor, ctx.at, d.reason ?? 'Refusée par le comptoir', remaining],
      );
    }
    out.push({ lineId: line.id, status: d.accept ? 'accepted' : 'refused' });
  }
  return { nightId, result: { lines: out } };
}

/** S65 : remise physique — sortie de stock au coût figé et constatation de la vente. */
async function deliverLine(
  ctx: OpContext,
  line: LineRow,
  qty: number,
  deliveryId: string,
  receivable: string,
): Promise<number> {
  const loc = await counterLocation(ctx, line.counter_id);
  const measure = line.units_out === null ? 'ml' : 'unit';
  const reserved = await ctx.ledger.account(
    'stock_reserved',
    { location: loc },
    line.product_id,
    measure,
  );
  const out = await ctx.ledger.account(
    'stock_out',
    { night: line.night_id, counter: line.counter_id },
    line.product_id,
    measure,
  );
  const sales = await ctx.ledger.account('sales', {
    night: line.night_id,
    counter: line.counter_id,
  });
  const units = qty * perUnit(line);
  const move = await ctx.ledger.moveStock(reserved, out, units);
  // 3.4 : la dose versée est tracée sur la bouteille d'où vient sa réservation (coût au volume sorti).
  if (measure === 'ml') await recordPours(ctx, line, units);
  const amount = qty * (line.unit_price_fg - line.unit_discount_fg);
  const tx = await ctx.ledger.post(
    'delivery',
    {
      nightId: line.night_id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['line_delivery', deliveryId],
    },
    [
      ...move.entries,
      ...(amount > 0
        ? [
            { account: receivable, amount },
            { account: sales, amount: -amount },
          ]
        : []),
    ],
  );
  const delivered = line.delivered_qty + qty;
  const done = delivered + line.cancelled_qty + line.refused_qty >= line.qty;
  await ctx.c.query(
    `UPDATE club.order_line SET reserved_qty = reserved_qty - $3, delivered_qty = $4, cost_fg = cost_fg + $5,
       status = CASE WHEN $6 THEN 'delivered' ELSE status END WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, line.id, qty, delivered, move.valueFg, done],
  );
  await ctx.c.query(
    `INSERT INTO club.line_delivery (club_id, id, line_id, qty, location_id, cost_fg, delivered_by, delivered_at, ledger_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [ctx.clubId, deliveryId, line.id, qty, loc, move.valueFg, ctx.actor, ctx.at, tx, ctx.env.id],
  );
  return move.valueFg;
}

export async function lineDeliver(
  ctx: OpContext,
  p: Payload<'line.deliver'>,
): Promise<HandlerResult> {
  let nightId: string | null = null;
  const out = [];
  for (const d of p.deliveries) {
    const line = await lockLine(ctx, d.lineId);
    const n = await ctx.night(line.night_id, { mode: 'followup' });
    nightId = n.id;
    await ctx.require('s65.confirmer_la_remise_physique', {
      nightId: n.id,
      assigned: (await ctx.heldShift(n.id, line.counter_id)) !== undefined,
    });
    if (line.status !== 'accepted')
      fail('LINE_STATE', `Ligne non remettable (${line.status})`, { lineId: line.id });
    if (d.qty > line.reserved_qty)
      fail('LINE_STATE', 'Quantité supérieure au reste à remettre', { lineId: line.id });
    const receivable = await ctx.ledger.account('tab_receivable', {
      ref: line.tab_id ?? line.order_id,
    });
    const costFg = await deliverLine(ctx, line, d.qty, d.deliveryId, receivable);
    out.push({ lineId: line.id, costFg });
  }
  return { nightId, result: { deliveries: out } };
}

/**
 * D56 : « Accepter et remettre » en une opération : décision, réservation et remise physique sont atomiques
 * (une seule transaction, une seule clé d'idempotence ; un double appui rejoue le même résultat).
 * Stock insuffisant en ligne : STOCK_INSUFFICIENT avec la quantité disponible ; le comptoir choisit alors
 * d'accepter moins (le reste est refusé avec un motif) ou de refuser. Rien n'est réservé fictivement.
 */
export async function lineServe(ctx: OpContext, p: Payload<'line.serve'>): Promise<HandlerResult> {
  let nightId: string | null = null;
  const out = [];
  for (const it of p.items) {
    const line = await lockLine(ctx, it.lineId);
    const n = await ctx.night(line.night_id, { mode: 'followup' });
    nightId = n.id;
    const assigned = (await ctx.heldShift(n.id, line.counter_id)) !== undefined;
    // D80 : ligne arrivée après la fermeture de la caisse de son comptoir, mais réellement remise : qui
    // consolide la soirée constate la remise, motif à l'appui. Le stock sort du comptoir (un manque devient un
    // écart à examiner) et le reste dû suit la facture (encaissement ou impayé qualifié, D83).
    const observed = it.observedReason !== undefined;
    if (observed) {
      if (assigned || n.status === 'operating')
        fail(
          'VALIDATION',
          'Constat réservé à une ligne dont la caisse est fermée, après la fin de service',
        );
      await ctx.require('s41.consolider_et_verrouiller_la_soiree', { nightId: n.id });
      if (it.deliverQty !== it.acceptQty || it.acceptQty === 0)
        fail('VALIDATION', 'Constat : seule la quantité réellement remise est acceptée');
    } else {
      await ctx.require('s36.accepter_une_commande_recue_par_qr', { nightId: n.id, assigned });
      if (it.deliverQty > 0)
        await ctx.require('s65.confirmer_la_remise_physique', { nightId: n.id, assigned });
    }
    if (line.status !== 'pending')
      fail('LINE_STATE', `Ligne déjà décidée (${line.status})`, { lineId: line.id });
    const remaining = openQty(line);
    if (it.acceptQty > remaining)
      fail('VALIDATION', 'Quantité supérieure au reste de la ligne', { lineId: line.id });
    const rest = remaining - it.acceptQty;
    if (rest > 0 && it.restReason === undefined)
      fail('VALIDATION', 'Motif obligatoire pour la quantité non acceptée', { lineId: line.id });
    if (it.acceptQty === 0) {
      await ctx.c.query(
        `UPDATE club.order_line SET status = 'refused', decided_by = $3, decided_at = $4, refuse_reason = $5, refused_qty = $6
          WHERE club_id = $1 AND id = $2`,
        [ctx.clubId, line.id, ctx.actor, ctx.at, it.restReason, rest],
      );
      out.push({ lineId: line.id, acceptedQty: 0, deliveredQty: 0, refusedQty: rest, costFg: 0 });
      continue;
    }
    const entries = await reserve(ctx, line, it.acceptQty, ctx.env.capturedOffline || observed);
    await ctx.ledger.post(
      'stock_reserve',
      {
        nightId: n.id,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['order_line', line.id],
      },
      entries,
    );
    if (observed)
      await ctx.audit(
        'line.observed_delivery',
        'order_line',
        line.id,
        { qty: it.deliverQty },
        it.observedReason,
      );
    await ctx.c.query(
      `UPDATE club.order_line SET status = 'accepted', decided_by = $3, decided_at = $4, reserved_qty = $5,
         refused_qty = $6, refuse_reason = $7 WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, line.id, ctx.actor, ctx.at, it.acceptQty, rest, rest > 0 ? it.restReason : null],
    );
    let costFg = 0;
    if (it.deliverQty > 0 && it.deliveryId !== undefined) {
      const receivable = await ctx.ledger.account('tab_receivable', {
        ref: line.tab_id ?? line.order_id,
      });
      costFg = await deliverLine(
        ctx,
        { ...line, status: 'accepted', reserved_qty: it.acceptQty, refused_qty: rest },
        it.deliverQty,
        it.deliveryId,
        receivable,
      );
    }
    out.push({
      lineId: line.id,
      acceptedQty: it.acceptQty,
      deliveredQty: it.deliverQty,
      refusedQty: rest,
      costFg,
    });
  }
  return { nightId, result: { lines: out } };
}

/**
 * Relève (S12) : l'acteur tient aujourd'hui le comptoir dans la suite des postes de celui qui a décidé la ligne,
 * et ce dernier a terminé son poste. Il reprend alors ses décisions en cours (validation d'annulation comprise).
 */
async function relieves(ctx: OpContext, nightId: string, line: LineRow): Promise<boolean> {
  if (line.decided_by === null) return false;
  const held = await ctx.heldShift(nightId, line.counter_id);
  if (!held || held.closed_at !== null) return false;
  const r = await ctx.q<{ one: number }>(
    `WITH RECURSIVE chain AS (
       SELECT id, previous_shift_id, holder_member_id, closed_at FROM club.shift WHERE club_id = $1 AND id = $2
       UNION ALL
       SELECT s.id, s.previous_shift_id, s.holder_member_id, s.closed_at
         FROM club.shift s JOIN chain c ON s.club_id = $1 AND s.id = c.previous_shift_id)
     SELECT 1 AS one FROM chain WHERE id <> $2 AND holder_member_id = $3 AND closed_at IS NOT NULL LIMIT 1`,
    [ctx.clubId, held.id, line.decided_by],
  );
  return r.length > 0;
}

/** Comptes de stock où va le produit déjà remis, selon son devenir déclaré (D58). */
async function outcomeTarget(
  ctx: OpContext,
  line: LineRow,
  outcome: CancelOutcome,
  place: string,
  measure: 'unit' | 'ml' = 'unit',
): Promise<string | null> {
  switch (outcome) {
    case 'returned':
      return ctx.ledger.account('stock_free', { location: place }, line.product_id);
    case 'opened_kept':
      return ctx.ledger.account('open_bottle', { location: place }, line.product_id);
    case 'opened':
    case 'broken':
      // Perte et casse distinguées dans le registre (compte de perte par cause).
      return ctx.ledger.account(
        'stock_loss',
        { night: line.night_id, ref: outcome },
        line.product_id,
        measure,
      );
    case 'not_recovered':
      return ctx.ledger.account('stock_unexplained', { location: place }, line.product_id, measure);
    case 'consumed':
    case 'offered':
      // Le produit a bien été bu : il reste sorti (jamais de seconde sortie, jamais de retour fictif).
      return null;
  }
}

/** S19 : annulation. Avant décision : le serveur (sa ligne) ; ensuite : le gérant d'origine ou son relève. */
export async function lineCancel(
  ctx: OpContext,
  p: Payload<'line.cancel'>,
): Promise<HandlerResult> {
  const line = await lockLine(ctx, p.lineId);
  const n = await ctx.night(line.night_id, { mode: 'followup' });
  if (line.status === 'cancelled' || line.status === 'refused')
    fail('LINE_STATE', `Ligne ${line.status}`);
  if (p.qty > openQty(line)) fail('VALIDATION', 'Quantité supérieure au reste de la ligne');
  const after = await ctx.one<{ q: number }>(
    'SELECT coalesce(sum(qty), 0)::int AS q FROM club.line_cancellation WHERE club_id = $1 AND line_id = $2 AND after_delivery',
    [ctx.clubId, line.id],
    'Annulations',
  );
  const undelivered = openQty(line) - (line.delivered_qty - after.q);
  const fromUndelivered = Math.min(p.qty, undelivered);
  const fromDelivered = p.qty - fromUndelivered;
  let approvedBy: string | null = null;
  if (p.requestId) {
    // S19 : la validation d'une demande porte exactement sur la ligne et la quantité demandées.
    const r = await ctx.one<{ line_id: string; qty: number; status: string }>(
      'SELECT line_id, qty, status FROM club.cancel_request WHERE club_id = $1 AND id = $2 FOR UPDATE',
      [ctx.clubId, p.requestId],
      "Demande d'annulation",
    );
    if (r.status !== 'pending') fail('ALREADY_DONE', 'Demande déjà traitée');
    if (r.line_id !== line.id || r.qty !== p.qty)
      fail('VALIDATION', 'La validation doit porter sur la ligne et la quantité demandées');
    if (line.status === 'pending') fail('LINE_STATE', 'Ligne non décidée : annulation directe');
  }
  let controller = false;
  if (line.status === 'pending') {
    await ctx.require('s19.demander_une_annulation', {
      nightId: n.id,
      ownRecord: line.waiter_member_id === ctx.actor,
      assigned: (await ctx.heldShift(n.id, line.counter_id)) !== undefined,
    });
  } else {
    // Gérant d'origine, remplaçant officiel (mission) ou relève du comptoir après la fin de son poste.
    controller = line.decided_by === ctx.actor || (await relieves(ctx, n.id, line));
    const replacing =
      line.decided_by !== null && (await ctx.missionCovers('replacement', { nightId: n.id }));
    await ctx.require('s19.valider_une_annulation', {
      nightId: n.id,
      origin: controller || replacing,
    });
    approvedBy = ctx.actor;
  }

  // Devenir du produit déjà remis : obligatoire et cohérent.
  if (fromDelivered === 0 && (p.outcome !== undefined || p.remainingMl !== undefined))
    fail('VALIDATION', 'Rien de remis : aucun devenir à déclarer');
  if (fromDelivered > 0 && p.outcome === undefined)
    fail('VALIDATION', 'Préciser le devenir du produit déjà remis', { field: 'outcome' });
  const outcome = fromDelivered > 0 ? (p.outcome ?? null) : null;
  if (line.units_out === null && (outcome === 'returned' || outcome === 'opened_kept'))
    fail('VALIDATION', 'Dose servie : ni retour en stock ni bouteille conservée', {
      field: 'outcome',
    });
  if ((outcome === 'returned' || outcome === 'opened_kept') && !controller)
    fail(
      'RIGHT_DENIED',
      "Seul le gérant qui a accepté la ligne (ou sa relève au comptoir) contrôle l'article récupéré",
    );
  if ((outcome === 'opened_kept') !== (p.remainingMl !== undefined))
    fail(
      'VALIDATION',
      'Bouteille entamée : indiquer le volume restant (et seulement dans ce cas)',
      {
        field: 'remainingMl',
      },
    );
  if (outcome === 'opened_kept') {
    if (fromDelivered !== 1)
      fail('VALIDATION', 'Bouteille entamée : une bouteille par annulation', { field: 'qty' });
    const v = await ctx.one<{ volume_ml: number | null; units_out: number | null }>(
      `SELECT p.volume_ml, f.units_out FROM club.product p
         JOIN club.sale_format f ON f.club_id = p.club_id AND f.id = $3
        WHERE p.club_id = $1 AND p.id = $2`,
      [ctx.clubId, line.product_id, line.sale_format_id],
      'Produit',
    );
    if (v.volume_ml === null || (v.units_out ?? 1) !== 1)
      fail('VALIDATION', 'Seule une bouteille entière vendue à l’unité peut rester entamée');
    const full = v.volume_ml ?? 0;
    if ((p.remainingMl ?? 0) >= full)
      fail('VALIDATION', `Volume restant inférieur à ${String(full)} ml`, {
        field: 'remainingMl',
      });
  }
  let authorizedBy: string | null = null;
  if (outcome === 'offered') {
    if (!p.offerAuthorization)
      fail('VALIDATION', 'Consommation offerte : autorisation nominative requise', {
        field: 'offerAuthorization',
      });
    const unitNet = line.unit_price_fg - line.unit_discount_fg;
    const a = await checkAuthorization(
      ctx,
      's22.autoriser_une_consommation_offerte',
      p.offerAuthorization ?? { mode: 'own', by: ctx.actor },
      { nightId: n.id, amountFg: fromDelivered * unitNet },
    );
    authorizedBy = a.by;
  }

  const entries: Entry[] = [];
  const loc = line.status === 'pending' ? null : await counterLocation(ctx, line.counter_id);
  const releasable = Math.min(fromUndelivered, line.reserved_qty);
  if (loc && releasable > 0 && line.units_out === null)
    // 3.4 : le volume réservé retourne dans ses bouteilles.
    entries.push(...(await releaseDoses(ctx, line, loc, releasable * perUnit(line))));
  else if (loc && releasable > 0) {
    const reserved = await ctx.ledger.account('stock_reserved', { location: loc }, line.product_id);
    const free = await ctx.ledger.account('stock_free', { location: loc }, line.product_id);
    entries.push(
      ...(await ctx.ledger.moveStock(reserved, free, releasable * (line.units_out ?? 1))).entries,
    );
  }
  let keptBottle: ((tx: string) => Promise<void>) | null = null;
  const receivable = await ctx.ledger.account('tab_receivable', {
    ref: line.tab_id ?? line.order_id,
  });
  const unitNet = line.unit_price_fg - line.unit_discount_fg;
  let varianceUnits = 0;
  let varianceValue = 0;
  if (outcome !== null) {
    // Vente annulée (ou offerte) : le produit sorti du stock à la remise n'en ressort jamais une seconde fois.
    const amount = fromDelivered * unitNet;
    const counterpart =
      outcome === 'offered'
        ? await ctx.ledger.account('offered', { night: line.night_id, counter: line.counter_id })
        : await ctx.ledger.account('sales', { night: line.night_id, counter: line.counter_id });
    if (amount > 0)
      entries.push({ account: receivable, amount: -amount }, { account: counterpart, amount });
    const units = fromDelivered * perUnit(line);
    const measure = line.units_out === null ? 'ml' : 'unit';
    const place = loc ?? (await counterLocation(ctx, line.counter_id));
    const out = await ctx.ledger.account(
      'stock_out',
      { night: line.night_id, counter: line.counter_id },
      line.product_id,
      measure,
    );
    if (outcome === 'opened_kept') {
      // 3.4 : la bouteille entamée revient comme une bouteille suivie, avec son volume restant (D88).
      const kept = await keptBottleEntries(ctx, {
        bottleId: (await ctx.one<{ id: string }>('SELECT uuidv7() AS id', [], 'Identifiant')).id,
        productId: line.product_id,
        locationId: place,
        outAccount: out,
        remainingMl: p.remainingMl ?? 0,
        nightId: line.night_id,
        lineId: line.id,
      });
      entries.push(...kept.entries);
      keptBottle = kept.record;
    } else {
      const target = await outcomeTarget(ctx, line, outcome, place, measure);
      if (target !== null)
        entries.push(...(await ctx.ledger.moveStock(out, target, units)).entries);
    }
    if (outcome === 'consumed' || outcome === 'not_recovered') {
      // Écart à examiner, jamais imputé à une personne : valeur au coût figé de la sortie.
      varianceUnits = units;
      varianceValue =
        line.delivered_qty > 0
          ? Math.round((line.cost_fg * fromDelivered) / line.delivered_qty)
          : 0;
    }
  }

  // Argent : ce qui dépasse le nouveau dû est rendu, d'abord sur la part à crédit, puis aux paiements encaissés.
  const pendingPay = await ctx.q<{ id: string }>(
    `SELECT p.id FROM club.payment p JOIN club.operation o ON o.club_id = p.club_id AND o.id = p.operation_id
      WHERE p.club_id = $1 AND p.status = 'declared' AND o.payload->'allocations' @> $2::jsonb LIMIT 1`,
    [ctx.clubId, JSON.stringify([{ lineId: line.id }])],
  );
  if (pendingPay.length > 0)
    fail('VALIDATION', 'Paiement en attente de vérification sur cette ligne : le traiter avant');
  const newNet = (openQty(line) - p.qty) * unitNet;
  const paidNet = line.paid_fg - line.refunded_fg;
  const creditNet = line.credited_fg - line.credit_released_fg;
  const over = Math.max(0, paidNet + creditNet - newNet);
  const creditRelease = Math.min(over, creditNet);
  const refundFg = over - creditRelease;
  const credits: { creditId: string; amount: number }[] = [];
  if (creditRelease > 0) {
    if (!p.creditAuthorization)
      fail('VALIDATION', 'Ligne à crédit : annulation de la créance à autoriser', {
        field: 'creditAuthorization',
        creditFg: creditRelease,
      });
    const a = await checkAuthorization(
      ctx,
      's25.accorder_un_credit',
      p.creditAuthorization ?? { mode: 'own', by: ctx.actor },
      {
        nightId: n.id,
        amountFg: creditRelease,
      },
    );
    authorizedBy ??= a.by;
    const rows = await ctx.q<{ credit_id: string; open: number }>(
      `SELECT ca.credit_id, (sum(ca.amount_fg) - coalesce((SELECT sum(x.amount_fg) FROM club.credit_cancellation x
                WHERE x.club_id = ca.club_id AND x.credit_id = ca.credit_id AND x.line_id = ca.line_id), 0))::bigint AS open
         FROM club.credit_allocation ca JOIN club.customer_credit c ON c.club_id = ca.club_id AND c.id = ca.credit_id
        WHERE ca.club_id = $1 AND ca.line_id = $2 GROUP BY ca.club_id, ca.credit_id, ca.line_id, c.granted_at
        ORDER BY c.granted_at DESC, ca.credit_id`,
      [ctx.clubId, line.id],
    );
    let left = creditRelease;
    for (const r of rows) {
      const take = Math.min(left, r.open);
      if (take <= 0) continue;
      const credit = await ctx.ledger.account('customer_credit', { ref: r.credit_id });
      entries.push({ account: credit, amount: -take }, { account: receivable, amount: take });
      credits.push({ creditId: r.credit_id, amount: take });
      left -= take;
    }
    if (left > 0) fail('VALIDATION', 'Crédit imputé introuvable sur cette ligne');
  }
  const refunds: {
    paymentId: string;
    amount: number;
    method: string;
    shiftId: string | null;
    moneyAccountId: string | null;
    dueId?: string;
  }[] = [];
  if (refundFg > 0 || (p.refunds?.length ?? 0) > 0) {
    const asked = p.refunds ?? [];
    const sum = asked.reduce((a, r) => a + r.amountFg, 0);
    if (sum !== refundFg)
      fail('VALIDATION', 'Remboursement à répartir sur les paiements encaissés', {
        field: 'refunds',
        refundFg,
        sum,
      });
    for (const r of [...asked].sort((x, y) => x.paymentId.localeCompare(y.paymentId))) {
      const pay = await ctx.one<{
        method: string;
        status: string;
        money_account_id: string | null;
        night_id: string;
      }>(
        'SELECT method, status, money_account_id, night_id FROM club.payment WHERE club_id = $1 AND id = $2',
        [ctx.clubId, r.paymentId],
        'Paiement',
      );
      if (pay.status !== 'confirmed') fail('VALIDATION', 'Seul un paiement encaissé se rembourse');
      const cap = await ctx.one<{ left: number }>(
        `SELECT (coalesce((SELECT sum(amount_fg) FROM club.payment_allocation WHERE club_id = $1 AND payment_id = $2 AND line_id = $3), 0)
               - coalesce((SELECT sum(amount_fg) FROM club.refund WHERE club_id = $1 AND payment_id = $2 AND line_id = $3), 0))::bigint AS left`,
        [ctx.clubId, r.paymentId, line.id],
        'Encaissé',
      );
      if (r.amountFg > cap.left)
        fail('VALIDATION', 'Remboursement supérieur à l’encaissé par ce paiement sur cette ligne', {
          field: 'refunds',
          maxFg: cap.left,
        });
      let account: string;
      let shiftId: string | null = null;
      if (pay.method === 'cash' && r.refundDueId !== undefined) {
        // Complément D86–D97 (Pro) : la caisse qui a réellement encaissé verse elle-même, sans attendre sa
        // fermeture. L'annulation autorisée inscrit la somme due au client ; son titulaire la verse (refund.pay).
        const origin = await ctx.one<{
          shift_id: string | null;
          closed: boolean;
          counter_id: string | null;
        }>(
          `SELECT p.shift_id, (s.closed_at IS NOT NULL) AS closed, s.counter_id FROM club.payment p
             LEFT JOIN club.shift s ON s.club_id = p.club_id AND s.id = p.shift_id
            WHERE p.club_id = $1 AND p.id = $2`,
          [ctx.clubId, r.paymentId],
          'Paiement',
        );
        if (origin.shift_id === null || origin.counter_id === line.counter_id)
          fail(
            'VALIDATION',
            'Remboursement à la caisse qui a encaissé : seulement pour un autre comptoir',
            {
              field: 'refunds',
            },
          );
        if (origin.closed)
          fail(
            'SHIFT_REQUIRED',
            'Caisse qui a encaissé déjà fermée : elle remet d’abord la somme (remise d’argent)',
            {
              field: 'refunds',
            },
          );
        shiftId = origin.shift_id;
        account = await ctx.ledger.account('change_due', { ref: r.refundDueId });
      } else if (pay.method === 'cash') {
        // Espèces : sortie de la caisse de celui qui valide, sur ce comptoir.
        const shift = await ctx.heldShift(n.id, line.counter_id);
        if (shift?.closed_at !== null)
          fail('SHIFT_REQUIRED', 'Remboursement en espèces : ouvrir sa caisse sur ce comptoir', {
            field: 'refunds',
          });
        shiftId = shift?.id ?? '';
        account = await ctx.ledger.account('drawer', { shift: shiftId });
        // S63 (Pro) : espèces encaissées par la caisse d'un autre comptoir. La caisse qui rembourse ne descend
        // jamais sous zéro : la caisse qui a encaissé lui remet d'abord la somme, en deux temps (D6, D74).
        const held = (await ctx.ledger.balance(account)).qty;
        if (held < r.amountFg) {
          const origin = (
            await ctx.q<{ name: string }>(
              `SELECT ct.name FROM club.payment p JOIN club.shift s ON s.club_id = p.club_id AND s.id = p.shift_id
                 JOIN club.counter ct ON ct.club_id = s.club_id AND ct.id = s.counter_id
                WHERE p.club_id = $1 AND p.id = $2 AND s.id <> $3`,
              [ctx.clubId, r.paymentId, shiftId],
            )
          )[0]?.name;
          fail(
            'FUNDS_INSUFFICIENT',
            origin
              ? `Espèces encaissées à la caisse de ${origin} : elle vous remet d’abord la somme (remise d’argent), puis remboursez`
              : 'Espèces insuffisantes dans votre caisse pour ce remboursement',
            { field: 'refunds', heldFg: held, ...(origin ? { collectedAt: origin } : {}) },
          );
        }
      } else {
        // Même canal que l'encaissement (Mobile Money, carte, banque) : jamais en espèces par défaut.
        account = await ctx.ledger.account(pay.method === 'bank' ? 'bank' : 'mobile', {
          money: pay.money_account_id ?? undefined,
          night: pay.money_account_id ? undefined : pay.night_id,
        });
      }
      entries.push({ account, amount: -r.amountFg }, { account: receivable, amount: r.amountFg });
      refunds.push({
        paymentId: r.paymentId,
        amount: r.amountFg,
        method: pay.method,
        shiftId,
        moneyAccountId: pay.money_account_id,
        ...(r.refundDueId !== undefined && pay.method === 'cash' ? { dueId: r.refundDueId } : {}),
      });
    }
  }

  const tx =
    entries.length > 0
      ? await ctx.ledger.post(
          'cancellation',
          {
            nightId: n.id,
            occurredAt: ctx.at,
            operationId: ctx.env.id,
            source: ['line_cancellation', p.cancellationId],
          },
          entries,
        )
      : null;
  if (keptBottle && tx) await keptBottle(tx);
  await ctx.c.query(
    `INSERT INTO club.line_cancellation (club_id, id, line_id, qty, after_delivery, reason, by_member_id, approved_by, at,
       ledger_tx_id, operation_id, outcome, refund_fg, refund_shift_id, remaining_ml, credit_released_fg, authorized_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      ctx.clubId,
      p.cancellationId,
      line.id,
      p.qty,
      fromDelivered > 0,
      p.reason,
      ctx.actor,
      approvedBy,
      ctx.at,
      tx,
      ctx.env.id,
      outcome,
      refundFg,
      refunds.find((r) => r.shiftId !== null && r.dueId === undefined)?.shiftId ?? null,
      outcome === 'opened_kept' ? (p.remainingMl ?? null) : null,
      creditRelease,
      authorizedBy,
    ],
  );
  // Remboursés et crédits libérés AVANT la baisse du net : la ligne n'est jamais « trop payée », même un instant.
  for (const r of refunds) {
    const refund = await ctx.one<{ id: string }>(
      `INSERT INTO club.refund (club_id, night_id, cancellation_id, line_id, payment_id, method, amount_fg, shift_id,
         money_account_id, by_member_id, at, ledger_tx_id, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        ctx.clubId,
        n.id,
        p.cancellationId,
        line.id,
        r.paymentId,
        r.method,
        r.amount,
        r.shiftId,
        r.moneyAccountId,
        ctx.actor,
        ctx.at,
        tx,
        ctx.env.id,
      ],
      'Remboursement',
    );
    if (r.dueId !== undefined)
      await ctx.c.query(
        `INSERT INTO club.refund_due (club_id, id, night_id, refund_id, cancellation_id, payment_id, shift_id, amount_fg,
           ordered_by, at, ledger_tx_id, operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          ctx.clubId,
          r.dueId,
          n.id,
          refund.id,
          p.cancellationId,
          r.paymentId,
          r.shiftId,
          r.amount,
          ctx.actor,
          ctx.at,
          tx,
          ctx.env.id,
        ],
      );
  }
  for (const c of credits)
    await ctx.c.query(
      `INSERT INTO club.credit_cancellation (club_id, credit_id, line_id, cancellation_id, amount_fg, authorized_by, at,
         ledger_tx_id, operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        ctx.clubId,
        c.creditId,
        line.id,
        p.cancellationId,
        c.amount,
        authorizedBy,
        ctx.at,
        tx,
        ctx.env.id,
      ],
    );
  if (varianceUnits > 0)
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id, unit)
       VALUES ($1, $2, $3, $4, $5, $6, 'cancel_outcome', $7, $8)`,
      [
        ctx.clubId,
        line.night_id,
        loc ?? (await counterLocation(ctx, line.counter_id)),
        line.product_id,
        -varianceUnits,
        -varianceValue,
        p.cancellationId,
        line.units_out === null ? 'ml' : 'unit',
      ],
    );
  const cancelled = line.cancelled_qty + p.qty;
  const status =
    cancelled + line.refused_qty === line.qty
      ? 'cancelled'
      : line.status === 'accepted' && line.reserved_qty - releasable === 0 && line.delivered_qty > 0
        ? 'delivered'
        : line.status;
  await ctx.c.query(
    `UPDATE club.order_line SET cancelled_qty = $3, reserved_qty = reserved_qty - $4, status = $5
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, line.id, cancelled, releasable, status],
  );
  if (p.requestId)
    await ctx.c.query(
      `UPDATE club.cancel_request SET status = 'approved', decided_by = $3, decided_at = $4, cancellation_id = $5
        WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, p.requestId, ctx.actor, ctx.at, p.cancellationId],
    );
  return {
    nightId: n.id,
    result: { cancelledQty: cancelled, status, refundFg, creditReleasedFg: creditRelease },
  };
}

/**
 * Complément D86–D97 : le titulaire de la caisse qui a encaissé verse la somme due au client. L'annulation et le
 * devenir de l'article ont été décidés par le gérant d'origine ; seul le geste d'argent reste ici.
 */
export async function refundPay(ctx: OpContext, p: Payload<'refund.pay'>): Promise<HandlerResult> {
  const due = await ctx.one<{ id: string; night_id: string; shift_id: string; amount_fg: number }>(
    'SELECT id, night_id, shift_id, amount_fg FROM club.refund_due WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.refundDueId],
    'Remboursement dû',
  );
  const paid = await ctx.q<{ id: string }>(
    'SELECT id FROM club.refund_payout WHERE club_id = $1 AND refund_due_id = $2',
    [ctx.clubId, due.id],
  );
  if (paid.length > 0) fail('ALREADY_DONE', 'Remboursement déjà versé');
  const n = await ctx.night(due.night_id, { mode: 'followup' });
  const shift = await ctx.one<{ holder_member_id: string; closed_at: Date | null }>(
    'SELECT holder_member_id, closed_at FROM club.shift WHERE club_id = $1 AND id = $2',
    [ctx.clubId, due.shift_id],
    'Poste',
  );
  if (shift.holder_member_id !== ctx.actor)
    fail('RIGHT_DENIED', 'Seul le titulaire de la caisse qui a encaissé verse ce remboursement');
  if (shift.closed_at !== null) fail('SHIFT_REQUIRED', 'Caisse fermée');
  const drawer = await ctx.ledger.account('drawer', { shift: due.shift_id });
  const owed = await ctx.ledger.account('change_due', { ref: due.id });
  const tx = await ctx.ledger.post(
    'refund_payout',
    {
      nightId: n.id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['refund_payout', p.payoutId],
    },
    [
      { account: drawer, amount: -due.amount_fg },
      { account: owed, amount: due.amount_fg },
    ],
  );
  await ctx.c.query(
    `INSERT INTO club.refund_payout (club_id, id, refund_due_id, shift_id, paid_by, at, ledger_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ctx.clubId, p.payoutId, due.id, due.shift_id, ctx.actor, ctx.at, tx, ctx.env.id],
  );
  return { nightId: n.id, result: { amountFg: due.amount_fg, shiftId: due.shift_id } };
}

/**
 * S19 : demande d'annulation d'une ligne déjà acceptée (ou servie). Le serveur titulaire la demande avec un
 * motif ; rien ne bouge (ni stock ni argent) avant la validation du gérant d'origine.
 */
export async function lineCancelRequest(
  ctx: OpContext,
  p: Payload<'line.cancel_request'>,
): Promise<HandlerResult> {
  const line = await lockLine(ctx, p.lineId);
  const n = await ctx.night(line.night_id, { mode: 'followup' });
  await ctx.require('s19.demander_une_annulation', {
    nightId: n.id,
    ownRecord: line.waiter_member_id === ctx.actor,
    assigned: (await ctx.heldShift(n.id, line.counter_id)) !== undefined,
  });
  if (line.status === 'pending')
    fail('LINE_STATE', 'Ligne pas encore acceptée : annulez-la directement');
  if (line.status === 'cancelled' || line.status === 'refused')
    fail('LINE_STATE', `Ligne ${line.status}`);
  if (p.qty > openQty(line)) fail('VALIDATION', 'Quantité supérieure au reste de la ligne');
  const open = await ctx.q(
    "SELECT 1 FROM club.cancel_request WHERE club_id = $1 AND line_id = $2 AND status = 'pending'",
    [ctx.clubId, line.id],
  );
  if (open.length > 0) fail('ALREADY_DONE', "Une demande d'annulation attend déjà la validation");
  await ctx.c.query(
    `INSERT INTO club.cancel_request (club_id, id, night_id, line_id, qty, reason, requested_by, requested_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [ctx.clubId, p.requestId, n.id, line.id, p.qty, p.reason, ctx.actor, ctx.at, ctx.env.id],
  );
  return { nightId: n.id, result: { requestId: p.requestId, decidedBy: line.decided_by } };
}

/** S19 : le gérant d'origine refuse la demande ; le motif est renvoyé au serveur. */
export async function lineCancelDecline(
  ctx: OpContext,
  p: Payload<'line.cancel_decline'>,
): Promise<HandlerResult> {
  const r = await ctx.one<{ line_id: string; status: string }>(
    'SELECT line_id, status FROM club.cancel_request WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.requestId],
    "Demande d'annulation",
  );
  if (r.status !== 'pending') fail('ALREADY_DONE', 'Demande déjà traitée');
  const line = await lockLine(ctx, r.line_id);
  const n = await ctx.night(line.night_id, { mode: 'followup' });
  const replacing =
    line.decided_by !== null && (await ctx.missionCovers('replacement', { nightId: n.id }));
  await ctx.require('s19.valider_une_annulation', {
    nightId: n.id,
    origin: line.decided_by === ctx.actor || replacing,
  });
  await ctx.c.query(
    `UPDATE club.cancel_request SET status = 'declined', decided_by = $3, decided_at = $4, decline_reason = $5
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.requestId, ctx.actor, ctx.at, p.reason],
  );
  return { nightId: n.id, result: { status: 'declined' } };
}

/** S14 : vente directe au comptoir — acceptée, servie et encaissée dans la même opération. */
export async function saleDirect(
  ctx: OpContext,
  p: Payload<'sale.direct'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId);
  const shift = await ctx.heldShift(n.id, p.counterId);
  await ctx.require('s14.vendre_directement_au_comptoir', {
    nightId: n.id,
    assigned: shift !== undefined,
  });
  if (!shift || shift.closed_at)
    return fail('SHIFT_REQUIRED', 'Poste ouvert requis sur ce comptoir');
  const c = await ctx.one<{ default_area_id: string | null }>(
    'SELECT default_area_id FROM club.counter WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.counterId],
    'Comptoir',
  );
  const number = await ctx.nextNumber(`order:${n.id}`);
  await ctx.c.query(
    `INSERT INTO club.service_order (club_id, id, night_id, number, kind, counter_id, waiter_member_id, occurred_at, captured_offline, operation_id)
     VALUES ($1, $2, $3, $4, 'direct', $5, $6, $7, $8, $9)`,
    [
      ctx.clubId,
      p.orderId,
      n.id,
      number,
      p.counterId,
      ctx.actor,
      ctx.at,
      ctx.env.capturedOffline,
      ctx.env.id,
    ],
  );
  const lines = await insertLines(
    ctx,
    { id: p.orderId, nightId: n.id, tabId: null, counterId: p.counterId },
    p.lines,
    {
      areaId: c.default_area_id,
      vipSectionId: null,
    },
    p.discountAuthorization,
  );
  const receivable = await ctx.ledger.account('tab_receivable', { ref: p.orderId });
  let total = 0;
  for (const l of lines) {
    const row = await lockLine(ctx, l.lineId);
    const entries = await reserve(ctx, row, l.qty, ctx.env.capturedOffline);
    await ctx.ledger.post(
      'stock_reserve',
      {
        nightId: n.id,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['order_line', l.lineId],
      },
      entries,
    );
    await ctx.c.query(
      `UPDATE club.order_line SET status = 'accepted', decided_by = $3, decided_at = $4, reserved_qty = qty WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, l.lineId, ctx.actor, ctx.at],
    );
    const locked = await lockLine(ctx, l.lineId);
    // Identifiant de remise dérivé de façon déterministe de l'opération (rejouable à l'identique).
    const deliveryId = await ctx.one<{ id: string }>('SELECT uuidv7() AS id', [], 'Identifiant');
    await deliverLine(ctx, locked, l.qty, deliveryId.id, receivable);
    total += l.qty * l.unitPriceFg;
  }
  const { recordPaymentLedger } = await import('./money.ts');
  await recordPaymentLedger(ctx, {
    paymentId: p.paymentId,
    nightId: n.id,
    tabId: null,
    orderId: p.orderId,
    method: p.method,
    amountFg: total,
    allocations: lines
      .map((l) => ({ lineId: l.lineId, amountFg: l.qty * l.unitPriceFg }))
      .filter((a) => a.amountFg > 0),
    shiftId: shift.id,
    receivable,
  });
  return { nightId: n.id, result: { orderNumber: number, totalFg: total } };
}

export async function tabTransfer(
  ctx: OpContext,
  p: Payload<'tab.transfer'>,
): Promise<HandlerResult> {
  const t = await ctx.one<{
    id: string;
    night_id: string;
    holder_member_id: string;
    table_id: string | null;
    status: string;
  }>(
    'SELECT id, night_id, holder_member_id, table_id, status FROM club.tab WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.tabId],
    'Facture',
  );
  const n = await ctx.night(t.night_id, { mode: 'followup' });
  if (t.status !== 'open') fail('LINE_STATE', 'Facture fermée');
  await ctx.require('s13.transferer_une_facture_ouverte', {
    nightId: n.id,
    ownRecord: t.holder_member_id === ctx.actor,
    assigned: (await ctx.heldShift(n.id)) !== undefined,
  });
  const to = p.toMemberId ?? t.holder_member_id;
  const table = p.toTableId ?? t.table_id;
  if (to === t.holder_member_id && table === t.table_id)
    fail('VALIDATION', 'Ni nouveau titulaire, ni nouvelle table');
  if (p.toMemberId && p.toMemberId !== t.holder_member_id) {
    // S13 : le repreneur est un membre actif du service (serveur ou gérant), jamais un compte parti.
    const r = await ctx.q<{ role: string }>(
      `SELECT role FROM club.member_role_period
        WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz`,
      [ctx.clubId, p.toMemberId, ctx.at],
    );
    if (!r.some((x) => ['waiter', 'manager', 'head_manager'].includes(x.role)))
      fail('VALIDATION', 'Repreneur inconnu ou inactif');
  }
  if (p.toTableId && p.toTableId !== t.table_id) {
    const tb = await ctx.q<{ active: boolean }>(
      'SELECT active FROM club.venue_table WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.toTableId],
    );
    if (!tb[0]?.active) fail('VALIDATION', 'Table inconnue ou désactivée');
  }
  await ctx.c.query(
    'UPDATE club.tab SET holder_member_id = $3, table_id = $4 WHERE club_id = $1 AND id = $2',
    [ctx.clubId, t.id, to, table],
  );
  await ctx.c.query(
    `INSERT INTO club.tab_transfer (club_id, id, tab_id, from_member_id, to_member_id, from_table_id, to_table_id, reason, by_member_id, at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      p.tabTransferId,
      t.id,
      t.holder_member_id,
      to,
      t.table_id,
      table,
      p.reason,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  return { nightId: n.id, result: { holderMemberId: to } };
}
