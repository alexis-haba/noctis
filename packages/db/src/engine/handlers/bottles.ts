// Lot 3 · 3.4 (S21, D88) : bouteilles entamées, suivies une à une en ml entiers.
// Ouvrir une bouteille = 1 unité quitte le stock vendable et devient un contenu en ml (compte open_bottle, réf. = la
// bouteille) qui garde le coût figé de la bouteille. Une dose en sort au coût proportionnel au volume réellement
// sorti. Les restes (bouteilles les plus anciennes) passent avant toute nouvelle bouteille. Un volume ne devient
// jamais négatif (comptes non négatifs) ; une ligne ne sort jamais deux fois (ses prélèvements sont tracés).
import { allocateFifo, bottlesToOpen, measureVariance, type Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { ruleAt } from '../rules.ts';
import { fail } from '../errors.ts';
import type { Entry } from '../ledger.ts';
import { checkAuthorization } from './authorization.ts';
import { assignedTo, holdsLocation } from './stock.ts';
import type { HandlerResult } from './types.ts';

interface BottleRow {
  id: string;
  number: number;
  product_id: string;
  location_id: string;
  status: string;
  initial_ml: number;
}

async function volumeOf(ctx: OpContext, productId: string): Promise<number> {
  const p = await ctx.one<{ volume_ml: number | null }>(
    'SELECT volume_ml FROM club.product WHERE club_id = $1 AND id = $2',
    [ctx.clubId, productId],
    'Produit',
  );
  return p.volume_ml ?? fail('VALIDATION', 'Volume de la bouteille non défini pour ce produit');
}

const bottleAccount = (
  ctx: OpContext,
  b: { id: string; product_id: string; location_id: string },
) => ctx.ledger.account('open_bottle', { location: b.location_id, ref: b.id }, b.product_id, 'ml');

async function lockBottle(ctx: OpContext, bottleId: string): Promise<BottleRow> {
  return ctx.one<BottleRow>(
    `SELECT id, number, product_id, location_id, status, initial_ml FROM club.open_bottle
      WHERE club_id = $1 AND id = $2 FOR UPDATE`,
    [ctx.clubId, bottleId],
    'Bouteille',
  );
}

/** Nuit d'exploitation en cours (rattachement des mouvements), sinon aucune. */
async function currentNight(ctx: OpContext): Promise<string | null> {
  const r = await ctx.q<{ id: string }>(
    `SELECT id FROM club.night WHERE club_id = $1 AND status IN ('operating', 'service_ended', 'closed_provisional')
      ORDER BY opened_at DESC LIMIT 1`,
    [ctx.clubId],
  );
  return r[0]?.id ?? null;
}

async function event(
  ctx: OpContext,
  e: {
    bottleId: string;
    kind: string;
    ml: number;
    qtyMl?: number;
    measuredMl?: number;
    cause?: string;
    lineId?: string;
    from?: string;
    to?: string;
    nightId: string | null;
    reason?: string;
    tx?: string | null;
  },
): Promise<void> {
  await ctx.c.query(
    `INSERT INTO club.bottle_event (club_id, bottle_id, kind, ml, qty_ml, measured_ml, cause, line_id, from_location,
       to_location, night_id, reason, by_member, at, ledger_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      ctx.clubId,
      e.bottleId,
      e.kind,
      e.ml,
      e.qtyMl ?? null,
      e.measuredMl ?? null,
      e.cause ?? null,
      e.lineId ?? null,
      e.from ?? null,
      e.to ?? null,
      e.nightId,
      e.reason ?? null,
      ctx.actor,
      ctx.at,
      e.tx ?? null,
      ctx.env.id,
    ],
  );
}

/** Insère la fiche d'une bouteille, numérotée dans l'établissement (verrou : numéros sans doublon). */
async function insertBottle(
  ctx: OpContext,
  b: {
    id: string;
    productId: string;
    locationId: string;
    ml: number;
    costFg: number;
    source: 'opened' | 'cancel_kept';
    nightId: string | null;
    lineId?: string;
  },
): Promise<number> {
  await ctx.c.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ':bottle_no', 7428))", [
    ctx.clubId,
  ]);
  const r = await ctx.one<{ n: number }>(
    'SELECT coalesce(max(number), 0) + 1 AS n FROM club.open_bottle WHERE club_id = $1',
    [ctx.clubId],
    'Numéro',
  );
  await ctx.c.query(
    `INSERT INTO club.open_bottle (club_id, id, number, product_id, location_id, initial_ml, cost_fg, source, night_id,
       line_id, opened_by, opened_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      ctx.clubId,
      b.id,
      r.n,
      b.productId,
      b.locationId,
      b.ml,
      b.costFg,
      b.source,
      b.nightId,
      b.lineId ?? null,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  return r.n;
}

/** Ouvre une bouteille entière de l'emplacement : 1 unité vendable → contenu en ml, au coût figé. */
export async function openNewBottle(
  ctx: OpContext,
  b: { bottleId: string; productId: string; locationId: string; nightId: string | null },
): Promise<{ number: number; ml: number }> {
  const volume = await volumeOf(ctx, b.productId);
  const free = await ctx.ledger.account('stock_free', { location: b.locationId }, b.productId);
  const convUnit = await ctx.ledger.account(
    'bottle_conversion',
    { location: b.locationId },
    b.productId,
  );
  const convMl = await ctx.ledger.account(
    'bottle_conversion',
    { location: b.locationId },
    b.productId,
    'ml',
  );
  const content = await ctx.ledger.account(
    'open_bottle',
    { location: b.locationId, ref: b.bottleId },
    b.productId,
    'ml',
  );
  await ctx.ledger.lock(free, convUnit, convMl, content);
  if ((await ctx.ledger.balance(free)).qty < 1)
    fail('STOCK_INSUFFICIENT', 'Aucune bouteille entière disponible à cet emplacement');
  const unit = await ctx.ledger.moveStock(free, convUnit, 1);
  const tx = await ctx.ledger.post(
    'bottle_open',
    {
      nightId: b.nightId,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['open_bottle', b.bottleId],
    },
    [
      { account: free, amount: -1, valueFg: -unit.valueFg },
      { account: convUnit, amount: 1, valueFg: 0 },
      { account: convMl, amount: -volume, valueFg: 0 },
      { account: content, amount: volume, valueFg: unit.valueFg },
    ],
  );
  const number = await insertBottle(ctx, {
    id: b.bottleId,
    productId: b.productId,
    locationId: b.locationId,
    ml: volume,
    costFg: unit.valueFg,
    source: 'opened',
    nightId: b.nightId,
  });
  await event(ctx, { bottleId: b.bottleId, kind: 'open', ml: volume, nightId: b.nightId, tx });
  return { number, ml: volume };
}

/**
 * Annulation « bouteille entamée conservée » (D58) : l'unité sortie à la remise revient comme une bouteille suivie,
 * avec le volume restant déclaré et le coût figé de la sortie. Écritures à joindre à la transaction d'annulation.
 */
export async function keptBottleEntries(
  ctx: OpContext,
  b: {
    bottleId: string;
    productId: string;
    locationId: string;
    outAccount: string;
    remainingMl: number;
    nightId: string;
    lineId: string;
  },
): Promise<{ entries: Entry[]; record: (tx: string) => Promise<void> }> {
  const convUnit = await ctx.ledger.account(
    'bottle_conversion',
    { location: b.locationId },
    b.productId,
  );
  const convMl = await ctx.ledger.account(
    'bottle_conversion',
    { location: b.locationId },
    b.productId,
    'ml',
  );
  const content = await ctx.ledger.account(
    'open_bottle',
    { location: b.locationId, ref: b.bottleId },
    b.productId,
    'ml',
  );
  const unit = await ctx.ledger.moveStock(b.outAccount, convUnit, 1);
  return {
    entries: [
      { account: b.outAccount, amount: -1, valueFg: -unit.valueFg },
      { account: convUnit, amount: 1, valueFg: 0 },
      { account: convMl, amount: -b.remainingMl, valueFg: 0 },
      { account: content, amount: b.remainingMl, valueFg: unit.valueFg },
    ],
    record: async (tx: string) => {
      await insertBottle(ctx, {
        id: b.bottleId,
        productId: b.productId,
        locationId: b.locationId,
        ml: b.remainingMl,
        costFg: unit.valueFg,
        source: 'cancel_kept',
        nightId: b.nightId,
        lineId: b.lineId,
      });
      await event(ctx, {
        bottleId: b.bottleId,
        kind: 'open',
        ml: b.remainingMl,
        nightId: b.nightId,
        lineId: b.lineId,
        tx,
      });
    },
  };
}

/** Bouteilles entamées d'un emplacement, des plus anciennes aux plus récentes, avec leur contenu. */
async function openAt(ctx: OpContext, locationId: string, productId: string) {
  const rows = await ctx.q<{ id: string; product_id: string; location_id: string }>(
    `SELECT id, product_id, location_id FROM club.open_bottle
      WHERE club_id = $1 AND location_id = $2 AND product_id = $3 AND status = 'open'
      ORDER BY opened_at, number`,
    [ctx.clubId, locationId, productId],
  );
  const out: { id: string; account: string; ml: number }[] = [];
  for (const r of rows) {
    const account = await bottleAccount(ctx, r);
    await ctx.ledger.lock(account);
    out.push({ id: r.id, account, ml: (await ctx.ledger.balance(account)).qty });
  }
  return out;
}

/**
 * Réservation d'une ligne à la dose (acceptation, D16) : le volume est pris sur les bouteilles entamées, les plus
 * anciennes d'abord ; si elles ne suffisent pas, de nouvelles bouteilles sont ouvertes (journalisées). En ligne, un
 * manque est refusé ; une saisie faite hors ligne est acceptée et le manque devient un écart à examiner.
 */
export async function reserveDoses(
  ctx: OpContext,
  line: { id: string; night_id: string; product_id: string },
  loc: string,
  needMl: number,
  offline: boolean,
): Promise<Entry[]> {
  const reserved = await ctx.ledger.account(
    'stock_reserved',
    { location: loc },
    line.product_id,
    'ml',
  );
  let bottles = await openAt(ctx, loc, line.product_id);
  let plan = allocateFifo(bottles, needMl);
  if (plan.shortMl > 0) {
    const volume = await volumeOf(ctx, line.product_id);
    const free = await ctx.ledger.account('stock_free', { location: loc }, line.product_id);
    await ctx.ledger.lock(free);
    const wanted = bottlesToOpen(plan.shortMl, volume);
    const available = (await ctx.ledger.balance(free)).qty;
    if (available < wanted && !offline)
      fail('STOCK_INSUFFICIENT', 'Volume insuffisant au comptoir', {
        availableMl: needMl - plan.shortMl + available * volume,
        requestedMl: needMl,
      });
    for (let i = 0; i < Math.min(wanted, available); i++) {
      const id = (await ctx.one<{ id: string }>('SELECT uuidv7() AS id', [], 'Identifiant')).id;
      await openNewBottle(ctx, {
        bottleId: id,
        productId: line.product_id,
        locationId: loc,
        nightId: line.night_id,
      });
    }
    bottles = await openAt(ctx, loc, line.product_id);
    plan = allocateFifo(bottles, needMl);
  }
  const entries: Entry[] = [];
  for (const a of plan.allocations) {
    const b = bottles.find((x) => x.id === a.id);
    if (!b) continue;
    entries.push(...(await ctx.ledger.moveStock(b.account, reserved, a.ml)).entries);
    await event(ctx, {
      bottleId: a.id,
      kind: 'reserve',
      ml: -a.ml,
      qtyMl: a.ml,
      lineId: line.id,
      nightId: line.night_id,
    });
  }
  if (plan.shortMl > 0) {
    // Hors ligne seulement : le service a eu lieu ; le volume manquant est tiré de « inexpliqué » (écart en ml).
    const unexplained = await ctx.ledger.account(
      'stock_unexplained',
      { location: loc },
      line.product_id,
      'ml',
    );
    entries.push(
      { account: unexplained, amount: -plan.shortMl, valueFg: 0 },
      { account: reserved, amount: plan.shortMl, valueFg: 0 },
    );
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id, unit)
       VALUES ($1, $2, $3, $4, $5, 0, 'offline_excess', $6, 'ml')`,
      [ctx.clubId, line.night_id, loc, line.product_id, -plan.shortMl, line.id],
    );
  }
  return entries;
}

/** Volume encore réservé par une ligne, bouteille par bouteille (dans l'ordre des prélèvements). */
async function lineAllocations(ctx: OpContext, lineId: string) {
  return ctx.q<{ bottle_id: string; ml: number }>(
    `SELECT bottle_id, sum(CASE kind WHEN 'reserve' THEN qty_ml ELSE -qty_ml END)::int AS ml
       FROM club.bottle_event WHERE club_id = $1 AND line_id = $2 AND kind IN ('reserve', 'release', 'pour')
      GROUP BY bottle_id HAVING sum(CASE kind WHEN 'reserve' THEN qty_ml ELSE -qty_ml END) > 0
      ORDER BY min(at), bottle_id`,
    [ctx.clubId, lineId],
  );
}

/** Remise d'une dose : trace le versement sur les bouteilles d'où vient la réservation (jamais deux fois). */
export async function recordPours(
  ctx: OpContext,
  line: { id: string; night_id: string },
  ml: number,
): Promise<void> {
  let rest = ml;
  for (const a of await lineAllocations(ctx, line.id)) {
    if (rest === 0) break;
    const take = Math.min(a.ml, rest);
    await event(ctx, {
      bottleId: a.bottle_id,
      kind: 'pour',
      ml: 0,
      qtyMl: take,
      lineId: line.id,
      nightId: line.night_id,
    });
    rest -= take;
  }
}

/** Annulation avant remise : le volume réservé retourne dans ses bouteilles (là où elles sont désormais). */
export async function releaseDoses(
  ctx: OpContext,
  line: { id: string; night_id: string; product_id: string },
  loc: string,
  ml: number,
): Promise<Entry[]> {
  const reserved = await ctx.ledger.account(
    'stock_reserved',
    { location: loc },
    line.product_id,
    'ml',
  );
  const entries: Entry[] = [];
  let rest = ml;
  const allocs = (await lineAllocations(ctx, line.id)).reverse();
  for (const a of allocs) {
    if (rest === 0) break;
    const take = Math.min(a.ml, rest);
    const b = await lockBottle(ctx, a.bottle_id);
    entries.push(
      ...(await ctx.ledger.moveStock(reserved, await bottleAccount(ctx, b), take)).entries,
    );
    await event(ctx, {
      bottleId: b.id,
      kind: 'release',
      ml: take,
      qtyMl: take,
      lineId: line.id,
      nightId: line.night_id,
    });
    rest -= take;
  }
  if (rest > 0) {
    // Part tirée de « inexpliqué » hors ligne : elle y retourne.
    const unexplained = await ctx.ledger.account(
      'stock_unexplained',
      { location: loc },
      line.product_id,
      'ml',
    );
    entries.push(...(await ctx.ledger.moveStock(reserved, unexplained, rest)).entries);
  }
  return entries;
}

/** Droit de manipuler une bouteille : mesurer une bouteille ouverte (S21), à son emplacement. */
async function requireBottleRight(ctx: OpContext, locationId: string, nightId: string | null) {
  await ctx.require('s21.mesurer_une_bouteille_ouverte', {
    ...(nightId ? { nightId } : {}),
    assigned: (await assignedTo(ctx, locationId)) || (await holdsLocation(ctx, locationId)),
  });
}

export async function bottleOpen(
  ctx: OpContext,
  p: Payload<'bottle.open'>,
): Promise<HandlerResult> {
  const nightId = await currentNight(ctx);
  await requireBottleRight(ctx, p.locationId, nightId);
  const r = await openNewBottle(ctx, {
    bottleId: p.bottleId,
    productId: p.productId,
    locationId: p.locationId,
    nightId,
  });
  await ctx.audit('bottle.open', 'open_bottle', p.bottleId, { number: r.number, ml: r.ml });
  return { nightId, result: { number: r.number, ml: r.ml } };
}

export async function bottleTransfer(
  ctx: OpContext,
  p: Payload<'bottle.transfer'>,
): Promise<HandlerResult> {
  const b = await lockBottle(ctx, p.bottleId);
  if (b.status !== 'open') fail('ALREADY_DONE', 'Bouteille terminée');
  if (b.location_id === p.toLocationId) fail('VALIDATION', 'Bouteille déjà à cet emplacement');
  const nightId = await currentNight(ctx);
  await requireBottleRight(ctx, b.location_id, nightId);
  await ctx.one(
    `SELECT 1 FROM club.stock_location WHERE club_id = $1 AND id = $2 AND active`,
    [ctx.clubId, p.toLocationId],
    'Emplacement',
  );
  const from = await bottleAccount(ctx, b);
  const to = await bottleAccount(ctx, { ...b, location_id: p.toLocationId });
  await ctx.ledger.lock(from, to);
  const ml = (await ctx.ledger.balance(from)).qty;
  let tx: string | null = null;
  if (ml > 0) {
    const m = await ctx.ledger.moveStock(from, to, ml);
    tx = await ctx.ledger.post(
      'bottle_transfer',
      {
        nightId,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['bottle_event', p.transferId],
      },
      m.entries,
    );
  }
  await ctx.c.query('UPDATE club.open_bottle SET location_id = $3 WHERE club_id = $1 AND id = $2', [
    ctx.clubId,
    b.id,
    p.toLocationId,
  ]);
  await event(ctx, {
    bottleId: b.id,
    kind: 'transfer',
    ml: 0,
    qtyMl: ml,
    from: b.location_id,
    to: p.toLocationId,
    nightId,
    tx,
  });
  await ctx.audit('bottle.transfer', 'open_bottle', b.id, { to: p.toLocationId, ml });
  return { nightId, result: { ml } };
}

/** Tolérance de mesure en vigueur pour un produit (versionnée, 0 ml par défaut, D88). */
async function toleranceOf(ctx: OpContext, productId: string, locationId: string): Promise<number> {
  const r = await ctx.q<{ v: string | null }>(
    `SELECT value->>'ml' AS v FROM club.club_setting WHERE club_id = $1 AND key = $2
       AND valid_from <= $3::timestamptz ORDER BY valid_from DESC, id DESC LIMIT 1`,
    [ctx.clubId, `pour_tolerance:${productId}`, ctx.at],
  );
  // Réglage du produit prioritaire ; sinon règle de gestion de l'emplacement (D100).
  const own = r[0]?.v;
  if (own !== undefined && own !== null) return Number(own);
  return Number(
    (await ruleAt(ctx.c, ctx.clubId, 'stock.pour_tolerance_ml', { locationId }, ctx.at)).value,
  );
}

export async function bottleMeasure(
  ctx: OpContext,
  p: Payload<'bottle.measure'>,
): Promise<HandlerResult> {
  const b = await lockBottle(ctx, p.bottleId);
  if (b.status !== 'open') fail('ALREADY_DONE', 'Bouteille terminée');
  const nightId = await currentNight(ctx);
  await requireBottleRight(ctx, b.location_id, nightId);
  const content = await bottleAccount(ctx, b);
  const unexplained = await ctx.ledger.account(
    'stock_unexplained',
    { location: b.location_id },
    b.product_id,
    'ml',
  );
  await ctx.ledger.lock(content, unexplained);
  const c = await ctx.ledger.balance(content);
  const reservedLeft = await ctx.q<{ ml: number }>(
    `SELECT coalesce(sum(CASE kind WHEN 'reserve' THEN qty_ml ELSE -qty_ml END), 0)::int AS ml
       FROM club.bottle_event WHERE club_id = $1 AND bottle_id = $2 AND kind IN ('reserve', 'release', 'pour')`,
    [ctx.clubId, b.id],
  );
  const pending = reservedLeft[0]?.ml ?? 0;
  // Théorique physique = contenu au registre + doses réservées pas encore versées (encore dans la bouteille).
  if (p.measuredMl < pending)
    fail('VALIDATION', 'Des doses réservées attendent leur remise : mesurer après les remises', {
      pendingMl: pending,
    });
  const theoretical = c.qty + pending;
  const v = measureVariance(
    theoretical,
    p.measuredMl,
    await toleranceOf(ctx, b.product_id, b.location_id),
  );
  let tx: string | null = null;
  let valueFg = 0;
  if (v.diffMl < 0) {
    const m = await ctx.ledger.moveStock(content, unexplained, -v.diffMl);
    valueFg = -m.valueFg;
    tx = await ctx.ledger.post(
      'bottle_measure',
      {
        nightId,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['bottle_event', p.measureId],
      },
      m.entries,
    );
  } else if (v.diffMl > 0) {
    const unit = c.qty > 0 ? c.valueFg / c.qty : 0;
    valueFg = Math.floor(unit * v.diffMl);
    tx = await ctx.ledger.post(
      'bottle_measure',
      {
        nightId,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['bottle_event', p.measureId],
      },
      [
        { account: unexplained, amount: -v.diffMl, valueFg: -valueFg },
        { account: content, amount: v.diffMl, valueFg },
      ],
    );
  }
  await event(ctx, {
    bottleId: b.id,
    kind: 'measure',
    ml: v.diffMl,
    measuredMl: p.measuredMl,
    nightId,
    tx,
    ...(p.note ? { reason: p.note } : {}),
  });
  if (v.diffMl !== 0) {
    // Écart de mesure : toujours enregistré ; dans la tolérance, il est expliqué d'office (jamais silencieux).
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id,
         ledger_tx_id, unit, bottle_id, attribution, status, explanation, reviewed_by, reviewed_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'bottle_measure', $7, $8, 'ml', $9, 'current_night',
               CASE WHEN $10 THEN 'explained' ELSE 'to_review' END,
               CASE WHEN $10 THEN $11 END, CASE WHEN $10 THEN $12::uuid END, CASE WHEN $10 THEN $13::timestamptz END)`,
      [
        ctx.clubId,
        nightId,
        b.location_id,
        b.product_id,
        v.diffMl,
        valueFg,
        p.measureId,
        tx,
        b.id,
        v.withinTolerance,
        `Dans la tolérance de mesure (${String(Math.abs(v.diffMl))} ml)`,
        ctx.actor,
        ctx.at,
      ],
    );
  }
  if (p.measuredMl === 0) {
    await ctx.c.query(
      `UPDATE club.open_bottle SET status = 'finished', closed_by = $3, closed_at = $4 WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, b.id, ctx.actor, ctx.at],
    );
    await event(ctx, { bottleId: b.id, kind: 'finish', ml: 0, nightId });
  }
  await ctx.audit('bottle.measure', 'open_bottle', b.id, {
    theoreticalMl: theoretical,
    measuredMl: p.measuredMl,
    diffMl: v.diffMl,
  });
  return {
    nightId,
    result: {
      theoreticalMl: theoretical,
      measuredMl: p.measuredMl,
      diffMl: v.diffMl,
      withinTolerance: v.withinTolerance,
    },
  };
}

export async function bottleLoss(
  ctx: OpContext,
  p: Payload<'bottle.loss'>,
): Promise<HandlerResult> {
  const b = await lockBottle(ctx, p.bottleId);
  if (b.status !== 'open') fail('ALREADY_DONE', 'Bouteille terminée');
  const nightId = await currentNight(ctx);
  await requireBottleRight(ctx, b.location_id, nightId);
  let authorizedBy: string | null = null;
  if (p.cause === 'internal' || p.cause === 'offered') {
    // S22 / D89 : consommation interne ou offerte : accord nominatif, bénéficiaire dans le motif.
    const a = await checkAuthorization(
      ctx,
      's22.autoriser_une_consommation_offerte',
      p.authorization ?? fail('RIGHT_DENIED', 'Accord nominatif requis (S22)'),
      nightId ? { nightId } : {},
    );
    authorizedBy = a.by;
  }
  const content = await bottleAccount(ctx, b);
  await ctx.ledger.lock(content);
  const have = (await ctx.ledger.balance(content)).qty;
  if (p.ml > have)
    fail('VALIDATION', `Volume supérieur au contenu de la bouteille (${String(have)} ml)`, {
      availableMl: have,
    });
  const loss = await ctx.ledger.account(
    'stock_loss',
    { night: nightId ?? undefined, ref: p.cause },
    b.product_id,
    'ml',
  );
  const m = await ctx.ledger.moveStock(content, loss, p.ml);
  const tx = await ctx.ledger.post(
    'bottle_loss',
    { nightId, occurredAt: ctx.at, operationId: ctx.env.id, source: ['bottle_event', p.lossId] },
    m.entries,
  );
  await event(ctx, {
    bottleId: b.id,
    kind: 'loss',
    ml: -p.ml,
    qtyMl: p.ml,
    cause: p.cause,
    nightId,
    reason: p.reason,
    tx,
  });
  await ctx.audit(
    'bottle.loss',
    'open_bottle',
    b.id,
    { ml: p.ml, cause: p.cause, valueFg: m.valueFg, authorizedBy },
    p.reason,
  );
  return { nightId, result: { ml: p.ml, valueFg: m.valueFg } };
}

/** D88 : tolérance de mesure par produit, versionnée (0 ml par défaut) ; S21 : patron, gérant principal sur accord. */
export async function productPourTolerance(
  ctx: OpContext,
  p: Payload<'product.pour_tolerance'>,
): Promise<HandlerResult> {
  await checkAuthorization(
    ctx,
    's21.definir_les_doses_par_produit',
    p.authorization ?? { mode: 'own', by: ctx.actor },
    {},
  );
  await volumeOf(ctx, p.productId);
  await ctx.c.query(
    `INSERT INTO club.club_setting (club_id, id, key, value, valid_from, set_by) VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      ctx.clubId,
      p.settingId,
      `pour_tolerance:${p.productId}`,
      { ml: p.toleranceMl },
      ctx.at,
      ctx.actor,
    ],
  );
  await ctx.audit('product.pour_tolerance', 'product', p.productId, { ml: p.toleranceMl });
  return { nightId: null, result: { toleranceMl: p.toleranceMl } };
}
