// D101 : lectures fournisseurs et approvisionnements (répertoire paginé, fiche et historique, factures et dettes),
// justificatifs (contenu envoyé à part, vérifié par son empreinte) et achats de la soirée pour le rapport du matin.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { invoiceStatus, supplierNameKey, type InvoiceStatus } from '@noctis/domain';
import { decideFor, withClub } from '@noctis/db';
import { ApiError } from './errors.ts';
import type { ClubContext } from './club.service.ts';

/** Contenu d'un justificatif : photo compressée sur l'appareil ou PDF (limite d'envoi de l'API). */
export const ATTACHMENT_MAX_BYTES = 760_000;

async function supplyCaps(c: pg.PoolClient, ctx: ClubContext, at: string) {
  const s = { clubId: ctx.clubId, memberId: ctx.memberId, at };
  const assigned =
    (
      await c.query(
        `SELECT 1 FROM club.stock_assignment WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz
            AND (ended_at IS NULL OR ended_at > $3::timestamptz) LIMIT 1`,
        [ctx.clubId, ctx.memberId, at],
      )
    ).rows.length > 0;
  const can = async (key: string) => (await decideFor(c, s, key, { assigned })).allowed;
  return {
    manage: await can('d101.gerer_les_fournisseurs'),
    costs: await can('d101.consulter_les_couts_d_achat'),
    record: await can('d101.enregistrer_une_facture_fournisseur'),
    pay: await can('d101.regler_un_fournisseur'),
    regularize: await can('d101.regulariser_une_facture_fournisseur'),
  };
}
export type SupplyCaps = Awaited<ReturnType<typeof supplyCaps>>;

export interface InvoiceRow {
  id: string;
  supplierId: string;
  supplierName: string;
  receiptId: string | null;
  docKind: string;
  reference: string | null;
  issuedOn: string | null;
  amountFg: number;
  paidFg: number;
  adjustmentsFg: number;
  dueFg: number;
  status: InvoiceStatus;
  at: string;
  attachments: number;
}

async function invoices(
  c: pg.PoolClient,
  clubId: string,
  where: string,
  params: unknown[],
): Promise<InvoiceRow[]> {
  const r = await c.query<{
    id: string;
    supplier_id: string;
    supplier_name: string;
    receipt_id: string | null;
    doc_kind: string;
    reference: string | null;
    issued_on: string | null;
    amount_fg: string;
    paid: string;
    adj: string;
    disputed: boolean;
    cancelled: boolean;
    at: Date;
    attachments: number;
  }>(
    `SELECT i.id, i.supplier_id, s.name AS supplier_name, i.receipt_id, i.doc_kind, i.reference,
            to_char(i.issued_on, 'YYYY-MM-DD') AS issued_on, i.amount_fg,
            coalesce((SELECT sum(p.amount_fg) FROM club.supplier_payment p WHERE p.club_id = i.club_id AND p.invoice_id = i.id), 0) AS paid,
            coalesce((SELECT sum(e.amount_fg) FROM club.supplier_invoice_event e WHERE e.club_id = i.club_id AND e.invoice_id = i.id
                        AND e.kind IN ('adjust', 'cancel')), 0) AS adj,
            coalesce((SELECT e.kind = 'dispute' FROM club.supplier_invoice_event e WHERE e.club_id = i.club_id AND e.invoice_id = i.id
                        AND e.kind IN ('dispute', 'resolve') ORDER BY e.at DESC, e.id DESC LIMIT 1), false) AS disputed,
            EXISTS (SELECT 1 FROM club.supplier_invoice_event e WHERE e.club_id = i.club_id AND e.invoice_id = i.id AND e.kind = 'cancel') AS cancelled,
            i.at,
            (SELECT count(*)::int FROM club.attachment a WHERE a.club_id = i.club_id
                AND ((a.entity_kind = 'supplier_invoice' AND a.entity_id = i.id)
                  OR (a.entity_kind = 'stock_receipt' AND a.entity_id = i.receipt_id))) AS attachments
       FROM club.supplier_invoice i JOIN club.supplier s ON s.club_id = i.club_id AND s.id = i.supplier_id
      WHERE i.club_id = $1 ${where} ORDER BY i.at DESC LIMIT 200`,
    [clubId, ...params],
  );
  return r.rows.map((x) => {
    const amountFg = Number(x.amount_fg);
    const paidFg = Number(x.paid);
    const adjustmentsFg = Number(x.adj);
    return {
      id: x.id,
      supplierId: x.supplier_id,
      supplierName: x.supplier_name,
      receiptId: x.receipt_id,
      docKind: x.doc_kind,
      reference: x.reference,
      issuedOn: x.issued_on,
      amountFg,
      paidFg,
      adjustmentsFg,
      dueFg: amountFg + adjustmentsFg - paidFg,
      status: invoiceStatus({
        amountFg,
        adjustmentsFg,
        paidFg,
        disputed: x.disputed,
        cancelled: x.cancelled,
      }),
      at: x.at.toISOString(),
      attachments: x.attachments,
    };
  });
}

export interface SupplierRow {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  address: string | null;
  email: string | null;
  paymentMethods: string[];
  paymentTerms: string | null;
  notes: string | null;
  occasional: boolean;
  active: boolean;
  lastDeliveryAt: string | null;
  deliveries: number;
  /** Dette en cours (null sans le droit de consulter les coûts). */
  debtFg: number | null;
}

async function selectSuppliers(
  c: pg.PoolClient,
  where: string,
  params: unknown[],
  tail: string,
  costs: boolean,
): Promise<SupplierRow[]> {
  const rows = await c.query<{
    id: string;
    name: string;
    contact_name: string | null;
    phone: string | null;
    address: string | null;
    email: string | null;
    payment_methods: string[];
    payment_terms: string | null;
    notes: string | null;
    occasional: boolean;
    active: boolean;
    last: Date | null;
    deliveries: number;
    debt: string | null;
  }>(
    `SELECT s.id, s.name, s.contact_name, s.phone, s.address, s.email, s.payment_methods, s.payment_terms, s.notes,
              s.occasional, s.active,
              (SELECT max(r.at) FROM club.stock_receipt r JOIN club.supplier x ON x.club_id = r.club_id AND x.id = r.supplier_id
                WHERE r.club_id = s.club_id AND (x.id = s.id OR x.merged_into = s.id)) AS last,
              (SELECT count(*)::int FROM club.stock_receipt r JOIN club.supplier x ON x.club_id = r.club_id AND x.id = r.supplier_id
                WHERE r.club_id = s.club_id AND (x.id = s.id OR x.merged_into = s.id)) AS deliveries,
              (SELECT -sum(b.balance) FROM club.account_balance b JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
                WHERE a.club_id = s.club_id AND a.kind = 'supplier_payable' AND a.dim_key = 'ref=' || s.id::text) AS debt
         FROM club.supplier s WHERE ${where}
        ${tail}`,
    params,
  );
  return rows.rows.map((s) => ({
    id: s.id,
    name: s.name,
    contactName: s.contact_name,
    phone: s.phone,
    address: s.address,
    email: s.email,
    paymentMethods: s.payment_methods,
    paymentTerms: s.payment_terms,
    notes: s.notes,
    occasional: s.occasional,
    active: s.active,
    lastDeliveryAt: s.last?.toISOString() ?? null,
    deliveries: s.deliveries,
    debtFg: costs ? Number(s.debt ?? 0) || 0 : null,
  }));
}

export interface SuppliersView {
  caps: SupplyCaps;
  total: number;
  page: number;
  size: number;
  suppliers: SupplierRow[];
  /** Factures ouvertes (non payées, partielles, en litige) : vide sans le droit de consulter les coûts. */
  openInvoices: InvoiceRow[];
  moneyAccounts: { id: string; kind: string; label: string }[];
  debtFg: number | null;
}

export async function suppliersView(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
  f: {
    q?: string | undefined;
    status?: 'active' | 'inactive' | 'all' | undefined;
    page?: number | undefined;
    size?: number | undefined;
  },
): Promise<SuppliersView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const caps = await supplyCaps(c, ctx, at);
    if (!caps.manage && !caps.costs && !caps.record)
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé aux responsables des achats');
    const size = Math.min(Math.max(f.size ?? 25, 5), 100);
    const page = Math.max(f.page ?? 1, 1);
    const key = f.q ? supplierNameKey(f.q) : '';
    const digits = f.q ? f.q.replace(/\D/g, '') : '';
    const status = f.status ?? 'active';
    const where = `s.club_id = $1 AND s.merged_into IS NULL
       AND ($2 = 'all' OR ($2 = 'active') = s.active)
       AND ($3 = '' OR s.name_key LIKE '%' || $3 || '%' OR ($4 <> '' AND s.phone LIKE '%' || $4 || '%'))`;
    const params = [ctx.clubId, status, key, digits];
    const total = Number(
      (
        await c.query<{ n: string }>(
          `SELECT count(*) AS n FROM club.supplier s WHERE ${where}`,
          params,
        )
      ).rows[0]?.n ?? 0,
    );
    const rows = await selectSuppliers(
      c,
      where,
      params,
      `ORDER BY s.active DESC, s.name_key LIMIT ${String(size)} OFFSET ${String((page - 1) * size)}`,
      caps.costs,
    );
    const money = (
      await c.query<{ id: string; kind: string; label: string }>(
        'SELECT id, kind, label FROM club.money_account WHERE club_id = $1 AND active ORDER BY kind, label',
        [ctx.clubId],
      )
    ).rows;
    const open = caps.costs
      ? (await invoices(c, ctx.clubId, '', [])).filter(
          (i) => i.status !== 'paid' && i.status !== 'cancelled',
        )
      : [];
    return {
      caps,
      total,
      page,
      size,
      suppliers: rows,
      openInvoices: open,
      moneyAccounts: money,
      debtFg: caps.costs ? open.reduce((a, i) => a + Math.max(0, i.dueFg), 0) : null,
    };
  });
}

export interface SupplierDetail {
  caps: SupplyCaps;
  supplier: SupplierRow;
  receipts: {
    id: string;
    at: string;
    reference: string | null;
    documentKind: string | null;
    valueFg: number | null;
    lines: number;
    attachments: number;
  }[];
  invoices: InvoiceRow[];
  payments: {
    id: string;
    invoiceId: string | null;
    amountFg: number;
    paidOn: string;
    by: string;
    sources: { kind: string; amountFg: number }[];
    note: string | null;
  }[];
}

export async function supplierDetail(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
  supplierId: string,
): Promise<SupplierDetail> {
  return withClub(pool, ctx.clubId, async (c) => {
    const caps = await supplyCaps(c, ctx, at);
    if (!caps.manage && !caps.costs && !caps.record)
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé aux responsables des achats');
    const list = { caps };
    const base = (
      await c.query<{ id: string }>(
        'SELECT coalesce(merged_into, id) AS id FROM club.supplier WHERE club_id = $1 AND id = $2',
        [ctx.clubId, supplierId],
      )
    ).rows[0];
    if (!base) throw new ApiError(404, 'NOT_FOUND', 'Fournisseur introuvable');
    const [row] = await selectSuppliers(
      c,
      's.club_id = $1 AND s.id = $2',
      [ctx.clubId, base.id],
      '',
      caps.costs,
    );
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Fournisseur introuvable');
    const ids = (
      await c.query<{ id: string }>(
        'SELECT id FROM club.supplier WHERE club_id = $1 AND (id = $2 OR merged_into = $2)',
        [ctx.clubId, base.id],
      )
    ).rows.map((r) => r.id);
    const receipts = await c.query<{
      id: string;
      at: Date;
      reference: string | null;
      document_kind: string | null;
      value_fg: string;
      lines: number;
      attachments: number;
    }>(
      `SELECT r.id, r.at, r.reference, r.document_kind, r.value_fg,
              (SELECT count(*)::int FROM club.stock_receipt_line l WHERE l.club_id = r.club_id AND l.receipt_id = r.id) AS lines,
              (SELECT count(*)::int FROM club.attachment a WHERE a.club_id = r.club_id AND a.entity_kind = 'stock_receipt'
                  AND a.entity_id = r.id) AS attachments
         FROM club.stock_receipt r WHERE r.club_id = $1 AND r.supplier_id = ANY($2::uuid[]) ORDER BY r.at DESC LIMIT 100`,
      [ctx.clubId, ids],
    );
    const pays = list.caps.costs
      ? (
          await c.query<{
            id: string;
            invoice_id: string | null;
            amount_fg: string;
            paid_on: string;
            by: string;
            sources: { kind: string; amountFg: number }[];
            note: string | null;
          }>(
            `SELECT p.id, p.invoice_id, p.amount_fg, to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, m.display_name AS by,
                    p.sources, p.note
               FROM club.supplier_payment p JOIN club.member m ON m.club_id = p.club_id AND m.id = p.paid_by
              WHERE p.club_id = $1 AND p.supplier_id = $2 ORDER BY p.at DESC LIMIT 100`,
            [ctx.clubId, base.id],
          )
        ).rows
      : [];
    return {
      caps: list.caps,
      supplier: row,
      receipts: receipts.rows.map((r) => ({
        id: r.id,
        at: r.at.toISOString(),
        reference: r.reference,
        documentKind: r.document_kind,
        valueFg: list.caps.costs ? Number(r.value_fg) : null,
        lines: r.lines,
        attachments: r.attachments,
      })),
      invoices: list.caps.costs
        ? await invoices(c, ctx.clubId, 'AND i.supplier_id = $2', [base.id])
        : [],
      payments: pays.map((p) => ({
        id: p.id,
        invoiceId: p.invoice_id,
        amountFg: Number(p.amount_fg),
        paidOn: p.paid_on,
        by: p.by,
        sources: p.sources.map((s) => ({ kind: s.kind, amountFg: s.amountFg })),
        note: p.note,
      })),
    };
  });
}

/** Contenu d'un justificatif déclaré par `attachment.add` : taille et empreinte vérifiées, écrit une seule fois. */
export async function storeAttachment(
  pool: pg.Pool,
  ctx: ClubContext,
  attachmentId: string,
  data: Buffer,
): Promise<{ stored: boolean }> {
  if (data.length === 0 || data.length > ATTACHMENT_MAX_BYTES)
    throw new ApiError(413, 'VALIDATION', 'Justificatif trop volumineux : compresser la photo');
  return withClub(pool, ctx.clubId, async (c) => {
    const a = (
      await c.query<{
        size_bytes: number;
        sha256: string;
        stored_at: Date | null;
        added_by: string;
      }>(
        'SELECT size_bytes, sha256, stored_at, added_by FROM club.attachment WHERE club_id = $1 AND id = $2 FOR UPDATE',
        [ctx.clubId, attachmentId],
      )
    ).rows[0];
    if (!a) throw new ApiError(404, 'NOT_FOUND', 'Justificatif non déclaré');
    if (a.added_by !== ctx.memberId)
      throw new ApiError(
        403,
        'RIGHT_DENIED',
        'Seul l’auteur envoie le contenu de son justificatif',
      );
    if (a.stored_at) return { stored: true };
    const sha = createHash('sha256').update(data).digest('hex');
    if (sha !== a.sha256 || data.length !== a.size_bytes)
      throw new ApiError(422, 'VALIDATION', 'Contenu différent du justificatif déclaré');
    await c.query(
      'INSERT INTO club.attachment_blob (club_id, attachment_id, data) VALUES ($1, $2, $3)',
      [ctx.clubId, attachmentId, data],
    );
    await c.query('UPDATE club.attachment SET stored_at = now() WHERE club_id = $1 AND id = $2', [
      ctx.clubId,
      attachmentId,
    ]);
    return { stored: true };
  });
}

export async function readAttachment(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
  attachmentId: string,
): Promise<{ mime: string; data: Buffer }> {
  return withClub(pool, ctx.clubId, async (c) => {
    const caps = await supplyCaps(c, ctx, at);
    if (!caps.record && !caps.costs)
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé aux responsables des achats');
    const r = (
      await c.query<{ mime: string; data: Buffer }>(
        `SELECT a.mime, b.data FROM club.attachment a JOIN club.attachment_blob b
            ON b.club_id = a.club_id AND b.attachment_id = a.id WHERE a.club_id = $1 AND a.id = $2`,
        [ctx.clubId, attachmentId],
      )
    ).rows[0];
    if (!r) throw new ApiError(404, 'NOT_FOUND', 'Justificatif non disponible');
    return r;
  });
}

/** Rapport du matin : achats de la soirée (réceptions, factures, paiements), sans coût pour qui n'y a pas droit. */
export async function purchasesOfNight(c: pg.PoolClient, clubId: string, nightId: string) {
  const r = await c.query<{
    receipts: number;
    received_fg: string;
    pending_cost: number;
    invoices: number;
    invoiced_fg: string;
    payments: number;
    paid_fg: string;
    missing_docs: number;
  }>(
    `SELECT (SELECT count(*)::int FROM club.stock_receipt WHERE club_id = $1 AND night_id = $2) AS receipts,
            (SELECT coalesce(sum(value_fg), 0) FROM club.stock_receipt WHERE club_id = $1 AND night_id = $2) AS received_fg,
            (SELECT count(*)::int FROM club.stock_receipt_line l JOIN club.stock_receipt r ON r.club_id = l.club_id AND r.id = l.receipt_id
              WHERE l.club_id = $1 AND r.night_id = $2 AND l.cost_pending) AS pending_cost,
            (SELECT count(*)::int FROM club.supplier_invoice WHERE club_id = $1 AND night_id = $2) AS invoices,
            (SELECT coalesce(sum(amount_fg), 0) FROM club.supplier_invoice WHERE club_id = $1 AND night_id = $2) AS invoiced_fg,
            (SELECT count(*)::int FROM club.supplier_payment WHERE club_id = $1 AND night_id = $2) AS payments,
            (SELECT coalesce(sum(amount_fg), 0) FROM club.supplier_payment WHERE club_id = $1 AND night_id = $2) AS paid_fg,
            (SELECT count(*)::int FROM club.stock_receipt r WHERE r.club_id = $1 AND r.night_id = $2
                AND r.supplier_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM club.supplier_invoice i WHERE i.club_id = r.club_id
                  AND i.receipt_id = r.id)) AS missing_docs`,
    [clubId, nightId],
  );
  const x = r.rows[0];
  if (!x) throw new ApiError(500, 'INTERNAL', 'Achats introuvables');
  return {
    receipts: x.receipts,
    receivedFg: Number(x.received_fg),
    pendingCost: x.pending_cost,
    invoices: x.invoices,
    invoicedFg: Number(x.invoiced_fg),
    payments: x.payments,
    paidFg: Number(x.paid_fg),
    withoutInvoice: x.missing_docs,
  };
}
