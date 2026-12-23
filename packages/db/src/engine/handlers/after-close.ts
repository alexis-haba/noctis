// Clôture : impayés qualifiés (D83) et traitement complet de la quarantaine (D76). Le rapport définitif initial
// n'est jamais réécrit : une régularisation produit un rapport complémentaire versionné.
import {
  PAYLOADS,
  REGULARIZABLE_TYPES,
  tabTotals,
  type OperationType,
  type BillLine,
  type OperationEnvelope,
  type Payload,
} from '@noctis/domain';
import type pg from 'pg';
import { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import { assignOpenVariances } from './followup.ts';
import { moneyTransferConfirm } from './money.ts';
import { writeReport } from './night.ts';
import type { HandlerResult } from './types.ts';

type Handlers = Record<string, (ctx: OpContext, payload: never) => Promise<HandlerResult>>;

interface LineRow {
  id: string;
  tab_id: string;
  status: BillLine['status'];
  qty: number;
  cancelled_qty: number;
  refused_qty: number;
  unit_price_fg: number;
  unit_discount_fg: number;
  paid_fg: number;
  credited_fg: number;
}

/**
 * Reste dû non qualifié par facture : total dû (calcul du domaine) moins les impayés déjà qualifiés.
 * Une facture soldée, mise en crédit client ou qualifiée en impayé n'apparaît plus.
 */
export async function unqualifiedDue(
  ctx: OpContext,
  nightId: string,
  tabId?: string,
): Promise<{ tabId: string; dueFg: number; qualifiedFg: number }[]> {
  return (await unqualifiedDueOf(ctx.c, ctx.clubId, nightId, tabId)).filter((d) => d.dueFg > 0);
}

/**
 * Même calcul pour les lectures (client déjà placé dans le club) : toute facture avec un reste dû ou un impayé
 * qualifié. dueFg = reste dû non qualifié ; remainingFg = reste dû réel (0 : impayé recouvré depuis).
 */
export async function unqualifiedDueOf(
  c: Pick<pg.PoolClient, 'query'>,
  clubId: string,
  nightId: string,
  tabId?: string,
): Promise<{ tabId: string; dueFg: number; qualifiedFg: number; remainingFg: number }[]> {
  const q = async <T extends object>(sql: string, params: unknown[]) =>
    (await c.query<T & Record<string, unknown>>(sql, params)).rows;
  const lines = await q<LineRow>(
    `SELECT id, tab_id, status, qty, cancelled_qty, refused_qty, unit_price_fg, unit_discount_fg, paid_fg, credited_fg
       FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND tab_id IS NOT NULL
        AND ($3::uuid IS NULL OR tab_id = $3)`,
    [clubId, nightId, tabId ?? null],
  );
  const cases = await q<{ tab_id: string; s: number }>(
    `SELECT tab_id, sum(amount_fg)::bigint AS s FROM club.unpaid_case
      WHERE club_id = $1 AND night_id = $2 GROUP BY tab_id`,
    [clubId, nightId],
  );
  const byTab = new Map<string, BillLine[]>();
  for (const l of lines) {
    const list = byTab.get(l.tab_id) ?? [];
    list.push({
      lineId: l.id,
      status: l.status,
      qty: l.qty,
      cancelledQty: l.cancelled_qty,
      refusedQty: l.refused_qty,
      unitPriceFg: l.unit_price_fg,
      unitDiscountFg: l.unit_discount_fg,
      paidFg: l.paid_fg,
      creditedFg: l.credited_fg,
    });
    byTab.set(l.tab_id, list);
  }
  const out = [];
  for (const [id, ls] of byTab) {
    const due = tabTotals(ls).dueFg;
    const qualified = cases.find((c) => c.tab_id === id)?.s ?? 0;
    if (due > 0 || qualified > 0)
      out.push({
        tabId: id,
        dueFg: Math.max(0, due - qualified),
        qualifiedFg: qualified,
        remainingFg: due,
      });
  }
  return out;
}

/** D83 : le reste dû d'une facture devient un impayé à suivre, au nom de son serveur titulaire. */
export async function tabUnpaid(ctx: OpContext, p: Payload<'tab.unpaid'>): Promise<HandlerResult> {
  const t =
    (
      await ctx.q<{ night_id: string; holder_member_id: string }>(
        'SELECT night_id, holder_member_id FROM club.tab WHERE club_id = $1 AND id = $2 FOR UPDATE',
        [ctx.clubId, p.tabId],
      )
    )[0] ?? fail('NOT_FOUND', 'Facture introuvable');
  const n = await ctx.night(t.night_id, { mode: 'followup' });
  if (n.status === 'operating')
    fail('NIGHT_ALREADY_OPERATING', 'Service en cours : encaisser d’abord');
  await ctx.require('s41.consolider_et_verrouiller_la_soiree', { nightId: n.id });
  const due =
    (await unqualifiedDue(ctx, n.id, p.tabId))[0] ??
    fail('ALREADY_DONE', 'Rien à qualifier : facture soldée ou déjà qualifiée');
  // Auteurs réels du crédit : qui a pris les commandes restées dues (peut différer du titulaire : reprise, ajout
  // partagé). Responsable du recouvrement : désigné, par défaut qui qualifie. Aucun n'en devient débiteur.
  const authors = (
    await ctx.q<{ m: string }>(
      `SELECT DISTINCT o.waiter_member_id AS m
         FROM club.order_line l JOIN club.service_order o ON o.club_id = l.club_id AND o.id = l.order_id
        WHERE l.club_id = $1 AND l.tab_id = $2 AND l.status IN ('accepted', 'delivered')
          AND (l.qty - l.cancelled_qty - l.refused_qty) * (l.unit_price_fg - l.unit_discount_fg)
              - l.paid_fg - l.credited_fg > 0`,
      [ctx.clubId, p.tabId],
    )
  ).map((r) => r.m);
  const recovery = p.recoveryMemberId ?? ctx.actor;
  if (p.recoveryMemberId) {
    const active = await ctx.q<{ role: string | null }>('SELECT club.role_at($1, $2, $3) AS role', [
      ctx.clubId,
      recovery,
      ctx.at,
    ]);
    if (!active[0]?.role) fail('VALIDATION', 'Responsable du recouvrement inconnu ou inactif');
  }
  await ctx.c.query(
    `INSERT INTO club.unpaid_case (club_id, id, night_id, tab_id, amount_fg, responsible_member_id, reason,
       declared_by, declared_at, operation_id, credit_author_ids, recovery_member_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      ctx.clubId,
      p.caseId,
      n.id,
      p.tabId,
      due.dueFg,
      t.holder_member_id,
      p.reason,
      ctx.actor,
      ctx.at,
      ctx.env.id,
      authors,
      recovery,
    ],
  );
  await ctx.audit('tab.unpaid', 'tab', p.tabId, { amountFg: due.dueFg }, p.reason);
  return {
    nightId: n.id,
    result: {
      caseId: p.caseId,
      amountFg: due.dueFg,
      holder: t.holder_member_id,
      creditAuthors: authors,
      recoveryMemberId: recovery,
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Références qui décrivent le contenu (le reste des identifiants est propre à chaque saisie). */
const KEEP = new Set([
  'nightId',
  'counterId',
  'saleFormatId',
  'productId',
  'tableId',
  // Facture existante : une autre facture n'est jamais un doublon (une nouvelle facture reçoit un identifiant neuf
  // sur chaque téléphone : neutralisée, sa table compte).
  'tabId',
  'lineId',
  'locationId',
  'fromLocationId',
  'toLocationId',
  'method',
]);
/** Empreinte de contenu : identifiants générés par l'appareil neutralisés, références et quantités gardées. */
export function contentShape(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => contentShape(v));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [
          k,
          (k === 'tabId' && (value as { isNew?: unknown }).isNew === true) ||
          // Ligne créée par la saisie (commande) : identifiant neuf ; ligne existante (paiement) : référence gardée.
          (k === 'lineId' && 'saleFormatId' in value)
            ? '*'
            : contentShape(v, k),
        ]),
    );
  if (typeof value === 'string' && UUID.test(value) && !KEEP.has(key)) return '*';
  return value;
}

/** Saisies déjà appliquées (ou régularisées) sur la même soirée, du même auteur et de même contenu : doublons possibles. */
async function duplicatesOf(
  ctx: OpContext,
  op: { id: string; type: string; member_id: string; night_id: string; payload: unknown },
): Promise<string[]> {
  return duplicatesIn(ctx.c, ctx.clubId, op);
}

/** Même détection pour les lectures : la clôture signale le doublon possible avant toute décision. */
export async function duplicatesIn(
  c: Pick<pg.PoolClient, 'query'>,
  clubId: string,
  op: { id: string; type: string; member_id: string; night_id: string; payload: unknown },
): Promise<string[]> {
  const others = (
    await c.query<{ id: string; payload: unknown }>(
      `SELECT id, payload FROM club.operation
        WHERE club_id = $1 AND night_id = $2 AND type = $3 AND member_id = $4 AND id <> $5
          AND (status = 'applied'
               OR EXISTS (SELECT 1 FROM club.quarantine_item q WHERE q.club_id = operation.club_id
                            AND q.operation_id = operation.id AND q.resolution = 'applied_as_exception'))`,
      [clubId, op.night_id, op.type, op.member_id, op.id],
    )
  ).rows;
  const shape = JSON.stringify(contentShape(op.payload));
  return others.filter((o) => JSON.stringify(contentShape(o.payload)) === shape).map((o) => o.id);
}

/**
 * Quarantaine : refus motivé (toute cause), ou régularisation nommée d'une saisie légitime reçue après la
 * clôture définitive. La saisie est rejouée telle quelle, au nom et à l'heure de son auteur (ses droits d'alors
 * sont revérifiés) ; ses écritures portent son identifiant ; un rapport complémentaire est figé.
 */
export async function quarantineResolve(
  ctx: OpContext,
  p: Payload<'quarantine.resolve'>,
  handlers: Handlers,
): Promise<HandlerResult> {
  const q =
    (
      await ctx.q<{
        id: string;
        status: string;
        reason_code: string;
        night_id: string | null;
        type: string;
        payload: unknown;
        member_id: string | null;
        occurred_at: Date;
        device_id: string | null;
        source: OperationEnvelope['source'];
      }>(
        `SELECT q.id, q.status, q.reason_code, o.night_id, o.type, o.payload, o.member_id, o.occurred_at,
                o.device_id, o.source
           FROM club.quarantine_item q
           JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
          WHERE q.club_id = $1 AND q.operation_id = $2 FOR UPDATE OF q`,
        [ctx.clubId, p.operationId],
      )
    )[0] ?? fail('NOT_FOUND', 'Saisie en quarantaine introuvable');
  if (q.status !== 'open') fail('ALREADY_DONE', 'Saisie déjà traitée');
  if (q.night_id)
    await ctx.require('s41.consolider_et_verrouiller_la_soiree', { nightId: q.night_id });
  else {
    const role = await ctx.role();
    if (role !== 'owner' && role !== 'partner' && role !== 'head_manager')
      fail('RIGHT_DENIED', 'Réservé au gérant principal et au patron');
  }
  let regularized: Record<string, unknown> | null = null;
  if (p.resolution !== 'rejected_with_reason') {
    const exception = p.resolution === 'applied_as_exception';
    const only = exception
      ? 'Seule une saisie reçue après la clôture définitive se régularise'
      : 'Saisie reçue après la clôture définitive : régulariser, ne pas rejouer';
    if (exception !== (q.reason_code === 'PERIOD_CLOSED')) fail('VALIDATION', only);
    const author = q.member_id ?? fail('VALIDATION', 'Saisie sans auteur : refus motivé seulement');
    if (exception && !REGULARIZABLE_TYPES.includes(q.type as OperationType))
      fail(
        'VALIDATION',
        'Saisie non régularisable : elle ouvrirait un état à suivre sur une soirée verrouillée',
      );
    const nightId = q.night_id;
    const dups = nightId
      ? await duplicatesOf(ctx, {
          id: p.operationId,
          type: q.type,
          member_id: author,
          night_id: nightId,
          payload: q.payload,
        })
      : [];
    if (dups.length && p.notDuplicate !== true)
      fail(
        'POSSIBLE_DUPLICATE',
        'Saisie semblable déjà appliquée : confirmer qu’il ne s’agit pas d’un doublon',
        {
          duplicates: dups,
        },
      );
    const isTransfer = exception && q.type === 'money.transfer.declare';
    if (isTransfer && p.amountReceivedFg === undefined)
      fail('VALIDATION', 'Transfert : montant compté à la réception requis');
    if (!isTransfer && p.amountReceivedFg !== undefined)
      fail('VALIDATION', 'Montant compté réservé à la régularisation d’un transfert');
    const parsed = PAYLOADS[q.type as keyof typeof PAYLOADS].safeParse(q.payload);
    if (!parsed.success) fail('VALIDATION', 'Contenu de la saisie invalide');
    const env: OperationEnvelope = {
      id: p.operationId,
      clubId: ctx.clubId,
      type: q.type as OperationEnvelope['type'],
      schemaVersion: 1,
      memberId: author,
      occurredAt: q.occurred_at.toISOString(),
      capturedOffline: true,
      source: q.source,
      payload: q.payload,
      ...(q.device_id ? { deviceId: q.device_id } : {}),
    };
    // Rejeu : droits, états et montants revérifiés à l'heure de la saisie, au nom de son auteur.
    const sub = new OpContext(ctx.c, env);
    if (exception) sub.regularizing = nightId;
    // La décision nommée et motivée remplace le second contrôle « à la réception » (RIGHTS_CHANGED : à vérifier,
    // jamais appliqué d’office) ; les droits restent vérifiés à l’heure de la saisie.
    sub.delayed = false;
    const handler = handlers[q.type] ?? fail('VALIDATION', 'Type de saisie inconnu');
    const out = await handler(sub, parsed.data as never);
    // D76 : la remise réellement faite ne reste pas en transit sur une soirée verrouillée : la personne qui
    // régularise confirme la réception au compte, jamais l'émetteur ; un écart entre au dossier de suivi (D75).
    let received: Record<string, unknown> | null = null;
    if (isTransfer && nightId) {
      ctx.regularizing = nightId;
      const transferId = (parsed.data as Payload<'money.transfer.declare'>).transferId;
      received = (
        await moneyTransferConfirm(ctx, {
          transferId,
          amountReceivedFg: p.amountReceivedFg ?? 0,
          note: p.note,
        })
      ).result;
      ctx.regularizing = null;
      await assignOpenVariances(ctx, nightId);
    }
    if (!exception || !nightId) {
      regularized = { result: out.result };
    } else {
      const finalReport = await ctx.q<{ figures_hash: string }>(
        `SELECT figures_hash FROM club.closing_report WHERE club_id = $1 AND night_id = $2 AND kind = 'final'
        ORDER BY version DESC LIMIT 1`,
        [ctx.clubId, nightId],
      );
      const report = await writeReport(ctx, nightId, 'supplementary', {
        regularization: {
          operationId: p.operationId,
          type: q.type,
          author,
          occurredAt: env.occurredAt,
          decidedBy: ctx.actor,
          note: p.note,
          ...(received ? { received } : {}),
          duplicatesChecked: dups,
          finalReportHash: finalReport[0]?.figures_hash ?? null,
        },
      });
      regularized = { result: out.result, ...(received ? { received } : {}), report };
    }
  }
  await ctx.c.query(
    `UPDATE club.quarantine_item SET status = 'resolved', resolution = $3, resolved_by = $4, resolved_at = $5, note = $6
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, q.id, p.resolution, ctx.actor, ctx.at, p.note],
  );
  await ctx.audit(
    'quarantine.resolve',
    'quarantine_item',
    q.id,
    { resolution: p.resolution },
    p.note,
  );
  return {
    nightId: q.night_id,
    result: { operationId: p.operationId, resolution: p.resolution, ...(regularized ?? {}) },
  };
}
