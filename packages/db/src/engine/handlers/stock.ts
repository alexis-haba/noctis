// Stock (D16, D17) : entrées valorisées, transferts en deux temps, inventaires ; tout écart est examiné.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

/**
 * « Affecté » pour le stock : la personne a une affectation en cours sur CET emplacement (stock.assign).
 * Un gérant n'agit que sur les emplacements autorisés ; une affectation terminée ne laisse aucun droit.
 */
/** D74 : approvisionnement « simple » (le gérant affecté prélève et réceptionne) ou « double » (par défaut). */
export async function storeroomMode(ctx: OpContext): Promise<'simple' | 'dual'> {
  const r = await ctx.q<{ v: string }>(
    `SELECT value->>'mode' AS v FROM club.club_setting WHERE club_id = $1 AND key = 'storeroom_mode'
      AND valid_from <= $2::timestamptz ORDER BY valid_from DESC, id DESC LIMIT 1`,
    [ctx.clubId, ctx.at],
  );
  return r[0]?.v === 'simple' ? 'simple' : 'dual';
}

/** D74 : le patron (ou un associé) choisit le mode d'approvisionnement de l'établissement. */
export async function clubStoreroomMode(
  ctx: OpContext,
  p: Payload<'club.storeroom_mode'>,
): Promise<HandlerResult> {
  const role = await ctx.role();
  if (role !== 'owner' && role !== 'partner')
    fail('RIGHT_DENIED', 'Seul le patron règle l’approvisionnement');
  await ctx.c.query(
    `INSERT INTO club.club_setting (club_id, id, key, value, valid_from, set_by)
     VALUES ($1, $2, 'storeroom_mode', $3, $4, $5)`,
    [ctx.clubId, p.settingId, { mode: p.mode }, ctx.at, ctx.actor],
  );
  await ctx.audit('club.storeroom_mode', 'club_setting', p.settingId, { mode: p.mode });
  return { nightId: null, result: { mode: p.mode } };
}

/**
 * D74, D81 : tenir la caisse d'un comptoir vaut affectation à ses rayons et frigos, le temps du poste ;
 * jamais au magasin central (sans comptoir) ni aux autres comptoirs. Un retrait explicite prime : une
 * affectation à cet emplacement terminée pendant le poste l'emporte jusqu'à la fin de ce poste.
 */
async function holdsLocation(ctx: OpContext, locationId: string): Promise<boolean> {
  const r = await ctx.q(
    `SELECT 1 FROM club.stock_location l
       JOIN club.shift s ON s.club_id = l.club_id AND s.counter_id = l.counter_id
      WHERE l.club_id = $1 AND l.id = $2 AND s.holder_member_id = $3
        AND s.opened_at <= $4::timestamptz AND (s.closed_at IS NULL OR s.closed_at >= $4::timestamptz)
        AND NOT EXISTS (SELECT 1 FROM club.stock_assignment a
                         WHERE a.club_id = l.club_id AND a.member_id = $3 AND a.location_id = l.id
                           AND a.ended_at IS NOT NULL AND a.ended_at > s.opened_at AND a.ended_at <= $4::timestamptz)`,
    [ctx.clubId, locationId, ctx.actor, ctx.at],
  );
  return r.length > 0;
}

async function assignedTo(ctx: OpContext, locationId: string): Promise<boolean> {
  const at = async (t: string) =>
    (
      await ctx.q(
        `SELECT 1 FROM club.stock_assignment
          WHERE club_id = $1 AND member_id = $2 AND location_id = $3 AND valid @> $4::timestamptz
            AND (ended_at IS NULL OR ended_at > $4::timestamptz)`,
        [ctx.clubId, ctx.actor, locationId, t],
      )
    ).length > 0;
  if (!(await at(ctx.at))) return false;
  // Heure du téléphone non fiable : une affectation retirée depuis la saisie est à vérifier.
  if (ctx.delayed && !(await at(ctx.receivedAt)))
    ctx.rightsChanged('Affectation de stock', { locationId });
  return true;
}

/** S57 : entrée simple au magasin, au coût de réception (S56). */
export async function stockReceive(
  ctx: OpContext,
  p: Payload<'stock.receive'>,
): Promise<HandlerResult> {
  await ctx.require('s57.enregistrer_une_entree_simple', {
    assigned: (await assignedTo(ctx, p.locationId)) || (await ctx.missionCovers('storeroom')),
  });
  await ctx.one(
    'SELECT 1 FROM club.stock_location WHERE club_id = $1 AND id = $2 AND active',
    [ctx.clubId, p.locationId],
    'Lieu',
  );
  let total = 0;
  for (const l of p.lines) {
    const ext = await ctx.ledger.account('stock_external', {}, l.productId);
    const free = await ctx.ledger.account('stock_free', { location: p.locationId }, l.productId);
    const value = l.qty * l.unitCostFg;
    total += value;
    await ctx.ledger.lock(ext, free);
    await ctx.ledger.post(
      'stock_receipt',
      { occurredAt: ctx.at, operationId: ctx.env.id, source: ['stock_receipt', p.receiptId] },
      [
        { account: ext, amount: -l.qty, valueFg: -value },
        { account: free, amount: l.qty, valueFg: value },
      ],
    );
  }
  return { result: { receiptId: p.receiptId, valueFg: total } };
}

export async function stockTransferSend(
  ctx: OpContext,
  p: Payload<'stock.transfer.send'>,
): Promise<HandlerResult> {
  const from = await ctx.one<{ kind: string }>(
    'SELECT kind FROM club.stock_location WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.fromLocationId],
    'Lieu de départ',
  );
  const night = await ctx.q<{ id: string }>(
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
    [ctx.clubId],
  );
  // Mode simple : le gérant affecté à la destination prélève lui-même au magasin (toujours journalisé).
  const selfSupply =
    from.kind === 'storeroom' &&
    (await storeroomMode(ctx)) === 'simple' &&
    ((await assignedTo(ctx, p.toLocationId)) || (await holdsLocation(ctx, p.toLocationId)));
  const facts = {
    assigned: selfSupply || (await assignedTo(ctx, p.fromLocationId)),
    missionCovers: await ctx.missionCovers('storeroom'),
    ...(night[0] ? { nightId: night[0].id } : {}),
  };
  if (from.kind === 'storeroom') await ctx.require('s60.prelever_au_magasin', facts);
  else await ctx.require('s62.transferer_des_boissons', facts);
  const free = await ctx.ledger.account('stock_free', { location: p.fromLocationId }, p.productId);
  const transit = await ctx.ledger.account('stock_transit', { ref: p.transferId }, p.productId);
  const b = await (async () => {
    await ctx.ledger.lock(free, transit);
    return ctx.ledger.balance(free);
  })();
  if (b.qty < p.qty)
    fail('STOCK_INSUFFICIENT', 'Stock disponible insuffisant au départ', { available: b.qty });
  const move = await ctx.ledger.moveStock(free, transit, p.qty);
  const tx = await ctx.ledger.post(
    'stock_transfer_send',
    {
      nightId: night[0]?.id ?? null,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['stock_transfer', p.transferId],
    },
    move.entries,
  );
  await ctx.c.query(
    `INSERT INTO club.stock_transfer (club_id, id, night_id, product_id, from_location_id, to_location_id, qty_sent,
       sent_by, sent_at, send_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      p.transferId,
      night[0]?.id ?? null,
      p.productId,
      p.fromLocationId,
      p.toLocationId,
      p.qty,
      ctx.actor,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  return {
    nightId: night[0]?.id ?? null,
    result: { transferId: p.transferId, valueFg: move.valueFg },
  };
}

export async function stockTransferReceive(
  ctx: OpContext,
  p: Payload<'stock.transfer.receive'>,
): Promise<HandlerResult> {
  const t = await ctx.one<{
    id: string;
    night_id: string | null;
    product_id: string;
    to_location_id: string;
    qty_sent: number;
    status: string;
    sent_by: string;
  }>(
    `SELECT id, night_id, product_id, to_location_id, qty_sent, status, sent_by FROM club.stock_transfer
      WHERE club_id = $1 AND id = $2 FOR UPDATE`,
    [ctx.clubId, p.transferId],
    'Transfert',
  );
  if (t.status !== 'sent') fail('ALREADY_DONE', 'Transfert déjà réceptionné');
  if (p.qtyReceived > t.qty_sent)
    fail('VALIDATION', 'Quantité reçue supérieure à la quantité envoyée');
  if (t.sent_by === ctx.actor) {
    // Double contrôle (par défaut) : deux personnes distinctes. Mode simple : le gérant affecté réceptionne
    // son propre prélèvement au magasin ; la sortie reste unique (statut verrouillé, opération idempotente).
    const fromStoreroom = await ctx.q(
      `SELECT 1 FROM club.stock_transfer st JOIN club.stock_location l ON l.club_id = st.club_id AND l.id = st.from_location_id
        WHERE st.club_id = $1 AND st.id = $2 AND l.kind = 'storeroom'`,
      [ctx.clubId, t.id],
    );
    if (!(fromStoreroom.length > 0 && (await storeroomMode(ctx)) === 'simple'))
      fail('SAME_PERSON', "L'expéditeur ne confirme pas sa propre réception");
  }
  await ctx.require('s61.confirmer_la_disponibilite_fraiche', {
    assigned:
      (await assignedTo(ctx, t.to_location_id)) || (await holdsLocation(ctx, t.to_location_id)),
    ...(t.night_id ? { nightId: t.night_id } : {}),
  });
  const transit = await ctx.ledger.account('stock_transit', { ref: t.id }, t.product_id);
  const free = await ctx.ledger.account('stock_free', { location: t.to_location_id }, t.product_id);
  const lost = await ctx.ledger.account(
    'stock_unexplained',
    { location: t.to_location_id },
    t.product_id,
  );
  await ctx.ledger.lock(transit, free, lost);
  const entries = [];
  let missingValue = 0;
  if (p.qtyReceived > 0)
    entries.push(...(await ctx.ledger.moveStock(transit, free, p.qtyReceived)).entries);
  const missing = t.qty_sent - p.qtyReceived;
  if (missing > 0) {
    const b = await ctx.ledger.balance(transit);
    missingValue = b.valueFg - (entries[1]?.valueFg ?? 0);
    entries.push(
      { account: transit, amount: -missing, valueFg: -missingValue },
      { account: lost, amount: missing, valueFg: missingValue },
    );
  }
  const tx = await ctx.ledger.post(
    'stock_transfer_receive',
    {
      nightId: t.night_id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['stock_transfer', t.id],
    },
    entries,
  );
  await ctx.c.query(
    `UPDATE club.stock_transfer SET qty_received = $3, status = $4, received_by = $5, received_at = $6,
       receive_tx_id = $7, receive_operation_id = $8 WHERE club_id = $1 AND id = $2`,
    [
      ctx.clubId,
      t.id,
      p.qtyReceived,
      missing === 0 ? 'received' : 'to_review',
      ctx.actor,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  if (missing > 0) {
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id, ledger_tx_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'transfer', $7, $8)`,
      [ctx.clubId, t.night_id, t.to_location_id, t.product_id, -missing, -missingValue, t.id, tx],
    );
  }
  return { nightId: t.night_id, result: { missing } };
}

/** S59 : inventaire ; attendu = disponible + réservé (physiquement présent). L'écart va en « inexpliqué ». */
export async function stockCount(
  ctx: OpContext,
  p: Payload<'stock.count'>,
): Promise<HandlerResult> {
  await ctx.require('s59.compter_le_magasin', {
    assigned: (await assignedTo(ctx, p.locationId)) || (await holdsLocation(ctx, p.locationId)),
  });
  const night = await ctx.q<{ id: string }>(
    `SELECT id FROM club.night WHERE club_id = $1 AND status IN ('operating', 'service_ended', 'closed_provisional')
      ORDER BY opened_at DESC LIMIT 1`,
    [ctx.clubId],
  );
  const nightId = night[0]?.id ?? null;
  await ctx.c.query(
    `INSERT INTO club.stock_count (club_id, id, night_id, location_id, kind, counted_by, counted_at, operation_id, handover_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      ctx.clubId,
      p.countId,
      nightId,
      p.locationId,
      p.kind,
      ctx.actor,
      ctx.at,
      ctx.env.id,
      p.handoverId ?? null,
    ],
  );
  const variances: { productId: string; qty: number }[] = [];
  const damaged: { productId: string; qty: number }[] = [];
  for (const l of p.lines) {
    const dmg = l.damagedQty ?? 0;
    if (dmg > l.countedQty) fail('VALIDATION', 'Endommagées supérieures au compté');
    const free = await ctx.ledger.account('stock_free', { location: p.locationId }, l.productId);
    const reserved = await ctx.ledger.account(
      'stock_reserved',
      { location: p.locationId },
      l.productId,
    );
    const unexplained = await ctx.ledger.account(
      'stock_unexplained',
      { location: p.locationId },
      l.productId,
    );
    await ctx.ledger.lock(free, reserved, unexplained);
    const f = await ctx.ledger.balance(free);
    const r = await ctx.ledger.balance(reserved);
    const expected = f.qty + r.qty;
    await ctx.c.query(
      `INSERT INTO club.stock_count_line (club_id, count_id, product_id, expected_qty, counted_qty, damaged_qty, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [ctx.clubId, p.countId, l.productId, expected, l.countedQty, dmg, l.note ?? null],
    );
    const diff = l.countedQty - expected;
    if (dmg > 0) damaged.push({ productId: l.productId, qty: dmg });
    if (diff === 0) continue;
    // Le manque se prend sur le disponible (jamais négatif) ; un surplus entre au coût moyen courant.
    const adjust = Math.max(diff, -f.qty);
    let value = 0;
    let tx: string | null = null;
    if (adjust < 0) {
      const m = await ctx.ledger.moveStock(free, unexplained, -adjust);
      value = -m.valueFg;
      tx = await ctx.ledger.post(
        'stock_count_variance',
        {
          nightId,
          occurredAt: ctx.at,
          operationId: ctx.env.id,
          source: ['stock_count', p.countId],
        },
        m.entries,
      );
    } else if (adjust > 0) {
      const unit = f.qty > 0 ? Math.floor(f.valueFg / f.qty) : 0;
      value = unit * adjust;
      tx = await ctx.ledger.post(
        'stock_count_variance',
        {
          nightId,
          occurredAt: ctx.at,
          operationId: ctx.env.id,
          source: ['stock_count', p.countId],
        },
        [
          { account: unexplained, amount: -adjust, valueFg: -value },
          { account: free, amount: adjust, valueFg: value },
        ],
      );
    }
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id, ledger_tx_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'count', $7, $8)`,
      [ctx.clubId, nightId, p.locationId, l.productId, diff, value, p.countId, tx],
    );
    variances.push({ productId: l.productId, qty: diff });
  }
  // D74 / S30 : les unités endommagées constatées quittent le disponible vers la quarantaine (registre des dommages).
  for (const d of damaged) {
    const free = await ctx.ledger.account('stock_free', { location: p.locationId }, d.productId);
    const quarantine = await ctx.ledger.account(
      'stock_quarantine',
      { location: p.locationId },
      d.productId,
    );
    await ctx.ledger.lock(free, quarantine);
    const qtyFree = (await ctx.ledger.balance(free)).qty;
    const q = Math.min(d.qty, qtyFree);
    if (q <= 0) continue;
    const m = await ctx.ledger.moveStock(free, quarantine, q);
    await ctx.ledger.post(
      'stock_damaged',
      { nightId, occurredAt: ctx.at, operationId: ctx.env.id, source: ['stock_count', p.countId] },
      m.entries,
    );
  }
  return { nightId, result: { variances, damaged } };
}
