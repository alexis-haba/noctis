// D45/D51 : déclaration par code de secours. Aucun effet financier ni de stock : un simple rapprochement.
import type { Payload } from '@noctis/domain';
import type { Client } from '../../pool.ts';
import type { OpContext } from '../context.ts';
import type { HandlerResult } from './types.ts';

export type RescueKind = Payload<'rescue.declare'>['kind'];

/** Nature déclarée d'une saisie, telle que le destinataire la reconnaît. */
export function rescueKindOf(type: string): RescueKind {
  if (type === 'order.create' || type === 'sale.direct') return 'order';
  if (type === 'payment.record') return 'payment';
  if (type === 'money.transfer.declare') return 'cash_handover';
  return 'other';
}

interface Original {
  id: string;
  type: string;
  night_id: string | null;
  status: string;
  amount: string | null;
}
interface Declaration {
  id: string;
  night_id: string;
  kind: RescueKind;
  amount_fg: string | null;
}

/** Verdict du rapprochement : tout doit concorder ; sinon « À vérifier » avec la raison. */
function verdict(
  d: Declaration,
  o: Original,
): { status: 'matched' | 'to_review'; reason: string | null } {
  if (o.night_id !== null && o.night_id !== d.night_id)
    return { status: 'to_review', reason: 'night_mismatch' };
  if (rescueKindOf(o.type) !== d.kind) return { status: 'to_review', reason: 'kind_mismatch' };
  if (d.amount_fg !== null && o.amount !== null && BigInt(d.amount_fg) !== BigInt(o.amount))
    return { status: 'to_review', reason: 'amount_mismatch' };
  return { status: 'matched', reason: null };
}

async function settle(c: Client, clubId: string, d: Declaration, o: Original, at: string) {
  const v = verdict(d, o);
  await c.query(
    `UPDATE club.rescue_declaration SET status = $3, matched_operation_id = $4, review_reason = $5, resolved_at = $6
      WHERE club_id = $1 AND id = $2 AND (status = 'pending' OR review_reason = 'missing')`,
    [clubId, d.id, v.status, o.id, v.reason, at],
  );
  return v;
}

const ORIGINAL = `SELECT id, type, night_id, status, payload->>'amountFg' AS amount FROM club.operation`;

export async function rescueDeclare(
  ctx: OpContext,
  p: Payload<'rescue.declare'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId, { mode: 'followup' });
  await ctx.require('s39.synchroniser_ses_operations_locales', { nightId: n.id });
  await ctx.c.query(
    `INSERT INTO club.rescue_declaration (club_id, id, night_id, code, kind, amount_fg, note, declared_by, declared_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      ctx.clubId,
      p.declarationId,
      n.id,
      p.code,
      p.kind,
      p.amountFg ?? null,
      p.note ?? null,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  // La saisie d'origine est peut-être déjà arrivée (par le téléphone de l'émetteur ou un autre QR).
  const originals = await ctx.q<Original>(
    `${ORIGINAL} WHERE club_id = $1 AND rescue_code = $2 AND status = 'applied' ORDER BY received_at LIMIT 1`,
    [ctx.clubId, p.code],
  );
  const o = originals[0];
  if (!o) return { nightId: n.id, result: { status: 'pending' } };
  const v = await settle(
    ctx.c,
    ctx.clubId,
    {
      id: p.declarationId,
      night_id: n.id,
      kind: p.kind,
      amount_fg: p.amountFg?.toString() ?? null,
    },
    o,
    ctx.at,
  );
  return { nightId: n.id, result: { status: v.status, reason: v.reason, operationId: o.id } };
}

/**
 * À l'arrivée d'une saisie appliquée : rapproche les déclarations qui attendaient son code, y compris celles
 * passées « À vérifier » faute de saisie d'origine (arrivée tardive, D28).
 */
export async function reconcileRescue(
  c: Client,
  clubId: string,
  operationId: string,
  code: string,
  at: string,
): Promise<void> {
  const pending = await c.query<Declaration>(
    `SELECT id, night_id, kind, amount_fg::text AS amount_fg FROM club.rescue_declaration
      WHERE club_id = $1 AND code = $2 AND (status = 'pending' OR review_reason = 'missing') FOR UPDATE`,
    [clubId, code],
  );
  if (pending.rows.length === 0) return;
  const o = await c.query<Original>(`${ORIGINAL} WHERE club_id = $1 AND id = $2`, [
    clubId,
    operationId,
  ]);
  const original = o.rows[0];
  if (!original) return;
  for (const d of pending.rows) await settle(c, clubId, d, original, at);
}

/** Fin de service : une déclaration dont la saisie d'origine n'est jamais arrivée passe « À vérifier ». */
export async function expireRescue(c: Client, clubId: string, nightId: string, at: string) {
  await c.query(
    `UPDATE club.rescue_declaration SET status = 'to_review', review_reason = 'missing', resolved_at = $3
      WHERE club_id = $1 AND night_id = $2 AND status = 'pending'`,
    [clubId, nightId, at],
  );
}
