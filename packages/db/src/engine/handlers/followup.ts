// D75 : dossier de suivi des écarts non arbitrés. Chaque écart à examiner a un responsable du traitement nommé
// (par défaut, qui verrouille la soirée) ; une réaffectation ajoute une ligne, l'historique n'est jamais réécrit.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

/** Rôles qui arbitrent (D74) : seuls ils reçoivent le traitement d'un écart. */
const ARBITERS = new Set(['owner', 'partner', 'head_manager']);

/** À la clôture définitive : chaque écart encore à examiner reçoit son responsable du traitement. */
export async function assignOpenVariances(ctx: OpContext, nightId: string): Promise<number> {
  const r = await ctx.c.query(
    `INSERT INTO club.variance_assignment (club_id, id, night_id, variance_kind, variance_id, assignee_member_id,
                                           assigned_by, assigned_at, operation_id)
     SELECT $1, uuidv7(), $2, v.kind, v.id, $3, $3, $4, $5
       FROM (SELECT 'cash' AS kind, id FROM club.cash_variance WHERE club_id = $1 AND night_id = $2 AND status = 'to_review'
             UNION ALL
             SELECT 'stock', id FROM club.stock_variance WHERE club_id = $1 AND night_id = $2 AND status = 'to_review') v
      WHERE NOT EXISTS (SELECT 1 FROM club.variance_assignment a WHERE a.club_id = $1 AND a.variance_id = v.id)`,
    [ctx.clubId, nightId, ctx.actor, ctx.at, ctx.env.id],
  );
  return r.rowCount ?? 0;
}

/** Réaffectation nommée du traitement d'un écart, à une personne qui peut l'arbitrer. */
export async function varianceAssign(
  ctx: OpContext,
  p: Payload<'variance.assign'>,
): Promise<HandlerResult> {
  const table = p.kind === 'cash' ? 'club.cash_variance' : 'club.stock_variance';
  const v = await ctx.one<{ night_id: string; status: string }>(
    `SELECT night_id, status FROM ${table} WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.varianceId],
    'Écart',
  );
  if (v.status !== 'to_review') fail('ALREADY_DONE', 'Écart déjà arbitré');
  const role = await ctx.role();
  if (role !== 'owner' && role !== 'partner')
    await ctx.require('s41.consolider_et_verrouiller_la_soiree', { nightId: v.night_id });
  const target = await ctx.q<{ role: string | null }>('SELECT club.role_at($1, $2, $3) AS role', [
    ctx.clubId,
    p.memberId,
    ctx.at,
  ]);
  if (!ARBITERS.has(target[0]?.role ?? ''))
    fail('VALIDATION', 'Le traitement revient à une personne qui peut arbitrer');
  await ctx.c.query(
    `INSERT INTO club.variance_assignment (club_id, id, night_id, variance_kind, variance_id, assignee_member_id,
                                           assigned_by, assigned_at, note, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      ctx.clubId,
      p.assignmentId,
      v.night_id,
      p.kind,
      p.varianceId,
      p.memberId,
      ctx.actor,
      ctx.at,
      p.note ?? null,
      ctx.env.id,
    ],
  );
  await ctx.audit('variance.assign', 'variance', p.varianceId, { assignee: p.memberId }, p.note);
  return { nightId: v.night_id, result: { assignee: p.memberId } };
}
