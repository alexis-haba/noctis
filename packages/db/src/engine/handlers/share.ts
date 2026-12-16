// D50 (anticipation de S66) : facture partagée avec l'accord explicite de son titulaire.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

interface TabRow {
  id: string;
  night_id: string;
  status: string;
  holder_member_id: string;
}

const tabRow = (ctx: OpContext, tabId: string, lock = false) =>
  ctx.one<TabRow>(
    `SELECT id, night_id, status, holder_member_id FROM club.tab WHERE club_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
    [ctx.clubId, tabId],
    'Facture',
  );

/** Le membre a-t-il, à l'instant de la saisie, l'accord du titulaire pour commander sur cette facture ? */
export async function sharedWith(ctx: OpContext, tabId: string, member = ctx.actor) {
  const r = await ctx.q(
    `SELECT 1 FROM club.tab_share WHERE club_id = $1 AND tab_id = $2 AND requested_by = $3
        AND status = 'accepted' AND decided_at <= $4::timestamptz`,
    [ctx.clubId, tabId, member, ctx.at],
  );
  return r.length > 0;
}

/** S66 : le deuxième serveur demande l'accord du titulaire ; rien n'est ajouté avant la réponse. */
export async function tabShareRequest(
  ctx: OpContext,
  p: Payload<'tab.share_request'>,
): Promise<HandlerResult> {
  const t = await tabRow(ctx, p.tabId, true);
  const n = await ctx.night(t.night_id);
  await ctx.require('s66.demander_un_ajout_chez_un_collegue', { nightId: n.id });
  if (t.status !== 'open') fail('LINE_STATE', 'Facture fermée');
  if (t.holder_member_id === ctx.actor)
    fail('VALIDATION', 'Vous êtes déjà titulaire de cette facture');
  const live = await ctx.q<{ status: string }>(
    `SELECT status FROM club.tab_share WHERE club_id = $1 AND tab_id = $2 AND requested_by = $3
        AND status IN ('pending', 'accepted')`,
    [ctx.clubId, t.id, ctx.actor],
  );
  if (live[0])
    fail(
      'ALREADY_DONE',
      live[0].status === 'accepted' ? 'Accord déjà donné' : 'Une demande attend déjà la réponse',
    );
  await ctx.c.query(
    `INSERT INTO club.tab_share (club_id, id, night_id, tab_id, requested_by, requested_at, note, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ctx.clubId, p.shareId, n.id, t.id, ctx.actor, ctx.at, p.note ?? null, ctx.env.id],
  );
  return { nightId: n.id, result: { shareId: p.shareId, holder: t.holder_member_id } };
}

/** S66 : seul le titulaire répond, explicitement. Refus → le demandeur ouvre une facture distincte. */
export async function tabShareDecide(
  ctx: OpContext,
  p: Payload<'tab.share_decide'>,
): Promise<HandlerResult> {
  const s = await ctx.one<{ tab_id: string; status: string; requested_by: string }>(
    'SELECT tab_id, status, requested_by FROM club.tab_share WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.shareId],
    'Demande de partage',
  );
  const t = await tabRow(ctx, s.tab_id, true);
  const n = await ctx.night(t.night_id, { mode: 'followup' });
  await ctx.require('s66.autoriser_lajout_a_sa_facture', {
    nightId: n.id,
    ownRecord: t.holder_member_id === ctx.actor,
  });
  if (s.status !== 'pending') fail('ALREADY_DONE', 'Demande déjà traitée');
  if (p.accept && t.status !== 'open') fail('LINE_STATE', 'Facture fermée');
  if (!p.accept && !p.reason) fail('VALIDATION', 'Un refus porte un motif');
  await ctx.c.query(
    `UPDATE club.tab_share SET status = $3, decided_by = $4, decided_at = $5, decline_reason = $6
      WHERE club_id = $1 AND id = $2`,
    [
      ctx.clubId,
      p.shareId,
      p.accept ? 'accepted' : 'declined',
      ctx.actor,
      ctx.at,
      p.accept ? null : (p.reason ?? null),
    ],
  );
  return {
    nightId: n.id,
    result: { status: p.accept ? 'accepted' : 'declined', requestedBy: s.requested_by },
  };
}
