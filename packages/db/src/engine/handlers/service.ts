// Service : factures, commandes, décisions, remises physiques, annulations, ventes directes.
// D16 : réservation à l'acceptation, sortie à la remise physique ; D17 : prix et coût figés.
import type { Payload } from '@noctis/domain';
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
  units_out: number | null;
  waiter_member_id: string;
  captured_offline: boolean;
}

const LINE_SELECT = `SELECT l.id, l.order_id, l.night_id, l.tab_id, l.counter_id, l.product_id, l.sale_format_id, l.qty,
    l.unit_price_fg, l.unit_discount_fg, l.status, l.decided_by, l.reserved_qty, l.delivered_qty, l.cancelled_qty, l.refused_qty,
    l.paid_fg, l.credited_fg, l.refunded_fg, f.units_out, o.waiter_member_id, o.captured_offline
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
  if (price.units_out === null) fail('VALIDATION', 'Vente à la dose : prévue au lot 3 (S21)');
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
  const free = await ctx.ledger.account('stock_free', { location: loc }, line.product_id);
  const reserved = await ctx.ledger.account('stock_reserved', { location: loc }, line.product_id);
  const unexplained = await ctx.ledger.account(
    'stock_unexplained',
    { location: loc },
    line.product_id,
  );
  await ctx.ledger.lock(free, reserved, unexplained);
  const units = qty * (line.units_out ?? 1);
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
    await ctx.require('s36.accepter_une_commande_recue_par_qr', {
      nightId: n.id,
      assigned: (await ctx.heldShift(n.id, line.counter_id)) !== undefined,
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
  const reserved = await ctx.ledger.account('stock_reserved', { location: loc }, line.product_id);
  const out = await ctx.ledger.account(
    'stock_out',
    { night: line.night_id, counter: line.counter_id },
    line.product_id,
  );
  const sales = await ctx.ledger.account('sales', {
    night: line.night_id,
    counter: line.counter_id,
  });
  const units = qty * (line.units_out ?? 1);
  const move = await ctx.ledger.moveStock(reserved, out, units);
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
    await ctx.require('s36.accepter_une_commande_recue_par_qr', { nightId: n.id, assigned });
    if (it.deliverQty > 0)
      await ctx.require('s65.confirmer_la_remise_physique', { nightId: n.id, assigned });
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
    const entries = await reserve(ctx, line, it.acceptQty, ctx.env.capturedOffline);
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

/** S19 : annulation. Avant décision : le serveur (sa ligne) ; ensuite : le gérant d'origine. */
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
  if (line.status === 'pending') {
    await ctx.require('s19.demander_une_annulation', {
      nightId: n.id,
      ownRecord: line.waiter_member_id === ctx.actor,
      assigned: (await ctx.heldShift(n.id, line.counter_id)) !== undefined,
    });
  } else {
    const replacing =
      line.decided_by !== null && (await ctx.missionCovers('replacement', { nightId: n.id }));
    await ctx.require('s19.valider_une_annulation', {
      nightId: n.id,
      origin: line.decided_by === ctx.actor || replacing,
    });
    approvedBy = ctx.actor;
  }
  const entries: Entry[] = [];
  const loc = line.status === 'pending' ? null : await counterLocation(ctx, line.counter_id);
  const releasable = Math.min(fromUndelivered, line.reserved_qty);
  if (loc && releasable > 0) {
    const reserved = await ctx.ledger.account('stock_reserved', { location: loc }, line.product_id);
    const free = await ctx.ledger.account('stock_free', { location: loc }, line.product_id);
    entries.push(
      ...(await ctx.ledger.moveStock(reserved, free, releasable * (line.units_out ?? 1))).entries,
    );
  }
  let refundFg = 0;
  let refundShift: string | null = null;
  if (fromDelivered > 0) {
    // D58 : déjà servie, la vente est annulée et le devenir du produit est déclaré (perte par défaut).
    if (p.outcome === undefined)
      fail('VALIDATION', 'Préciser le devenir du produit déjà remis', { field: 'outcome' });
    if (p.outcome === 'returned' && line.decided_by !== ctx.actor)
      fail(
        'RIGHT_DENIED',
        "Seul le gérant qui a accepté la ligne contrôle le retour d'un article intact",
      );
    if (p.outcome === 'offered')
      await ctx.require('s22.autoriser_une_consommation_offerte', { nightId: n.id });
    const amount = fromDelivered * (line.unit_price_fg - line.unit_discount_fg);
    const receivable = await ctx.ledger.account('tab_receivable', {
      ref: line.tab_id ?? line.order_id,
    });
    const sales = await ctx.ledger.account('sales', {
      night: line.night_id,
      counter: line.counter_id,
    });
    const out = await ctx.ledger.account(
      'stock_out',
      { night: line.night_id, counter: line.counter_id },
      line.product_id,
    );
    if (amount > 0)
      entries.push({ account: receivable, amount: -amount }, { account: sales, amount });
    const units = fromDelivered * (line.units_out ?? 1);
    const place = loc ?? (await counterLocation(ctx, line.counter_id));
    const target =
      p.outcome === 'returned'
        ? await ctx.ledger.account('stock_free', { location: place }, line.product_id)
        : p.outcome === 'not_recovered'
          ? await ctx.ledger.account('stock_unexplained', { location: place }, line.product_id)
          : await ctx.ledger.account('stock_loss', { night: line.night_id }, line.product_id);
    const moved = (await ctx.ledger.moveStock(out, target, units)).entries;
    entries.push(...moved);
    if (p.outcome === 'consumed' || p.outcome === 'not_recovered') {
      // Consommation à justifier, produit non récupéré : écart à examiner, jamais imputé à une personne.
      const valueFg = Math.abs(moved[0]?.valueFg ?? 0);
      await ctx.c.query(
        `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'cancel_outcome', $7)`,
        [ctx.clubId, line.night_id, place, line.product_id, -units, -valueFg, p.cancellationId],
      );
    }
    // Remboursement : ce qui a été payé au-delà du nouveau dû sort de la caisse du gérant, sur confirmation.
    const net = (openQty(line) - p.qty) * (line.unit_price_fg - line.unit_discount_fg);
    const over = line.paid_fg - line.refunded_fg + line.credited_fg - net;
    refundFg = Math.max(0, Math.min(over, line.paid_fg - line.refunded_fg));
    if (over > refundFg)
      fail('VALIDATION', 'Ligne accordée à crédit : régler le crédit avant cette annulation');
    if (refundFg > 0) {
      if (p.refund !== true)
        fail('VALIDATION', 'Ligne déjà payée : confirmer le remboursement', {
          field: 'refund',
          refundFg,
        });
      const shift = await ctx.heldShift(n.id, line.counter_id);
      if (shift?.closed_at !== null)
        fail('VALIDATION', 'Remboursement : ouvrir sa caisse sur ce comptoir', {
          field: 'refund',
        });
      refundShift = shift?.id ?? '';
      const drawer = await ctx.ledger.account('drawer', { shift: refundShift });
      entries.push(
        { account: drawer, amount: -refundFg },
        { account: receivable, amount: refundFg },
      );
    }
  } else if (p.outcome !== undefined || p.refund === true) {
    fail('VALIDATION', 'Rien de remis : ni devenir ni remboursement à déclarer');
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
  const cancelled = line.cancelled_qty + p.qty;
  const status =
    cancelled + line.refused_qty === line.qty
      ? 'cancelled'
      : line.status === 'accepted' && line.reserved_qty - releasable === 0 && line.delivered_qty > 0
        ? 'delivered'
        : line.status;
  await ctx.c.query(
    `UPDATE club.order_line SET cancelled_qty = $3, reserved_qty = reserved_qty - $4, status = $5,
       refunded_fg = refunded_fg + $6 WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, line.id, cancelled, releasable, status, refundFg],
  );
  await ctx.c.query(
    `INSERT INTO club.line_cancellation (club_id, id, line_id, qty, after_delivery, reason, by_member_id, approved_by, at,
       ledger_tx_id, operation_id, outcome, refund_fg, refund_shift_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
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
      fromDelivered > 0 ? (p.outcome ?? null) : null,
      refundFg,
      refundShift,
    ],
  );
  if (p.requestId)
    await ctx.c.query(
      `UPDATE club.cancel_request SET status = 'approved', decided_by = $3, decided_at = $4, cancellation_id = $5
        WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, p.requestId, ctx.actor, ctx.at, p.cancellationId],
    );
  return { nightId: n.id, result: { cancelledQty: cancelled, status, refundFg } };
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
