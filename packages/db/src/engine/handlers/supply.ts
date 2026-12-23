// D101 : fournisseurs et approvisionnements (Standard). Trois événements distincts : la réception crée le stock
// (stock.ts), la facture crée la dette (`purchases` / `supplier_payable`), le paiement l'éteint (`supplier_payable` /
// provenance). Une facture tardive ne crée aucune entrée en stock ; une dette ne bouge que par une écriture nommée.
import {
  invoiceDue,
  referenceKey,
  supplierNameKey,
  type Authorization,
  type Payload,
} from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import { ruleAt } from '../rules.ts';
import { checkAuthorization } from './authorization.ts';
import type { HandlerResult } from './types.ts';

const MANAGE = 'd101.gerer_les_fournisseurs';
const RECORD = 'd101.enregistrer_une_facture_fournisseur';
const PAY = 'd101.regler_un_fournisseur';
const REGULARIZE = 'd101.regulariser_une_facture_fournisseur';
const ABOVE_CAP = 'd101.valider_un_achat_au_dela_du_plafond';

export const supplyRule = async (ctx: OpContext, key: string, locationId?: string) =>
  (await ruleAt(ctx.c, ctx.clubId, key, locationId ? { locationId } : {}, ctx.at)).value;

/** « Affecté » pour les achats : une affectation de stock en cours, ou la mission magasin. */
export async function supplyAssigned(ctx: OpContext): Promise<boolean> {
  const r = await ctx.q(
    `SELECT 1 FROM club.stock_assignment WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz
        AND (ended_at IS NULL OR ended_at > $3::timestamptz) LIMIT 1`,
    [ctx.clubId, ctx.actor, ctx.at],
  );
  return r.length > 0 || (await ctx.missionCovers('storeroom'));
}

const operatingNight = async (ctx: OpContext): Promise<string | null> =>
  (
    await ctx.q<{ id: string }>(
      "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating' ORDER BY opened_at DESC LIMIT 1",
      [ctx.clubId],
    )
  )[0]?.id ?? null;

/** Fiche de référence (une fiche fusionnée renvoie à la première ; son identifiant reste valide, D12). */
export async function canonicalSupplier(
  ctx: OpContext,
  supplierId: string,
): Promise<{ id: string; name: string; active: boolean; occasional: boolean }> {
  const s = await ctx.one<{ id: string; merged_into: string | null }>(
    'SELECT id, merged_into FROM club.supplier WHERE club_id = $1 AND id = $2',
    [ctx.clubId, supplierId],
    'Fournisseur',
  );
  return ctx.one(
    'SELECT id, name, active, occasional FROM club.supplier WHERE club_id = $1 AND id = $2',
    [ctx.clubId, s.merged_into ?? s.id],
    'Fournisseur',
  );
}

export async function supplierSave(
  ctx: OpContext,
  p: Payload<'supplier.save'>,
): Promise<HandlerResult> {
  await ctx.require(MANAGE, { assigned: await supplyAssigned(ctx) });
  const occasional = p.occasional ?? false;
  if (occasional && (await supplyRule(ctx, 'supply.occasional_allowed')) !== true)
    fail('VALIDATION', 'Fournisseurs occasionnels non autorisés par le patron');
  const key = supplierNameKey(p.name);
  if (key === '') fail('VALIDATION', 'Nom du fournisseur invalide', { field: 'name' });
  const fields = [
    p.name,
    key,
    p.contactName ?? null,
    p.phone ?? null,
    p.address ?? null,
    p.email ?? null,
    p.paymentMethods ?? [],
    p.paymentTerms ?? null,
    p.notes ?? null,
    occasional,
    p.active,
  ];
  const existing = (
    await ctx.q<{ id: string; merged_into: string | null }>(
      'SELECT id, merged_into FROM club.supplier WHERE club_id = $1 AND id = $2 FOR UPDATE',
      [ctx.clubId, p.supplierId],
    )
  )[0];
  const phoneTwins = p.phone
    ? (
        await ctx.q<{ id: string }>(
          `SELECT id FROM club.supplier WHERE club_id = $1 AND phone = $2 AND id <> $3 AND merged_into IS NULL`,
          [ctx.clubId, p.phone, p.supplierId],
        )
      ).map((r) => r.id)
    : [];
  if (existing) {
    const target = existing.merged_into ?? existing.id;
    if (!occasional) {
      const twin = await ctx.q<{ id: string }>(
        `SELECT id FROM club.supplier WHERE club_id = $1 AND name_key = $2 AND id <> $3 AND merged_into IS NULL
            AND NOT occasional`,
        [ctx.clubId, key, target],
      );
      if (twin[0])
        fail('ALREADY_DONE', 'Un fournisseur porte déjà ce nom', { supplierId: twin[0].id });
    }
    await ctx.c.query(
      `UPDATE club.supplier SET name = $3, name_key = $4, contact_name = $5, phone = $6, address = $7, email = $8,
              payment_methods = $9, payment_terms = $10, notes = $11, occasional = $12, active = $13, updated_at = $14
        WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, target, ...fields, ctx.at],
    );
    await ctx.audit('supplier.save', 'supplier', target, { active: p.active, occasional });
    return { nightId: null, result: { supplierId: target, phoneTwins } };
  }
  // Doublon (même nom normalisé) : la nouvelle fiche renvoie à la première ; aucune livraison n'est perdue.
  const twin = occasional
    ? undefined
    : (
        await ctx.q<{ id: string }>(
          `SELECT id FROM club.supplier WHERE club_id = $1 AND name_key = $2 AND merged_into IS NULL AND NOT occasional
            FOR UPDATE`,
          [ctx.clubId, key],
        )
      )[0];
  await ctx.c.query(
    `INSERT INTO club.supplier (club_id, id, name, name_key, contact_name, phone, address, email, payment_methods,
       payment_terms, notes, occasional, active, merged_into, created_by, created_at, updated_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16, $17)`,
    [ctx.clubId, p.supplierId, ...fields, twin?.id ?? null, ctx.actor, ctx.at, ctx.env.id],
  );
  await ctx.audit('supplier.save', 'supplier', p.supplierId, {
    created: true,
    mergedInto: twin?.id ?? null,
  });
  return {
    nightId: null,
    result: {
      supplierId: twin?.id ?? p.supplierId,
      ...(twin ? { mergedInto: twin.id } : {}),
      phoneTwins,
    },
  };
}

/** Fournisseur occasionnel créé à la volée (nom seul), quand une dette ou un paiement doit le désigner. */
export async function occasionalSupplier(ctx: OpContext, name: string): Promise<string> {
  if ((await supplyRule(ctx, 'supply.occasional_allowed')) !== true)
    fail('VALIDATION', 'Fournisseurs occasionnels non autorisés : choisir une fiche du répertoire');
  const id = (await ctx.one<{ id: string }>('SELECT uuidv7() AS id', [], 'Identifiant')).id;
  await ctx.c.query(
    `INSERT INTO club.supplier (club_id, id, name, name_key, occasional, active, created_by, created_at, updated_at,
       operation_id) VALUES ($1, $2, $3, $4, true, true, $5, $6, $6, $7)`,
    [
      ctx.clubId,
      id,
      name,
      supplierNameKey(name) || name.toLowerCase(),
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  return id;
}

export async function packagingSave(
  ctx: OpContext,
  p: Payload<'packaging.save'>,
): Promise<HandlerResult> {
  await ctx.require(MANAGE, { assigned: await supplyAssigned(ctx) });
  await ctx.one(
    'SELECT 1 FROM club.product WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.productId],
    'Produit',
  );
  const existing = (
    await ctx.q<{ product_id: string; units: number; kind: string }>(
      'SELECT product_id, units, kind FROM club.packaging WHERE club_id = $1 AND id = $2 FOR UPDATE',
      [ctx.clubId, p.packagingId],
    )
  )[0];
  if (existing) {
    // Unités figées : une réception passée garde sa conversion (un nouveau format = un nouveau conditionnement).
    if (
      existing.product_id !== p.productId ||
      existing.units !== p.units ||
      existing.kind !== p.kind
    )
      fail('VALIDATION', 'Conditionnement figé : créer un nouveau conditionnement');
    await ctx.c.query(
      'UPDATE club.packaging SET label = $3, active = $4 WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.packagingId, p.label, p.active],
    );
  } else
    await ctx.c.query(
      `INSERT INTO club.packaging (club_id, id, product_id, kind, label, units, active, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [ctx.clubId, p.packagingId, p.productId, p.kind, p.label, p.units, p.active, ctx.env.id],
    );
  await ctx.audit('packaging.save', 'packaging', p.packagingId, { units: p.units });
  return { nightId: null, result: {} };
}

/** Dette fournisseur d'une facture : montant + régularisations − paiements. */
async function invoiceState(ctx: OpContext, invoiceId: string) {
  const inv = await ctx.one<{
    id: string;
    supplier_id: string;
    amount_fg: string;
    night_id: string | null;
  }>(
    'SELECT id, supplier_id, amount_fg::bigint AS amount_fg, night_id FROM club.supplier_invoice WHERE club_id = $1 AND id = $2',
    [ctx.clubId, invoiceId],
    'Facture fournisseur',
  );
  const s = await ctx.one<{ adj: string; paid: string; disputed: boolean; cancelled: boolean }>(
    `SELECT coalesce((SELECT sum(amount_fg) FROM club.supplier_invoice_event WHERE club_id = $1 AND invoice_id = $2
                        AND kind IN ('adjust', 'cancel')), 0)::bigint AS adj,
            coalesce((SELECT sum(amount_fg) FROM club.supplier_payment WHERE club_id = $1 AND invoice_id = $2), 0)::bigint AS paid,
            coalesce((SELECT kind = 'dispute' FROM club.supplier_invoice_event WHERE club_id = $1 AND invoice_id = $2
                        AND kind IN ('dispute', 'resolve') ORDER BY at DESC, id DESC LIMIT 1), false) AS disputed,
            EXISTS (SELECT 1 FROM club.supplier_invoice_event WHERE club_id = $1 AND invoice_id = $2 AND kind = 'cancel') AS cancelled`,
    [ctx.clubId, invoiceId],
    'Facture fournisseur',
  );
  const amount = Number(inv.amount_fg);
  const adj = Number(s.adj);
  const paid = Number(s.paid);
  return { ...inv, ...s, amount, adj, paid, due: invoiceDue(amount, adj, paid) };
}

/** Enregistre une facture (dette) : contrôles des règles (crédit, plafond), référence unique par fournisseur. */
export async function recordInvoice(
  ctx: OpContext,
  i: {
    invoiceId: string;
    supplierId: string;
    receiptId?: string | undefined;
    docKind: 'invoice' | 'delivery_note' | 'receipt' | 'handwritten';
    reference?: string | undefined;
    issuedOn?: string | undefined;
    amountFg: number;
    authorization?: Authorization | undefined;
    /** Paiement complet enregistré dans la même opération (achat au comptant). */
    paidNowFg: number;
  },
): Promise<{ nightId: string | null; authorizedBy: string | null }> {
  const supplier = await canonicalSupplier(ctx, i.supplierId);
  const nightId = await operatingNight(ctx);
  if (i.paidNowFg < i.amountFg && (await supplyRule(ctx, 'supply.credit_allowed')) !== true)
    fail('VALIDATION', 'Achats à crédit non autorisés : la facture doit être payée en totalité');
  const cap = Number(await supplyRule(ctx, 'supply.approval_threshold_fg'));
  let authorizedBy: string | null = null;
  if (cap > 0 && i.amountFg > cap) {
    const a = await checkAuthorization(
      ctx,
      ABOVE_CAP,
      i.authorization ?? { mode: 'own', by: ctx.actor },
      { ...(nightId ? { nightId } : {}), amountFg: i.amountFg },
    );
    authorizedBy = a.by;
  }
  if (i.receiptId) {
    const r = await ctx.one<{ supplier_id: string | null }>(
      'SELECT supplier_id FROM club.stock_receipt WHERE club_id = $1 AND id = $2',
      [ctx.clubId, i.receiptId],
      'Réception',
    );
    if (r.supplier_id && (await canonicalSupplier(ctx, r.supplier_id)).id !== supplier.id)
      fail('VALIDATION', 'La réception concerne un autre fournisseur');
    const dup = await ctx.q(
      'SELECT 1 FROM club.supplier_invoice WHERE club_id = $1 AND receipt_id = $2',
      [ctx.clubId, i.receiptId],
    );
    if (dup.length > 0) fail('ALREADY_DONE', 'Cette livraison a déjà sa facture');
  }
  const refKey = i.reference ? referenceKey(i.reference) || null : null;
  if (refKey) {
    const dup = await ctx.q(
      'SELECT 1 FROM club.supplier_invoice WHERE club_id = $1 AND supplier_id = $2 AND reference_key = $3',
      [ctx.clubId, supplier.id, refKey],
    );
    if (dup.length > 0) fail('ALREADY_DONE', 'Facture déjà enregistrée pour ce fournisseur');
  }
  const purchases = await ctx.ledger.account('purchases', {});
  const payable = await ctx.ledger.account('supplier_payable', { ref: supplier.id });
  const tx = await ctx.ledger.post(
    'supplier_invoice',
    {
      nightId,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['supplier_invoice', i.invoiceId],
    },
    [
      { account: purchases, amount: i.amountFg },
      { account: payable, amount: -i.amountFg },
    ],
  );
  await ctx.c.query(
    `INSERT INTO club.supplier_invoice (club_id, id, supplier_id, receipt_id, doc_kind, reference, reference_key,
       issued_on, amount_fg, night_id, recorded_by, authorized_by, at, ledger_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      ctx.clubId,
      i.invoiceId,
      supplier.id,
      i.receiptId ?? null,
      i.docKind,
      i.reference ?? null,
      refKey,
      i.issuedOn ?? null,
      i.amountFg,
      nightId,
      ctx.actor,
      authorizedBy,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  await ctx.audit('supplier.invoice', 'supplier_invoice', i.invoiceId, {
    amountFg: i.amountFg,
    receipt: i.receiptId ?? null,
  });
  return { nightId, authorizedBy };
}

export async function supplierInvoice(
  ctx: OpContext,
  p: Payload<'supplier.invoice'>,
): Promise<HandlerResult> {
  await ctx.require(RECORD, { assigned: await supplyAssigned(ctx) });
  const r = await recordInvoice(ctx, { ...p, paidNowFg: 0 });
  return { nightId: r.nightId, result: { invoiceId: p.invoiceId, dueFg: p.amountFg } };
}

/** Paiement d'un fournisseur : provenances (coffre, Mobile Money, banque, caisse, fonds du patron), somme exacte. */
export async function recordPayment(
  ctx: OpContext,
  p: {
    paymentId: string;
    supplierId: string;
    invoiceId?: string | undefined;
    sources: {
      kind: 'safe' | 'mobile' | 'bank' | 'owner_funds';
      moneyAccountId?: string | undefined;
      amountFg: number;
    }[];
    paidOn?: string | undefined;
    note?: string | undefined;
    authorization?: Authorization | undefined;
  },
): Promise<{ nightId: string | null; amountFg: number; dueFg: number | null }> {
  const supplier = await canonicalSupplier(ctx, p.supplierId);
  const nightId = await operatingNight(ctx);
  const amount = p.sources.reduce((a, s) => a + s.amountFg, 0);
  const a = await checkAuthorization(ctx, PAY, p.authorization ?? { mode: 'own', by: ctx.actor }, {
    ...(nightId ? { nightId } : {}),
    amountFg: amount,
  });
  let due: number | null = null;
  if (p.invoiceId) {
    const inv = await invoiceState(ctx, p.invoiceId);
    if (inv.supplier_id !== supplier.id) fail('VALIDATION', 'Facture d’un autre fournisseur');
    if (inv.cancelled) fail('VALIDATION', 'Facture annulée');
    if (amount > inv.due) fail('OVERPAYMENT', 'Montant supérieur au reste dû', { dueFg: inv.due });
    due = inv.due - amount;
  }
  const role = await ctx.role();
  const entries = [];
  const payable = await ctx.ledger.account('supplier_payable', { ref: supplier.id });
  for (const s of p.sources) {
    let account: string;
    if (s.kind === 'owner_funds') {
      // Fonds personnels du patron apportés pour payer : seule la direction les engage.
      if (role !== 'owner' && role !== 'partner')
        fail('RIGHT_DENIED', 'Seul le patron engage ses fonds personnels');
      account = await ctx.ledger.account('owner_funds', { member: ctx.actor });
    } else {
      const kind = s.kind === 'mobile' ? 'mobile_money' : s.kind;
      await ctx.one(
        'SELECT 1 FROM club.money_account WHERE club_id = $1 AND id = $2 AND kind = $3 AND active',
        [ctx.clubId, s.moneyAccountId ?? fail('VALIDATION', 'Compte à préciser'), kind],
        'Compte',
      );
      account = await ctx.ledger.account(s.kind, { money: s.moneyAccountId });
    }
    entries.push({ account, amount: -s.amountFg });
  }
  await ctx.ledger.lock(...entries.map((e) => e.account), payable);
  entries.push({ account: payable, amount });
  const tx = await ctx.ledger.post(
    'supplier_payment',
    {
      nightId,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['supplier_payment', p.paymentId],
    },
    entries,
  );
  await ctx.c.query(
    `INSERT INTO club.supplier_payment (club_id, id, supplier_id, invoice_id, amount_fg, sources, paid_on, note, night_id,
       paid_by, authorized_by, at, ledger_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, coalesce($7::date, ($12::timestamptz AT TIME ZONE 'Africa/Conakry')::date), $8, $9,
       $10, $11, $12, $13, $14)`,
    [
      ctx.clubId,
      p.paymentId,
      supplier.id,
      p.invoiceId ?? null,
      amount,
      JSON.stringify(p.sources),
      p.paidOn ?? null,
      p.note ?? null,
      nightId,
      ctx.actor,
      a.by === ctx.actor ? null : a.by,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  await ctx.audit('supplier.pay', 'supplier_payment', p.paymentId, {
    amountFg: amount,
    invoice: p.invoiceId ?? null,
    sources: p.sources.map((s) => s.kind),
  });
  return { nightId, amountFg: amount, dueFg: due };
}

export async function supplierPay(
  ctx: OpContext,
  p: Payload<'supplier.pay'>,
): Promise<HandlerResult> {
  const r = await recordPayment(ctx, p);
  return { nightId: r.nightId, result: { amountFg: r.amountFg, dueFg: r.dueFg } };
}

/** Litige, levée, régularisation signée (avoir, correction) ou annulation : nommés, motivés, jamais silencieux. */
export async function supplierInvoiceEvent(
  ctx: OpContext,
  p: Payload<'supplier.invoice_event'>,
): Promise<HandlerResult> {
  const inv = await invoiceState(ctx, p.invoiceId);
  const nightId = await operatingNight(ctx);
  if (inv.cancelled) fail('ALREADY_DONE', 'Facture déjà annulée');
  const a = await checkAuthorization(
    ctx,
    REGULARIZE,
    p.authorization ?? { mode: 'own', by: ctx.actor },
    { ...(nightId ? { nightId } : {}), amountFg: Math.abs(p.amountFg ?? inv.due) },
  );
  let amount = 0;
  if (p.kind === 'dispute' && inv.disputed) fail('ALREADY_DONE', 'Facture déjà en litige');
  if (p.kind === 'resolve' && !inv.disputed) fail('VALIDATION', 'Aucun litige en cours');
  if (p.kind === 'adjust') {
    amount = p.amountFg ?? fail('VALIDATION', 'Montant de la régularisation manquant');
    if (amount === 0) fail('VALIDATION', 'Régularisation nulle');
    if (inv.due + amount < 0)
      fail('VALIDATION', 'La régularisation dépasse le reste dû', { dueFg: inv.due });
  }
  if (p.kind === 'cancel') {
    // Annulation par correction autorisée : seule une facture sans paiement s'annule (sinon : régularisation).
    if (inv.paid > 0)
      fail('VALIDATION', 'Facture déjà payée en partie : régulariser plutôt qu’annuler');
    amount = -(inv.amount + inv.adj);
  }
  let tx: string | null = null;
  if (amount !== 0) {
    const purchases = await ctx.ledger.account('purchases', {});
    const payable = await ctx.ledger.account('supplier_payable', { ref: inv.supplier_id });
    tx = await ctx.ledger.post(
      'supplier_invoice_adjust',
      {
        nightId,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['supplier_invoice_event', p.eventId],
      },
      [
        { account: purchases, amount },
        { account: payable, amount: -amount },
      ],
    );
  }
  await ctx.c.query(
    `INSERT INTO club.supplier_invoice_event (club_id, id, invoice_id, kind, amount_fg, reason, by_member, authorized_by,
       at, ledger_tx_id, operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      p.eventId,
      p.invoiceId,
      p.kind,
      amount,
      p.reason,
      ctx.actor,
      a.by === ctx.actor ? null : a.by,
      ctx.at,
      p.kind === 'adjust' || p.kind === 'cancel' ? tx : null,
      ctx.env.id,
    ],
  );
  await ctx.audit(
    'supplier.invoice_event',
    'supplier_invoice',
    p.invoiceId,
    { kind: p.kind, amountFg: amount },
    p.reason,
  );
  return { nightId, result: { dueFg: inv.due + amount } };
}

export async function attachmentAdd(
  ctx: OpContext,
  p: Payload<'attachment.add'>,
): Promise<HandlerResult> {
  await ctx.require(RECORD, { assigned: await supplyAssigned(ctx) });
  const table = {
    stock_receipt: 'club.stock_receipt',
    supplier_invoice: 'club.supplier_invoice',
    supplier_payment: 'club.supplier_payment',
  }[p.entityKind];
  await ctx.one(
    `SELECT 1 FROM ${table} WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.entityId],
    'Document',
  );
  await ctx.c.query(
    `INSERT INTO club.attachment (club_id, id, entity_kind, entity_id, doc_kind, mime, size_bytes, sha256, added_by, at,
       operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      p.attachmentId,
      p.entityKind,
      p.entityId,
      p.docKind,
      p.mime,
      p.sizeBytes,
      p.sha256,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  await ctx.audit('attachment.add', p.entityKind, p.entityId, { docKind: p.docKind });
  return { nightId: null, result: {} };
}
