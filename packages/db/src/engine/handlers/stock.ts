// Stock (D16, D17) : entrées valorisées, transferts en deux temps, inventaires ; tout écart est examiné.
import type { Payload } from '@noctis/domain';
import { packagedLine, receiptControl, splitValue } from '@noctis/domain';
import {
  canonicalSupplier,
  occasionalSupplier,
  recordInvoice,
  recordPayment,
  supplyAssigned,
  supplyRule,
} from './supply.ts';
import { assertTakenOver } from './takeover.ts';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import { ruleAt } from '../rules.ts';
import { checkAuthorization } from './authorization.ts';
import { writeRule } from './rules.ts';
import type { HandlerResult } from './types.ts';

/**
 * « Affecté » pour le stock : la personne a une affectation en cours sur CET emplacement (stock.assign).
 * Un gérant n'agit que sur les emplacements autorisés ; une affectation terminée ne laisse aucun droit.
 */
/** D74 : approvisionnement « simple » (le gérant affecté prélève et réceptionne) ou « double » (par défaut). */
export async function storeroomMode(ctx: OpContext): Promise<'simple' | 'dual'> {
  // D100 : règle de gestion « stock.supply_mode » (l'ancien réglage y a été repris par la migration 0048).
  const r = await ruleAt(ctx.c, ctx.clubId, 'stock.supply_mode', {}, ctx.at);
  return r.value === 'simple' ? 'simple' : 'dual';
}

/** 3.3 : mode du contrôle des restes (strict par défaut). */
export async function remainderMode(
  ctx: OpContext,
  locationId: string,
): Promise<'strict' | 'flexible'> {
  // D99 / D100 : contrôle tardif exceptionnel autorisé ou non, réglable jusqu'à l'emplacement.
  const r = await ruleAt(ctx.c, ctx.clubId, 'stock.takeover.late_check', { locationId }, ctx.at);
  return r.value === true ? 'flexible' : 'strict';
}

/** 3.3 : le patron (ou un associé) choisit le mode du contrôle des restes. */
export async function clubRemainderMode(
  ctx: OpContext,
  p: Payload<'club.remainder_mode'>,
): Promise<HandlerResult> {
  const role = await ctx.role();
  if (role !== 'owner' && role !== 'partner')
    fail('RIGHT_DENIED', 'Seul le patron règle le contrôle des restes');
  await writeRule(ctx, {
    id: p.settingId,
    key: 'stock.takeover.late_check',
    scope: 'club',
    scopeId: null,
    value: p.mode === 'flexible',
  });
  return { nightId: null, result: { mode: p.mode } };
}

/** D74 : le patron (ou un associé) choisit le mode d'approvisionnement de l'établissement. */
export async function clubStoreroomMode(
  ctx: OpContext,
  p: Payload<'club.storeroom_mode'>,
): Promise<HandlerResult> {
  const role = await ctx.role();
  if (role !== 'owner' && role !== 'partner')
    fail('RIGHT_DENIED', 'Seul le patron règle l’approvisionnement');
  await writeRule(ctx, {
    id: p.settingId,
    key: 'stock.supply_mode',
    scope: 'club',
    scopeId: null,
    value: p.mode,
  });
  return { nightId: null, result: { mode: p.mode } };
}

/**
 * D74, D81 : tenir la caisse d'un comptoir vaut affectation à ses rayons et frigos, le temps du poste ;
 * jamais au magasin central (sans comptoir) ni aux autres comptoirs. Un retrait explicite prime : une
 * affectation à cet emplacement terminée pendant le poste l'emporte jusqu'à la fin de ce poste.
 */
export async function holdsLocation(ctx: OpContext, locationId: string): Promise<boolean> {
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

export async function assignedTo(ctx: OpContext, locationId: string): Promise<boolean> {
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

/**
 * S30 / D17 / D101 : réception. Les acceptées entrent au disponible au coût du bon ; les abîmées, la quarantaine et
 * les articles à retourner vont au registre des dommages (quarantaine de l'emplacement), au même coût, jamais au
 * vendable ; les refusées ne rentrent pas. Les manquantes (facturées − reçues) restent sur le bon, sans mouvement.
 * La facture (dette) et le paiement éventuels sont des événements distincts, enregistrés dans la même opération.
 */
export async function stockReceive(
  ctx: OpContext,
  p: Payload<'stock.receive'>,
): Promise<HandlerResult> {
  const detailed = p.lines.some(
    (l) =>
      (l.damagedQty ?? 0) > 0 ||
      (l.toReturnQty ?? 0) > 0 ||
      (l.quarantineQty ?? 0) > 0 ||
      (l.refusedQty ?? 0) > 0 ||
      l.expectedQty !== undefined,
  );
  const assigned = (await assignedTo(ctx, p.locationId)) || (await ctx.missionCovers('storeroom'));
  await ctx.require(
    detailed ? 's30.receptionner_une_livraison' : 's57.enregistrer_une_entree_simple',
    { assigned },
  );
  await ctx.one(
    'SELECT 1 FROM club.stock_location WHERE club_id = $1 AND id = $2 AND active',
    [ctx.clubId, p.locationId],
    'Lieu',
  );
  const night = (
    await ctx.q<{ id: string }>(
      "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating' LIMIT 1",
      [ctx.clubId],
    )
  )[0]?.id;
  // D99 (mode strict) : aucun approvisionnement avant la prise en charge de l'emplacement.
  await assertTakenOver(ctx, p.locationId, night ?? null);

  // D101 : fournisseur, document, double contrôle (règles de gestion).
  let supplierId: string | null = null;
  if (p.supplierId) {
    const s = await canonicalSupplier(ctx, p.supplierId);
    if (!s.active) fail('VALIDATION', 'Fournisseur désactivé');
    supplierId = s.id;
  } else if ((await supplyRule(ctx, 'supply.supplier_required')) === true)
    fail('VALIDATION', 'Fournisseur du répertoire obligatoire', { field: 'supplierId' });
  else if (p.supplierName && (await supplyRule(ctx, 'supply.occasional_allowed')) !== true)
    fail('VALIDATION', 'Fournisseurs occasionnels non autorisés : choisir une fiche du répertoire');
  const documentKind = p.documentKind ?? (p.invoice ? p.invoice.docKind : null);
  if (
    (documentKind === null || documentKind === 'none') &&
    p.supplierId !== undefined &&
    (await supplyRule(ctx, 'supply.no_document_allowed')) !== true
  )
    fail('VALIDATION', 'Document obligatoire (facture, bon ou reçu)');
  let checkedBy: string | null = null;
  if ((await supplyRule(ctx, 'supply.dual_check', p.locationId)) === true) {
    const check =
      p.check ??
      fail('VALIDATION', 'Double contrôle : une seconde personne confirme les quantités');
    const a = await checkAuthorization(ctx, 's30.receptionner_une_livraison', check, {
      ...(night ? { nightId: night } : {}),
    });
    if (a.by === ctx.actor) fail('VALIDATION', 'Double contrôle : deux personnes distinctes');
    checkedBy = a.by;
  }
  const costRequired = (await supplyRule(ctx, 'supply.cost_required')) === true;

  const seen = new Set<string>();
  for (const l of p.lines) {
    if (seen.has(l.productId))
      fail('VALIDATION', 'Un produit par ligne de réception', { productId: l.productId });
    seen.add(l.productId);
  }
  type Prepared = {
    l: (typeof p.lines)[number];
    received: number;
    packUnits: number | null;
    total: number;
    unitCost: number;
    pending: boolean;
  };
  const prepared: Prepared[] = [];
  for (const l of p.lines) {
    const received =
      l.qty +
      (l.damagedQty ?? 0) +
      (l.quarantineQty ?? 0) +
      (l.toReturnQty ?? 0) +
      (l.refusedQty ?? 0);
    if (received === 0)
      fail('VALIDATION', 'Ligne vide : indiquer au moins une quantité livrée', {
        productId: l.productId,
      });
    let packUnits: number | null = null;
    if (l.packagingId) {
      const pk = await ctx.one<{ product_id: string; units: number }>(
        'SELECT product_id, units FROM club.packaging WHERE club_id = $1 AND id = $2',
        [ctx.clubId, l.packagingId],
        'Conditionnement',
      );
      if (pk.product_id !== l.productId)
        fail('VALIDATION', 'Conditionnement d’un autre produit', { productId: l.productId });
      packUnits = pk.units;
      if ((l.packQty ?? 0) * pk.units + (l.looseQty ?? 0) !== received)
        fail('VALIDATION', 'Conditionnements et unités ne correspondent pas aux quantités reçues', {
          productId: l.productId,
          units: (l.packQty ?? 0) * pk.units + (l.looseQty ?? 0),
          received,
        });
    } else if (l.packQty !== undefined || l.packPriceFg !== undefined)
      fail('VALIDATION', 'Conditionnement à préciser', { productId: l.productId });
    let total: number;
    let pending = false;
    if (l.packPriceFg !== undefined && packUnits !== null)
      total = packagedLine({
        packQty: l.packQty ?? 0,
        packUnits,
        packPriceFg: l.packPriceFg,
        looseQty: l.looseQty ?? 0,
        ...(l.unitCostFg !== undefined ? { unitPriceFg: l.unitCostFg } : {}),
      }).totalFg;
    else if (l.unitCostFg !== undefined) total = l.unitCostFg * received;
    else {
      if (costRequired) fail('VALIDATION', 'Prix d’achat obligatoire', { productId: l.productId });
      // D101 « à compléter » : dernier coût connu (sinon 0), marqué ; la dette réelle est celle de la facture.
      const last = await ctx.q<{ c: string }>(
        `SELECT rl.unit_cost_fg AS c FROM club.stock_receipt_line rl JOIN club.stock_receipt r
            ON r.club_id = rl.club_id AND r.id = rl.receipt_id
          WHERE rl.club_id = $1 AND rl.product_id = $2 AND NOT rl.cost_pending ORDER BY r.at DESC LIMIT 1`,
        [ctx.clubId, l.productId],
      );
      total = Number(last[0]?.c ?? 0) * received;
      pending = true;
    }
    prepared.push({
      l,
      received,
      packUnits,
      total,
      unitCost: Math.round(total / received),
      pending,
    });
  }

  let total = 0;
  const damages: {
    productId: string;
    cause: 'damaged' | 'to_return' | 'quarantine';
    qty: number;
    value: number;
    tx: string;
  }[] = [];
  for (const x of prepared) {
    const l = x.l;
    const ext = await ctx.ledger.account('stock_external', {}, l.productId);
    const free = await ctx.ledger.account('stock_free', { location: p.locationId }, l.productId);
    const quarantine = await ctx.ledger.account(
      'stock_quarantine',
      { location: p.locationId },
      l.productId,
    );
    await ctx.ledger.lock(ext, free, quarantine);
    const qtys = [
      l.qty,
      l.damagedQty ?? 0,
      l.toReturnQty ?? 0,
      l.quarantineQty ?? 0,
      l.refusedQty ?? 0,
    ];
    // Valeur exacte par part : la somme reste le montant de la ligne (les refusées ne rentrent pas).
    const values = splitValue(x.total, qtys);
    const causes = [null, 'damaged', 'to_return', 'quarantine'] as const;
    const parts = causes.map((cause, i): [string, number, number, (typeof causes)[number]] => [
      cause ? quarantine : free,
      qtys[i] ?? 0,
      values[i] ?? 0,
      cause,
    ]);
    for (const [account, q, value, cause] of parts) {
      if (q === 0) continue;
      total += value;
      const tx = await ctx.ledger.post(
        cause ? 'stock_damaged' : 'stock_receipt',
        {
          nightId: night ?? null,
          occurredAt: ctx.at,
          operationId: ctx.env.id,
          source: ['stock_receipt', p.receiptId],
        },
        [
          { account: ext, amount: -q, valueFg: -value },
          { account, amount: q, valueFg: value },
        ],
      );
      if (cause) damages.push({ productId: l.productId, cause, qty: q, value, tx });
    }
  }
  // Fournisseur occasionnel désigné par son nom seul : fiche créée si une dette ou un paiement doit le désigner.
  if (!supplierId && p.supplierName && (p.invoice || p.payment))
    supplierId = await occasionalSupplier(ctx, p.supplierName);
  if ((p.invoice || p.payment) && !supplierId)
    fail('VALIDATION', 'Fournisseur à préciser pour une facture ou un paiement');
  await ctx.c.query(
    `INSERT INTO club.stock_receipt (club_id, id, location_id, night_id, supplier_name, reference, note, received_by, at,
       value_fg, operation_id, supplier_id, document_kind, checked_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      ctx.clubId,
      p.receiptId,
      p.locationId,
      night ?? null,
      p.supplierName ?? null,
      p.reference ?? null,
      p.note ?? null,
      ctx.actor,
      ctx.at,
      total,
      ctx.env.id,
      supplierId,
      documentKind,
      checkedBy,
    ],
  );
  let no = 0;
  for (const x of prepared) {
    const l = x.l;
    await ctx.c.query(
      `INSERT INTO club.stock_receipt_line (club_id, receipt_id, line_no, product_id, qty_expected, qty_delivered,
         qty_accepted, qty_damaged, qty_to_return, unit_cost_fg, packaging_id, pack_qty, pack_units, qty_refused,
         qty_quarantine, line_total_fg, cost_pending)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        ctx.clubId,
        p.receiptId,
        ++no,
        l.productId,
        l.expectedQty ?? null,
        x.received,
        l.qty,
        l.damagedQty ?? 0,
        l.toReturnQty ?? 0,
        x.unitCost,
        l.packagingId ?? null,
        l.packQty ?? null,
        x.packUnits,
        l.refusedQty ?? 0,
        l.quarantineQty ?? 0,
        x.total,
        x.pending,
      ],
    );
  }
  for (const d of damages)
    await ctx.c.query(
      `INSERT INTO club.damage_record (club_id, location_id, product_id, night_id, source, source_id, cause, qty, value_fg,
         recorded_by, at, ledger_tx_id, operation_id) VALUES ($1, $2, $3, $4, 'receipt', $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        ctx.clubId,
        p.locationId,
        d.productId,
        night ?? null,
        p.receiptId,
        d.cause,
        d.qty,
        d.value,
        ctx.actor,
        ctx.at,
        d.tx,
        ctx.env.id,
      ],
    );
  // D101 : la dette (facture) et le paiement sont des événements distincts de l'entrée en stock.
  const paidNow = p.payment ? p.payment.sources.reduce((a, s) => a + s.amountFg, 0) : 0;
  if (p.invoice && supplierId) {
    await ctx.require('d101.enregistrer_une_facture_fournisseur', {
      assigned: await supplyAssigned(ctx),
    });
    await recordInvoice(ctx, {
      ...p.invoice,
      supplierId,
      receiptId: p.receiptId,
      paidNowFg: paidNow,
    });
  }
  let dueFg: number | null = null;
  if (p.payment && supplierId)
    dueFg = (
      await recordPayment(ctx, {
        ...p.payment,
        supplierId,
        ...(p.invoice ? { invoiceId: p.invoice.invoiceId } : {}),
      })
    ).dueFg;
  const control = prepared.map((x) =>
    receiptControl({
      ...(x.l.expectedQty !== undefined ? { invoiced: x.l.expectedQty } : {}),
      accepted: x.l.qty,
      damaged: x.l.damagedQty ?? 0,
      quarantine: x.l.quarantineQty ?? 0,
      toReturn: x.l.toReturnQty ?? 0,
      refused: x.l.refusedQty ?? 0,
    }),
  );
  return {
    ...(night ? { nightId: night } : {}),
    result: {
      receiptId: p.receiptId,
      valueFg: total,
      accepted: p.lines.reduce((a, l) => a + l.qty, 0),
      damaged: damages.reduce((a, d) => a + d.qty, 0),
      missing: control.reduce((a, c) => a + c.missing, 0),
      toRegularize: control.reduce((a, c) => a + c.toRegularize, 0),
      costPending: prepared.some((x) => x.pending),
      ...(supplierId ? { supplierId } : {}),
      ...(dueFg !== null ? { dueFg } : {}),
    },
  };
}

/**
 * 3.3 : recomptage après une erreur de saisie. Le comptage initial n'est jamais modifié : un comptage « recount »
 * lui est rattaché, et seule la différence avec la dernière saisie passe au registre, sur la même soirée et la même
 * attribution que l'écart d'origine. Si les écarts du produit se compensent, ils sont soldés ensemble.
 */
export async function stockRecount(
  ctx: OpContext,
  p: Payload<'stock.recount'>,
): Promise<HandlerResult> {
  const orig = await ctx.one<{
    night_id: string | null;
    location_id: string;
    kind: string;
    counted_by: string;
  }>(
    'SELECT night_id, location_id, kind, counted_by FROM club.stock_count WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.countId],
    'Comptage',
  );
  if (orig.kind === 'recount') fail('VALIDATION', 'Recompter à partir du comptage initial');
  await ctx.require('s59.compter_le_magasin', {
    assigned:
      (await assignedTo(ctx, orig.location_id)) || (await holdsLocation(ctx, orig.location_id)),
  });
  const a = await checkAuthorization(
    ctx,
    's44.examiner_les_ecarts_de_stock',
    p.authorization ?? { mode: 'own', by: ctx.actor },
    orig.night_id ? { nightId: orig.night_id } : {},
  );
  if (a.by === orig.counted_by)
    fail('SAME_PERSON', 'Le recomptage est autorisé par une autre personne que celle qui a compté');
  await ctx.c.query(
    `INSERT INTO club.stock_count (club_id, id, night_id, location_id, kind, counted_by, counted_at, operation_id,
       recount_of, recount_reason, authorized_by)
     VALUES ($1, $2, $3, $4, 'recount', $5, $6, $7, $8, $9, $10)`,
    [
      ctx.clubId,
      p.recountId,
      orig.night_id,
      orig.location_id,
      ctx.actor,
      ctx.at,
      ctx.env.id,
      p.countId,
      p.reason,
      a.by,
    ],
  );
  const out: { productId: string; delta: number }[] = [];
  for (const l of p.lines) {
    const last = await ctx.q<{ counted_qty: number }>(
      `SELECT l.counted_qty FROM club.stock_count_line l JOIN club.stock_count c ON c.club_id = l.club_id AND c.id = l.count_id
        WHERE l.club_id = $1 AND (c.id = $2 OR c.recount_of = $2) AND c.id <> $4 AND l.product_id = $3
        ORDER BY c.counted_at DESC, c.id DESC LIMIT 1`,
      [ctx.clubId, p.countId, l.productId, p.recountId],
    );
    const before = last[0]?.counted_qty;
    if (before === undefined)
      return fail('VALIDATION', 'Produit absent du comptage initial', { productId: l.productId });
    const delta = l.countedQty - before;
    await ctx.c.query(
      `INSERT INTO club.stock_count_line (club_id, count_id, product_id, expected_qty, counted_qty)
       VALUES ($1, $2, $3, $4, $5)`,
      [ctx.clubId, p.recountId, l.productId, before, l.countedQty],
    );
    out.push({ productId: l.productId, delta });
    if (delta === 0) continue;
    const ov = await ctx.q<{ night_id: string | null; attribution: string | null }>(
      `SELECT night_id, attribution FROM club.stock_variance WHERE club_id = $1 AND source_id = $2 AND product_id = $3
        ORDER BY created_at LIMIT 1`,
      [ctx.clubId, p.countId, l.productId],
    );
    const vNight = ov[0] ? ov[0].night_id : orig.night_id;
    const attribution =
      ov[0]?.attribution ?? (orig.kind === 'opening' ? 'undetermined' : 'current_night');
    const free = await ctx.ledger.account(
      'stock_free',
      { location: orig.location_id },
      l.productId,
    );
    const unexplained = await ctx.ledger.account(
      'stock_unexplained',
      { location: orig.location_id },
      l.productId,
    );
    await ctx.ledger.lock(free, unexplained);
    const f = await ctx.ledger.balance(free);
    let entries;
    let value: number;
    if (delta < 0) {
      if (f.qty < -delta)
        fail(
          'STOCK_INSUFFICIENT',
          'Le stock a déjà bougé : recompter physiquement (comptage ponctuel)',
          {
            available: f.qty,
          },
        );
      const m = await ctx.ledger.moveStock(free, unexplained, -delta);
      entries = m.entries;
      value = -m.valueFg;
    } else {
      const unit = f.qty > 0 ? Math.floor(f.valueFg / f.qty) : 0;
      value = unit * delta;
      entries = [
        { account: unexplained, amount: -delta, valueFg: -value },
        { account: free, amount: delta, valueFg: value },
      ];
    }
    const tx = await ctx.ledger.post(
      'stock_recount',
      {
        nightId: vNight,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['stock_count', p.recountId],
      },
      entries,
    );
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id,
         ledger_tx_id, attribution)
       VALUES ($1, $2, $3, $4, $5, $6, 'recount', $7, $8, $9)`,
      [
        ctx.clubId,
        vNight,
        orig.location_id,
        l.productId,
        delta,
        value,
        p.recountId,
        tx,
        attribution,
      ],
    );
    // Les écarts du produit se compensent : erreur de saisie, soldée avec le motif et l'accord.
    const ids = await ctx.q<{ id: string; qty: number; status: string }>(
      `SELECT v.id, v.qty, v.status FROM club.stock_variance v WHERE v.club_id = $1 AND v.product_id = $3
          AND v.source_id IN (SELECT id FROM club.stock_count WHERE club_id = $1 AND (id = $2 OR recount_of = $2))`,
      [ctx.clubId, p.countId, l.productId],
    );
    if (ids.reduce((x, v) => x + v.qty, 0) === 0)
      await ctx.c.query(
        `UPDATE club.stock_variance SET status = 'explained', explanation = $3, reviewed_by = $4, reviewed_at = $5
          WHERE club_id = $1 AND id = ANY($2::uuid[]) AND status = 'to_review'`,
        [
          ctx.clubId,
          ids.map((v) => v.id),
          `Erreur de saisie corrigée par recomptage : ${p.reason}`,
          a.by,
          ctx.at,
        ],
      );
  }
  await ctx.audit(
    'stock.recount',
    'stock_count',
    p.countId,
    { recountId: p.recountId, lines: out },
    p.reason,
  );
  return { ...(orig.night_id ? { nightId: orig.night_id } : {}), result: { lines: out } };
}

/** S28 : rapprochement d'un excédent et d'un manquant opposés ; les deux écarts sont soldés ensemble. */
export async function stockVarianceMatch(
  ctx: OpContext,
  p: Payload<'stock.variance_match'>,
): Promise<HandlerResult> {
  const rows = await ctx.q<{
    id: string;
    night_id: string | null;
    location_id: string;
    product_id: string;
    qty: number;
    status: string;
  }>(
    `SELECT id, night_id, location_id, product_id, qty, status FROM club.stock_variance
      WHERE club_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE`,
    [ctx.clubId, [p.plusVarianceId, p.minusVarianceId]],
  );
  const plus = rows.find((r) => r.id === p.plusVarianceId);
  const minus = rows.find((r) => r.id === p.minusVarianceId);
  if (!plus || !minus) return fail('NOT_FOUND', 'Écart introuvable');
  if (plus.status !== 'to_review' || minus.status !== 'to_review')
    fail('ALREADY_DONE', 'Écart déjà examiné');
  if (plus.qty <= 0 || minus.qty >= 0) fail('VALIDATION', 'Un excédent et un manquant sont requis');
  if (plus.product_id !== minus.product_id)
    fail('VALIDATION', 'Les deux écarts portent sur des produits différents');
  if (plus.location_id === minus.location_id)
    fail('VALIDATION', 'Les deux écarts sont au même emplacement');
  if (plus.qty !== -minus.qty)
    fail(
      'VALIDATION',
      'Quantités différentes : le rapprochement porte sur des écarts opposés égaux',
      {
        plus: plus.qty,
        minus: minus.qty,
      },
    );
  const nightId = plus.night_id ?? minus.night_id ?? undefined;
  const a = await checkAuthorization(
    ctx,
    's28.valider_un_rapprochement',
    p.authorization ?? { mode: 'own', by: ctx.actor },
    nightId ? { nightId } : {},
  );
  // Le manquant de B (compte « inexpliqué » de B) et l'excédent de A (sorti du « inexpliqué » de A) se soldent.
  const fromB = await ctx.ledger.account(
    'stock_unexplained',
    { location: minus.location_id },
    plus.product_id,
  );
  const toA = await ctx.ledger.account(
    'stock_unexplained',
    { location: plus.location_id },
    plus.product_id,
  );
  const m = await ctx.ledger.moveStock(fromB, toA, plus.qty);
  const tx = await ctx.ledger.post(
    'stock_match',
    {
      nightId: nightId ?? null,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['stock_match', p.matchId],
    },
    m.entries,
  );
  await ctx.c.query(
    `INSERT INTO club.stock_match (club_id, id, product_id, plus_variance_id, minus_variance_id, qty, reason, validated_by,
       authorized_by, at, ledger_tx_id, operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      ctx.clubId,
      p.matchId,
      plus.product_id,
      plus.id,
      minus.id,
      plus.qty,
      p.reason,
      ctx.actor,
      a.by,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  await ctx.c.query(
    `UPDATE club.stock_variance SET status = 'explained', explanation = $3, reviewed_by = $4, reviewed_at = $5
      WHERE club_id = $1 AND id = ANY($2::uuid[])`,
    [ctx.clubId, [plus.id, minus.id], `Rapprochement : ${p.reason}`, ctx.actor, ctx.at],
  );
  await ctx.audit(
    'stock.variance_match',
    'stock_variance',
    plus.id,
    { minus: minus.id, qty: plus.qty },
    p.reason,
  );
  return { ...(nightId ? { nightId } : {}), result: { qty: plus.qty } };
}

/**
 * S30 : décision sur un dommage, par une personne habilitée (S44), motif obligatoire. Retour au fournisseur : les
 * articles quittent l'établissement (avoir attendu, suivi fournisseur en Pro). Perte définitive : compte de perte
 * de la cause, au coût figé. Une décision ne dépasse jamais le reste du constat.
 */
export async function damageDecide(
  ctx: OpContext,
  p: Payload<'damage.decide'>,
): Promise<HandlerResult> {
  const d = await ctx.one<{
    id: string;
    location_id: string;
    product_id: string;
    night_id: string | null;
    qty: number;
    value_fg: number;
    cause: string;
  }>(
    'SELECT id, location_id, product_id, night_id, qty, value_fg, cause FROM club.damage_record WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.damageId],
    'Dommage',
  );
  await ctx.require('s44.examiner_les_ecarts_de_stock', {
    assigned: await assignedTo(ctx, d.location_id),
  });
  const done = await ctx.one<{ q: number }>(
    'SELECT coalesce(sum(qty), 0)::int AS q FROM club.damage_decision WHERE club_id = $1 AND damage_id = $2',
    [ctx.clubId, d.id],
    'Décisions',
  );
  const left = d.qty - done.q;
  if (left <= 0) fail('ALREADY_DONE', 'Dommage déjà traité');
  if (p.qty > left) fail('VALIDATION', `Quantité supérieure au reste (${String(left)})`, { left });
  const quarantine = await ctx.ledger.account(
    'stock_quarantine',
    { location: d.location_id },
    d.product_id,
  );
  if (p.decision === 'released' && d.cause !== 'quarantine')
    fail('VALIDATION', 'Seule une marchandise en quarantaine est remise en vente');
  const target =
    p.decision === 'released'
      ? await ctx.ledger.account('stock_free', { location: d.location_id }, d.product_id)
      : p.decision === 'returned'
        ? await ctx.ledger.account('stock_external', {}, d.product_id)
        : await ctx.ledger.account(
            'stock_loss',
            { night: d.night_id ?? undefined, ref: 'damaged' },
            d.product_id,
          );
  // Coût figé du constat (D17), réparti au prorata entier : la dernière décision solde la valeur restante.
  const spent = await ctx.one<{ v: number }>(
    'SELECT coalesce(sum(value_fg), 0)::bigint AS v FROM club.damage_decision WHERE club_id = $1 AND damage_id = $2',
    [ctx.clubId, d.id],
    'Valeur',
  );
  const value = p.qty === left ? d.value_fg - spent.v : Math.floor((d.value_fg * p.qty) / d.qty);
  await ctx.ledger.lock(quarantine, target);
  if ((await ctx.ledger.balance(quarantine)).qty < p.qty)
    fail('STOCK_INSUFFICIENT', 'Quantité absente de la quarantaine de cet emplacement');
  const tx = await ctx.ledger.post(
    p.decision === 'released'
      ? 'stock_quarantine_release'
      : p.decision === 'returned'
        ? 'stock_supplier_return'
        : 'stock_write_off',
    {
      nightId: d.night_id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['damage_decision', p.decisionId],
    },
    [
      { account: quarantine, amount: -p.qty, valueFg: -value },
      { account: target, amount: p.qty, valueFg: value },
    ],
  );
  await ctx.c.query(
    `INSERT INTO club.damage_decision (club_id, id, damage_id, decision, qty, value_fg, reason, reference, decided_by, at,
       ledger_tx_id, operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      ctx.clubId,
      p.decisionId,
      d.id,
      p.decision,
      p.qty,
      value,
      p.reason,
      p.reference ?? null,
      ctx.actor,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  await ctx.audit(
    'damage.decide',
    'damage_record',
    d.id,
    { decision: p.decision, qty: p.qty },
    p.reason,
  );
  return {
    ...(d.night_id ? { nightId: d.night_id } : {}),
    result: { left: left - p.qty, valueFg: value },
  };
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
  await assertTakenOver(ctx, t.to_location_id, t.night_id);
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
  // S33 / S43 : contrôle des restes à la reprise, avant tout nouveau mouvement de l'emplacement. L'écart revient à la
  // dernière soirée qui a mouvementé cet emplacement (jamais choisie arbitrairement) ; sans elle, il reste
  // « indéterminé ». Mode flexible (choix du patron) : contrôle tardif exceptionnel, motivé, avec reconstitution des
  // mouvements de la soirée ; son écart reste indéterminé (on ne peut plus séparer hier d'aujourd'hui).
  let varianceNight = nightId;
  let attribution: 'previous_night' | 'current_night' | 'undetermined' = 'current_night';
  let late = false;
  if (p.kind !== 'opening' && p.lateReason !== undefined)
    fail('VALIDATION', 'Motif de retard : réservé au contrôle des restes', { field: 'lateReason' });
  if (p.kind === 'opening') {
    if (!nightId) return fail('VALIDATION', 'Contrôle des restes : aucune soirée ouverte');
    const done = await ctx.q<{ x: number }>(
      "SELECT 1 AS x FROM club.stock_count WHERE club_id = $1 AND night_id = $2 AND location_id = $3 AND kind = 'opening' LIMIT 1",
      [ctx.clubId, nightId, p.locationId],
    );
    if (done.length > 0) fail('ALREADY_DONE', 'Restes déjà contrôlés pour cette soirée');
    const moved = await ctx.q<{ x: number }>(
      `SELECT 1 AS x FROM club.ledger_tx t
         JOIN club.ledger_entry e ON e.club_id = t.club_id AND e.tx_id = t.id
         JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
        WHERE t.club_id = $1 AND t.night_id = $2 AND a.location_id = $3 LIMIT 1`,
      [ctx.clubId, nightId, p.locationId],
    );
    if (moved.length > 0) {
      if ((await remainderMode(ctx, p.locationId)) === 'strict')
        fail(
          'VALIDATION',
          'Contrôle des restes à faire avant tout nouveau mouvement de cet emplacement',
          { field: 'kind' },
        );
      if (p.lateReason === undefined)
        fail('VALIDATION', 'Contrôle tardif : motif obligatoire', { field: 'lateReason' });
      late = true;
      attribution = 'undetermined';
    } else {
      if (p.lateReason !== undefined)
        fail('VALIDATION', 'Aucun mouvement : le contrôle n’est pas tardif', {
          field: 'lateReason',
        });
      const last = await ctx.q<{ night_id: string }>(
        `SELECT t.night_id FROM club.ledger_tx t
           JOIN club.ledger_entry e ON e.club_id = t.club_id AND e.tx_id = t.id
           JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
          WHERE t.club_id = $1 AND a.location_id = $2 AND t.night_id IS NOT NULL AND t.night_id <> $3
          ORDER BY t.occurred_at DESC, t.id DESC LIMIT 1`,
        [ctx.clubId, p.locationId, nightId],
      );
      varianceNight = last[0]?.night_id ?? null;
      attribution = varianceNight ? 'previous_night' : 'undetermined';
    }
  }
  await ctx.c.query(
    `INSERT INTO club.stock_count (club_id, id, night_id, location_id, kind, counted_by, counted_at, operation_id, handover_id,
       late_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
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
      p.lateReason ?? null,
    ],
  );
  const { variances, damaged } = await applyCountLines(ctx, {
    countId: p.countId,
    locationId: p.locationId,
    nightId,
    varianceNight,
    attribution,
    late,
    lines: p.lines,
  });
  return { nightId, result: { variances, damaged } };
}

/** Lignes d'un comptage : écarts au registre (jamais imputés) et unités endommagées vers la quarantaine. */
export async function applyCountLines(
  ctx: OpContext,
  a: {
    countId: string;
    locationId: string;
    nightId: string | null;
    varianceNight: string | null;
    attribution: 'previous_night' | 'current_night' | 'undetermined';
    late: boolean;
    lines: Payload<'stock.count'>['lines'];
  },
): Promise<{
  variances: { productId: string; qty: number }[];
  damaged: { productId: string; qty: number }[];
}> {
  const variances: { productId: string; qty: number }[] = [];
  const damaged: { productId: string; qty: number }[] = [];
  for (const l of a.lines) {
    const dmg = l.damagedQty ?? 0;
    if (dmg > l.countedQty) fail('VALIDATION', 'Endommagées supérieures au compté');
    const free = await ctx.ledger.account('stock_free', { location: a.locationId }, l.productId);
    const reserved = await ctx.ledger.account(
      'stock_reserved',
      { location: a.locationId },
      l.productId,
    );
    const unexplained = await ctx.ledger.account(
      'stock_unexplained',
      { location: a.locationId },
      l.productId,
    );
    await ctx.ledger.lock(free, reserved, unexplained);
    const f = await ctx.ledger.balance(free);
    const r = await ctx.ledger.balance(reserved);
    const expected = f.qty + r.qty;
    // Contrôle tardif : reconstitution du mouvement net de la soirée en cours avant le constat.
    const movedQty = a.late
      ? ((
          await ctx.q<{ s: number }>(
            `SELECT coalesce(sum(e.amount), 0)::int AS s FROM club.ledger_entry e
               JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
              WHERE e.club_id = $1 AND e.account_id = ANY($2::uuid[]) AND t.night_id = $3`,
            [ctx.clubId, [free, reserved], a.nightId],
          )
        )[0]?.s ?? 0)
      : null;
    await ctx.c.query(
      `INSERT INTO club.stock_count_line (club_id, count_id, product_id, expected_qty, counted_qty, damaged_qty, note, moved_qty)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [ctx.clubId, a.countId, l.productId, expected, l.countedQty, dmg, l.note ?? null, movedQty],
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
          nightId: a.varianceNight,
          occurredAt: ctx.at,
          operationId: ctx.env.id,
          source: ['stock_count', a.countId],
        },
        m.entries,
      );
    } else if (adjust > 0) {
      const unit = f.qty > 0 ? Math.floor(f.valueFg / f.qty) : 0;
      value = unit * adjust;
      tx = await ctx.ledger.post(
        'stock_count_variance',
        {
          nightId: a.varianceNight,
          occurredAt: ctx.at,
          operationId: ctx.env.id,
          source: ['stock_count', a.countId],
        },
        [
          { account: unexplained, amount: -adjust, valueFg: -value },
          { account: free, amount: adjust, valueFg: value },
        ],
      );
    }
    await ctx.c.query(
      `INSERT INTO club.stock_variance (club_id, night_id, location_id, product_id, qty, value_fg, source, source_id, ledger_tx_id,
         attribution)
       VALUES ($1, $2, $3, $4, $5, $6, 'count', $7, $8, $9)`,
      [
        ctx.clubId,
        a.varianceNight,
        a.locationId,
        l.productId,
        diff,
        value,
        a.countId,
        tx,
        a.attribution,
      ],
    );
    variances.push({ productId: l.productId, qty: diff });
  }
  // D74 / S30 : les unités endommagées constatées quittent le disponible vers la quarantaine (registre des dommages).
  for (const d of damaged) {
    const free = await ctx.ledger.account('stock_free', { location: a.locationId }, d.productId);
    const quarantine = await ctx.ledger.account(
      'stock_quarantine',
      { location: a.locationId },
      d.productId,
    );
    await ctx.ledger.lock(free, quarantine);
    const qtyFree = (await ctx.ledger.balance(free)).qty;
    const q = Math.min(d.qty, qtyFree);
    if (q <= 0) continue;
    const m = await ctx.ledger.moveStock(free, quarantine, q);
    const tx = await ctx.ledger.post(
      'stock_damaged',
      {
        nightId: a.nightId,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['stock_count', a.countId],
      },
      m.entries,
    );
    // Registre des dommages (S30) : constat daté, au coût figé de la sortie du disponible.
    await ctx.c.query(
      `INSERT INTO club.damage_record (club_id, location_id, product_id, night_id, source, source_id, cause, qty, value_fg,
         recorded_by, at, ledger_tx_id, operation_id) VALUES ($1, $2, $3, $4, 'count', $5, 'damaged', $6, $7, $8, $9, $10, $11)`,
      [
        ctx.clubId,
        a.locationId,
        d.productId,
        a.nightId ?? null,
        a.countId,
        q,
        m.valueFg,
        ctx.actor,
        ctx.at,
        tx,
        ctx.env.id,
      ],
    );
  }
  return { variances, damaged };
}
