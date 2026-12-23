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
        AND status IN ('accepted', 'withdrawn') AND decided_at <= $4::timestamptz
        AND (withdrawn_at IS NULL OR withdrawn_at > $4::timestamptz)`,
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

const MANAGERS = new Set(['head_manager', 'manager']);

/**
 * D85 : réseau coupé, un gérant consigne l'accord donné devant lui par les deux serveurs. Le titulaire reste
 * l'auteur de l'accord (decided_by) ; le gérant en est le témoin nommé (recorded_by).
 */
export async function tabShareRecord(
  ctx: OpContext,
  p: Payload<'tab.share_record'>,
): Promise<HandlerResult> {
  const t = await tabRow(ctx, p.tabId, true);
  const n = await ctx.night(t.night_id);
  // D85 : ligne dédiée de la matrice (gérants et gérants principaux, ajustable par le patron).
  await ctx.require('s66.consigner_laccord_de_deux_serveurs', { nightId: n.id });
  if (t.status !== 'open') fail('LINE_STATE', 'Facture fermée');
  if (t.holder_member_id === p.requestedBy)
    fail('VALIDATION', 'Le demandeur est déjà titulaire de cette facture');
  if (ctx.actor === p.requestedBy || ctx.actor === t.holder_member_id)
    fail('RIGHT_DENIED', 'Un serveur concerné ne consigne pas son propre accord');
  const live = await ctx.q<{ id: string; status: string }>(
    `SELECT id, status FROM club.tab_share WHERE club_id = $1 AND tab_id = $2 AND requested_by = $3
        AND status IN ('pending', 'accepted') FOR UPDATE`,
    [ctx.clubId, t.id, p.requestedBy],
  );
  if (live[0]?.status === 'accepted') fail('ALREADY_DONE', 'Accord déjà donné');
  // Une demande en attente est acceptée en l'état : l'accord consigné y répond.
  if (live[0])
    await ctx.c.query(
      `UPDATE club.tab_share SET status = 'accepted', decided_by = $3, decided_at = $4, recorded_by = $5
        WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, live[0].id, t.holder_member_id, ctx.at, ctx.actor],
    );
  else
    await ctx.c.query(
      `INSERT INTO club.tab_share (club_id, id, night_id, tab_id, requested_by, requested_at, note, status,
                                   decided_by, decided_at, recorded_by, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'accepted', $8, $6, $9, $10)`,
      [
        ctx.clubId,
        p.shareId,
        n.id,
        t.id,
        p.requestedBy,
        ctx.at,
        p.note.slice(0, 200),
        t.holder_member_id,
        ctx.actor,
        ctx.env.id,
      ],
    );
  await ctx.audit('tab.share_record', 'tab_share', live[0]?.id ?? p.shareId, {
    tabId: t.id,
    holder: t.holder_member_id,
    requestedBy: p.requestedBy,
    note: p.note,
  });
  return {
    nightId: n.id,
    result: { shareId: live[0]?.id ?? p.shareId, status: 'accepted', recordedBy: ctx.actor },
  };
}

/**
 * D85 : le titulaire, le demandeur ou un gérant retire l'accord, avec motif. Les saisies capturées avant le retrait
 * (hors ligne compris) restent valables ; celles d'après sont refusées.
 */
export async function tabShareWithdraw(
  ctx: OpContext,
  p: Payload<'tab.share_withdraw'>,
): Promise<HandlerResult> {
  const s = await ctx.one<{
    tab_id: string;
    status: string;
    requested_by: string;
    decided_at: Date;
  }>(
    'SELECT tab_id, status, requested_by, decided_at FROM club.tab_share WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.shareId],
    'Accord',
  );
  const t = await tabRow(ctx, s.tab_id);
  const n = await ctx.night(t.night_id, { mode: 'followup' });
  const concerned = ctx.actor === t.holder_member_id || ctx.actor === s.requested_by;
  if (!concerned && !MANAGERS.has((await ctx.role()) ?? ''))
    fail('RIGHT_DENIED', 'Seuls le titulaire, le demandeur ou un gérant retirent l’accord');
  if (s.status !== 'accepted') fail('ALREADY_DONE', 'Aucun accord en cours');
  // Un retrait n'a pas d'effet rétroactif : il ne précède jamais l'accord, ni une commande du demandeur déjà
  // acceptée de bonne foi sur cette facture (retrait saisi hors ligne, reçu après elle).
  const lastOrder = (
    await ctx.q<{ at: Date | null }>(
      `SELECT max(o.occurred_at) AS at FROM club.service_order o
        WHERE o.club_id = $1 AND o.tab_id = $2 AND o.waiter_member_id = $3`,
      [ctx.clubId, s.tab_id, s.requested_by],
    )
  )[0]?.at;
  const at = new Date(
    Math.max(
      new Date(ctx.at).getTime(),
      s.decided_at.getTime() + 1,
      lastOrder ? lastOrder.getTime() + 1 : 0,
    ),
  );
  await ctx.c.query(
    `UPDATE club.tab_share SET status = 'withdrawn', withdrawn_by = $3, withdrawn_at = $4, withdraw_reason = $5
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.shareId, ctx.actor, at, p.reason.slice(0, 300)],
  );
  await ctx.audit('tab.share_withdraw', 'tab_share', p.shareId, { reason: p.reason });
  return { nightId: n.id, result: { status: 'withdrawn', withdrawnAt: at.toISOString() } };
}
