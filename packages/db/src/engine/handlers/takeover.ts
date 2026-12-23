// D99 : prise en charge du stock d'un emplacement (reprise A automatique, B intelligente, C stricte).
// La reprise n'est jamais une entrée de marchandises : confirmer ne crée aucune écriture de stock. Un comptage
// (exigé ou volontaire) passe par les mêmes écritures qu'un comptage ; un écart d'origine incertaine n'est imputé à
// personne. Ouvrir la soirée n'attribue aucun stock : seul le responsable de l'emplacement le prend en charge.
import {
  takeoverPlan,
  type Payload,
  type TakeoverPlan,
  type TakeoverRules,
  type TakeoverSituation,
} from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { Client } from '../../pool.ts';
import { ruleAt } from '../rules.ts';
import { checkAuthorization } from './authorization.ts';
import { bottleMeasure } from './bottles.ts';
import { applyCountLines, assignedTo, holdsLocation } from './stock.ts';
import type { HandlerResult } from './types.ts';

export async function takeoverRules(
  c: Client,
  clubId: string,
  locationId: string,
  at: string,
): Promise<TakeoverRules> {
  const v = async (key: string) => (await ruleAt(c, clubId, key, { locationId }, at)).value;
  const mode = await v('stock.takeover.mode');
  return {
    mode: mode === 'auto' || mode === 'strict' ? mode : 'smart',
    recountOnHolderChange: (await v('stock.takeover.recount_on_holder_change')) === true,
    checkUnresolvedVariances: (await v('stock.takeover.check_unresolved_variances')) === true,
    checkClosureMovements: (await v('stock.takeover.check_closure_movements')) === true,
    fullRecountAfterIncident: (await v('stock.takeover.full_recount_after_incident')) === true,
    verifyAfterLateSync: (await v('stock.takeover.verify_after_late_sync')) === true,
    countValidityHours: Number(await v('stock.takeover.count_validity_hours')),
  };
}

export interface TakeoverFacts {
  situation: TakeoverSituation;
  lastCountId: string | null;
  /** Quantité au registre par produit (vendable + réservé), en unités. */
  expected: Map<string, number>;
  /** Mouvement net par produit depuis le dernier comptage. */
  movements: Record<string, number>;
  incidents: string[];
  requests: { id: string; surprise: boolean }[];
}

/** Situation d'un emplacement au moment de sa prise en charge (lue sur le serveur, qui fait foi). */
export async function takeoverFacts(
  c: Client,
  clubId: string,
  locationId: string,
  actor: string,
  now: string,
): Promise<TakeoverFacts> {
  const last = (
    await c.query<{ id: string; counted_at: Date; counted_by: string }>(
      `SELECT id, counted_at, counted_by FROM club.stock_count WHERE club_id = $1 AND location_id = $2
          AND kind IN ('closing', 'opening', 'spot') ORDER BY counted_at DESC, id DESC LIMIT 1`,
      [clubId, locationId],
    )
  ).rows[0];
  const holder = (
    await c.query<{ taken_by: string }>(
      `SELECT taken_by FROM club.stock_takeover WHERE club_id = $1 AND location_id = $2 ORDER BY at DESC, id DESC LIMIT 1`,
      [clubId, locationId],
    )
  ).rows[0];
  const stock = await c.query<{ product_id: string; qty: number }>(
    `SELECT a.product_id, sum(b.balance)::int AS qty FROM club.account_balance b
       JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
      WHERE a.club_id = $1 AND a.location_id = $2 AND a.unit = 'unit' AND a.kind IN ('stock_free', 'stock_reserved')
      GROUP BY a.product_id HAVING sum(b.balance) > 0`,
    [clubId, locationId],
  );
  const unresolved = await c.query<{ product_id: string }>(
    `SELECT DISTINCT product_id FROM club.stock_variance WHERE club_id = $1 AND location_id = $2
        AND status = 'to_review' AND unit = 'unit'`,
    [clubId, locationId],
  );
  const since = last ? last.counted_at.toISOString() : null;
  const moves = since
    ? await c.query<{ product_id: string; qty: number; late: boolean }>(
        `SELECT a.product_id, sum(e.amount)::int AS qty, (t.occurred_at <= $3::timestamptz) AS late
           FROM club.ledger_entry e
           JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
           JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
          WHERE e.club_id = $1 AND a.location_id = $2 AND a.unit = 'unit' AND a.kind IN ('stock_free', 'stock_reserved')
            AND coalesce(t.source_table, '') <> 'stock_count'
            AND (t.occurred_at > $3::timestamptz OR t.recorded_at > $3::timestamptz + interval '1 minute')
          GROUP BY a.product_id, (t.occurred_at <= $3::timestamptz)`,
        [clubId, locationId, since],
      )
    : { rows: [] };
  const incidents = await c.query<{ id: string }>(
    'SELECT id FROM club.stock_incident WHERE club_id = $1 AND location_id = $2 AND takeover_id IS NULL',
    [clubId, locationId],
  );
  const requests = await c.query<{ id: string; surprise: boolean }>(
    'SELECT id, surprise FROM club.stock_check_request WHERE club_id = $1 AND location_id = $2 AND takeover_id IS NULL',
    [clubId, locationId],
  );
  const movements: Record<string, number> = {};
  for (const m of moves.rows)
    if (!m.late) movements[m.product_id] = (movements[m.product_id] ?? 0) + m.qty;
  return {
    situation: {
      now,
      actor,
      lastCount: last ? { at: last.counted_at.toISOString(), by: last.counted_by } : null,
      previousHolder: holder?.taken_by ?? last?.counted_by ?? null,
      products: stock.rows.map((r) => r.product_id),
      unresolved: unresolved.rows.map((r) => r.product_id),
      moved: moves.rows.filter((m) => !m.late).map((m) => m.product_id),
      late: moves.rows.filter((m) => m.late).map((m) => m.product_id),
      incident: incidents.rows.length > 0,
      ownerRequest: requests.rows.length > 0,
    },
    lastCountId: last?.id ?? null,
    expected: new Map(stock.rows.map((r) => [r.product_id, r.qty])),
    movements,
    incidents: incidents.rows.map((r) => r.id),
    requests: requests.rows,
  };
}

/** Nuit d'exploitation en cours, obligatoire pour une prise en charge. */
async function operatingNight(ctx: OpContext): Promise<string> {
  const r = await ctx.q<{ id: string }>(
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating' ORDER BY opened_at DESC LIMIT 1",
    [ctx.clubId],
  );
  return r[0]?.id ?? fail('VALIDATION', 'Aucune soirée en exploitation');
}

export async function stockTakeover(
  ctx: OpContext,
  p: Payload<'stock.takeover'>,
): Promise<HandlerResult> {
  await ctx.one(
    'SELECT 1 FROM club.stock_location WHERE club_id = $1 AND id = $2 AND active',
    [ctx.clubId, p.locationId],
    'Emplacement',
  );
  const nightId = await operatingNight(ctx);
  // Seul le responsable de l'emplacement (titulaire du poste du comptoir, ou affecté) prend son stock en charge.
  const holds = await holdsLocation(ctx, p.locationId);
  if (!holds) {
    await ctx.require('s59.compter_le_magasin', {
      nightId,
      assigned: await assignedTo(ctx, p.locationId),
    });
  }
  await ctx.ledger.lock(`takeover:${p.locationId}`);
  const mine = await ctx.q<{ id: string }>(
    `SELECT id FROM club.stock_takeover WHERE club_id = $1 AND night_id = $2 AND location_id = $3 AND taken_by = $4`,
    [ctx.clubId, nightId, p.locationId, ctx.actor],
  );
  if (mine.length > 0) fail('ALREADY_DONE', 'Stock déjà pris en charge pour cette soirée');
  // Reprises simultanées : un autre responsable encore titulaire de l'emplacement l'a déjà pris en charge.
  const other = await ctx.q<{ taken_by: string; name: string; holds: boolean }>(
    `SELECT t.taken_by, m.display_name AS name,
            EXISTS (SELECT 1 FROM club.stock_location l JOIN club.shift s ON s.club_id = l.club_id AND s.counter_id = l.counter_id
                     WHERE l.club_id = t.club_id AND l.id = t.location_id AND s.holder_member_id = t.taken_by
                       AND s.closed_at IS NULL) AS holds
       FROM club.stock_takeover t JOIN club.member m ON m.club_id = t.club_id AND m.id = t.taken_by
      WHERE t.club_id = $1 AND t.night_id = $2 AND t.location_id = $3 ORDER BY t.at DESC LIMIT 1`,
    [ctx.clubId, nightId, p.locationId],
  );
  if (other[0]?.holds)
    fail('ALREADY_DONE', `Stock déjà pris en charge par ${other[0].name} (relève à faire, D74)`);

  const rules = await takeoverRules(ctx.c, ctx.clubId, p.locationId, ctx.at);
  const facts = await takeoverFacts(ctx.c, ctx.clubId, p.locationId, ctx.actor, ctx.at);
  const plan: TakeoverPlan = takeoverPlan(rules, facts.situation);
  const counted = new Set((p.lines ?? []).map((l) => l.productId));
  const missing = plan.products.filter((x) => !counted.has(x));
  const openBottles = await ctx.q<{ id: string }>(
    "SELECT id FROM club.open_bottle WHERE club_id = $1 AND location_id = $2 AND status = 'open'",
    [ctx.clubId, p.locationId],
  );
  const measured = new Set((p.bottles ?? []).map((b) => b.bottleId));
  const bottlesMissing =
    plan.required === 'full' ? openBottles.filter((b) => !measured.has(b.id)).map((b) => b.id) : [];
  let status: 'confirmed' | 'counted' | 'to_verify' = counted.size > 0 ? 'counted' : 'confirmed';
  if (missing.length > 0 || bottlesMissing.length > 0) {
    // Hors ligne, le geste a eu lieu : la reprise est gardée « à vérifier » (aucune saisie perdue, D21).
    if (!ctx.env.capturedOffline)
      fail('VALIDATION', 'Contrôle exigé avant la reprise', {
        required: plan.required,
        reasons: plan.reasons.map((r) => r.label),
        missingProducts: missing.length,
        missingBottles: bottlesMissing.length,
      });
    status = 'to_verify';
  }

  // Comptage (exigé ou volontaire) : écarts au registre, rattachés sans arbitraire (D99, 3.3).
  let countId: string | null = null;
  let variances: { productId: string; qty: number }[] = [];
  if ((p.lines ?? []).length > 0) {
    countId =
      p.countId ?? fail('VALIDATION', 'Identifiant du comptage manquant', { field: 'countId' });
    const noMovement =
      Object.keys(facts.movements).length === 0 && facts.situation.late.length === 0;
    const lastNight = noMovement
      ? ((
          await ctx.q<{ night_id: string }>(
            `SELECT t.night_id FROM club.ledger_tx t
               JOIN club.ledger_entry e ON e.club_id = t.club_id AND e.tx_id = t.id
               JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
              WHERE t.club_id = $1 AND a.location_id = $2 AND t.night_id IS NOT NULL AND t.night_id <> $3
              ORDER BY t.occurred_at DESC, t.id DESC LIMIT 1`,
            [ctx.clubId, p.locationId, nightId],
          )
        )[0]?.night_id ?? null)
      : null;
    await ctx.c.query(
      `INSERT INTO club.stock_count (club_id, id, night_id, location_id, kind, counted_by, counted_at, operation_id)
       VALUES ($1, $2, $3, $4, 'opening', $5, $6, $7)`,
      [ctx.clubId, countId, nightId, p.locationId, ctx.actor, ctx.at, ctx.env.id],
    );
    ({ variances } = await applyCountLines(ctx, {
      countId,
      locationId: p.locationId,
      nightId,
      varianceNight: lastNight,
      attribution: lastNight ? 'previous_night' : 'undetermined',
      late: false,
      lines: p.lines ?? [],
    }));
  }
  for (const b of p.bottles ?? [])
    await bottleMeasure(ctx, {
      measureId: b.measureId,
      bottleId: b.bottleId,
      measuredMl: b.measuredMl,
    });
  const unverified: Record<string, number> = {};
  for (const [productId, qty] of facts.expected)
    if (!counted.has(productId)) unverified[productId] = qty;
  await ctx.c.query(
    `INSERT INTO club.stock_takeover (club_id, id, night_id, location_id, taken_by, previous_holder, mode, rules,
       last_count_id, last_count_at, required, reasons, counted, unverified, movements, anomaly, count_id, status, at,
       operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
    [
      ctx.clubId,
      p.takeoverId,
      nightId,
      p.locationId,
      ctx.actor,
      facts.situation.previousHolder,
      rules.mode,
      JSON.stringify(rules),
      facts.lastCountId,
      facts.situation.lastCount?.at ?? null,
      plan.required,
      JSON.stringify(plan.reasons),
      JSON.stringify([...counted]),
      JSON.stringify(unverified),
      JSON.stringify(facts.movements),
      p.anomaly ?? null,
      countId,
      status,
      ctx.at,
      ctx.env.id,
    ],
  );
  if (facts.incidents.length > 0)
    await ctx.c.query(
      'UPDATE club.stock_incident SET takeover_id = $3 WHERE club_id = $1 AND id = ANY($2::uuid[])',
      [ctx.clubId, facts.incidents, p.takeoverId],
    );
  if (facts.requests.length > 0)
    await ctx.c.query(
      'UPDATE club.stock_check_request SET takeover_id = $3 WHERE club_id = $1 AND id = ANY($2::uuid[])',
      [ctx.clubId, facts.requests.map((r) => r.id), p.takeoverId],
    );
  await ctx.audit(
    'stock.takeover',
    'stock_takeover',
    p.takeoverId,
    {
      mode: rules.mode,
      required: plan.required,
      status,
      counted: counted.size,
      variances: variances.length,
    },
    p.anomaly,
  );
  return {
    nightId,
    result: { status, required: plan.required, reasons: plan.reasons, variances },
  };
}

/** D99 : incident signalé sur un emplacement (ex. frigo resté ouvert pendant la fermeture). */
export async function stockIncident(
  ctx: OpContext,
  p: Payload<'stock.incident'>,
): Promise<HandlerResult> {
  const role = await ctx.role();
  if (role === null || role === 'waiter')
    if (!(await holdsLocation(ctx, p.locationId)))
      fail('RIGHT_DENIED', 'Seul un responsable signale un incident de stock');
  await ctx.one(
    'SELECT 1 FROM club.stock_location WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.locationId],
    'Emplacement',
  );
  await ctx.c.query(
    `INSERT INTO club.stock_incident (club_id, id, location_id, kind, note, reported_by, at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ctx.clubId, p.incidentId, p.locationId, p.kind, p.note, ctx.actor, ctx.at, ctx.env.id],
  );
  await ctx.audit('stock.incident', 'stock_incident', p.incidentId, { kind: p.kind }, p.note);
  return { nightId: null, result: {} };
}

/** D99 : contrôle demandé par le patron, éventuellement surprise (invisible des employés avant la reprise). */
export async function stockCheckRequest(
  ctx: OpContext,
  p: Payload<'stock.check_request'>,
): Promise<HandlerResult> {
  // D99 : contrôle demandé par le patron (Standard) ; contrôle surprise (Pro, S44), protégé côté serveur.
  if (p.surprise) await ctx.require('s44.declencher_un_controle_surprise', {});
  else {
    const role = await ctx.role();
    if (role !== 'owner' && role !== 'partner')
      fail('RIGHT_DENIED', 'Seul le patron demande un contrôle du stock');
  }
  for (const [i, loc] of p.locationIds.entries()) {
    await ctx.one(
      'SELECT 1 FROM club.stock_location WHERE club_id = $1 AND id = $2',
      [ctx.clubId, loc],
      'Emplacement',
    );
    const id =
      i === 0
        ? p.requestId
        : (await ctx.one<{ id: string }>('SELECT uuidv7() AS id', [], 'Identifiant')).id;
    await ctx.c.query(
      `INSERT INTO club.stock_check_request (club_id, id, location_id, surprise, note, requested_by, at, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [ctx.clubId, id, loc, p.surprise, p.note ?? null, ctx.actor, ctx.at, ctx.env.id],
    );
  }
  await ctx.audit('stock.check_request', 'stock_check_request', p.requestId, {
    locations: p.locationIds.length,
    surprise: p.surprise,
  });
  return { nightId: null, result: { locations: p.locationIds.length } };
}

/** Mode strict : procédure exceptionnelle (vendre ou approvisionner avant la reprise), autorisée et journalisée. */
export async function stockTakeoverBypass(
  ctx: OpContext,
  p: Payload<'stock.takeover_bypass'>,
): Promise<HandlerResult> {
  await ctx.one(
    'SELECT 1 FROM club.stock_location WHERE club_id = $1 AND id = $2 AND active',
    [ctx.clubId, p.locationId],
    'Emplacement',
  );
  const nightId = await operatingNight(ctx);
  const a = await checkAuthorization(
    ctx,
    's43.autoriser_une_ouverture_exceptionnelle',
    p.authorization ?? { mode: 'own', by: ctx.actor },
    { nightId },
  );
  await ctx.c.query(
    `INSERT INTO club.stock_takeover_bypass (club_id, id, night_id, location_id, reason, requested_by, authorized_by, at,
       operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [ctx.clubId, p.bypassId, nightId, p.locationId, p.reason, ctx.actor, a.by, ctx.at, ctx.env.id],
  );
  await ctx.audit(
    'stock.takeover_bypass',
    'stock_location',
    p.locationId,
    { authorizedBy: a.by },
    p.reason,
  );
  return { nightId, result: {} };
}

/**
 * Mode strict (C) : aucune vente ni approvisionnement d'un emplacement avant sa prise en charge, sauf procédure
 * exceptionnelle. Hors ligne, le service a eu lieu : il n'est pas refusé (le contrôle se fera à la reprise).
 */
export async function assertTakenOver(
  ctx: OpContext,
  locationId: string,
  nightId: string | null,
): Promise<void> {
  if (!nightId || ctx.env.capturedOffline) return;
  const mode = (await ruleAt(ctx.c, ctx.clubId, 'stock.takeover.mode', { locationId }, ctx.at))
    .value;
  if (mode !== 'strict') return;
  const ok = await ctx.q(
    `SELECT 1 FROM club.stock_takeover WHERE club_id = $1 AND night_id = $2 AND location_id = $3 AND status <> 'to_verify'
     UNION ALL
     SELECT 1 FROM club.stock_takeover_bypass WHERE club_id = $1 AND night_id = $2 AND location_id = $3 LIMIT 1`,
    [ctx.clubId, nightId, locationId],
  );
  if (ok.length === 0)
    fail(
      'VALIDATION',
      'Contrôle strict : prise en charge du stock à valider avant toute vente ou entrée',
      {
        locationId,
      },
    );
}
