// Soirées (D28) et postes (S32, S41) : ouverture, fin de service, clôtures provisoire et définitive.
import { createHash } from 'node:crypto';
import {
  businessDateForOpening,
  canonicalJson,
  plannedNightEnd,
  type Payload,
} from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import { unqualifiedDue } from './after-close.ts';
import { lateCashOf } from '../late-cash.ts';
import { assignOpenVariances } from './followup.ts';
import { expireRescue } from './rescue.ts';
import type { HandlerResult } from './types.ts';

export async function nightOpen(ctx: OpContext, p: Payload<'night.open'>): Promise<HandlerResult> {
  const designated = p.openingMode === 'designated_waiter';
  await ctx.require('s31.ouvrir_la_soiree', {
    assigned: true,
    missionCovers: designated ? await ctx.missionCovers('opening') : false,
  });
  if (p.openingMode === 'exceptional') {
    if (!p.exceptionalReason)
      fail('VALIDATION', 'Motif obligatoire pour une ouverture exceptionnelle');
    await ctx.require('s43.autoriser_une_ouverture_exceptionnelle', {});
  }
  const club = await ctx.one<{ entry_regime: string; timezone: string }>(
    'SELECT entry_regime, timezone FROM platform.club WHERE id = $1',
    [ctx.clubId],
    'Établissement',
  );
  const sub = await ctx.one<{ plan: string; phase: string }>(
    'SELECT plan, phase FROM platform.subscription WHERE club_id = $1',
    [ctx.clubId],
    'Abonnement',
  );
  if (sub.phase === 'read_only' || sub.phase === 'archived')
    fail('RIGHT_DENIED', 'Abonnement en lecture seule');
  const businessDate = businessDateForOpening(new Date(ctx.at));
  const plannedEnd = p.plannedEnd ?? (await clubPlannedEnd(ctx));
  await ctx.c.query(
    `INSERT INTO club.night (club_id, id, business_date, label, opened_at, opened_by, opening_mode, exceptional_reason,
       entry_regime, entitlements_snapshot, operation_id, planned_end_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      ctx.clubId,
      p.nightId,
      businessDate,
      p.label,
      ctx.at,
      ctx.actor,
      p.openingMode,
      p.exceptionalReason ?? null,
      club.entry_regime,
      { plan: sub.plan, phase: sub.phase, frozenAt: ctx.at },
      ctx.env.id,
      plannedNightEnd(businessDate, plannedEnd, club.timezone).toISOString(),
    ],
  );
  return { nightId: p.nightId, result: { nightId: p.nightId } };
}

/** D54 : heure de fin prévue de l'établissement (dernière version du réglage), 06:00 par défaut. */
async function clubPlannedEnd(ctx: OpContext): Promise<string> {
  const r = await ctx.q<{ v: string }>(
    `SELECT value->>'time' AS v FROM club.club_setting WHERE club_id = $1 AND key = 'night_planned_end'
      ORDER BY valid_from DESC, id DESC LIMIT 1`,
    [ctx.clubId],
  );
  return r[0]?.v ?? '06:00';
}

/** D54 : réglage de l'établissement (gérant principal, patron : configuration de la salle, D46). */
export async function clubPlannedEndSet(
  ctx: OpContext,
  p: Payload<'club.planned_end'>,
): Promise<HandlerResult> {
  await ctx.require('d46.configurer_les_espaces_et_les_tables', {});
  await ctx.c.query(
    `INSERT INTO club.club_setting (club_id, id, key, value, valid_from, set_by)
     VALUES ($1, $2, 'night_planned_end', $3, $4, $5)`,
    [ctx.clubId, p.settingId, { time: p.plannedEnd }, ctx.at, ctx.actor],
  );
  return { nightId: null, result: { plannedEnd: p.plannedEnd } };
}

/**
 * D54 : fin prévue d'une soirée particulière. Ne ferme rien (clôture métier distincte) ; repousse ou avance
 * seulement l'échéance du travail hors ligne. Réservé à qui peut ouvrir la soirée.
 */
export async function nightPlannedEnd(
  ctx: OpContext,
  p: Payload<'night.planned_end'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId, { mode: 'followup' });
  await ctx.require('s31.ouvrir_la_soiree', { assigned: true, missionCovers: false });
  const club = await ctx.one<{ timezone: string }>(
    'SELECT timezone FROM platform.club WHERE id = $1',
    [ctx.clubId],
    'Établissement',
  );
  const at = plannedNightEnd(n.business_date, p.plannedEnd, club.timezone).toISOString();
  await ctx.c.query('UPDATE club.night SET planned_end_at = $3 WHERE club_id = $1 AND id = $2', [
    ctx.clubId,
    n.id,
    at,
  ]);
  return { nightId: n.id, result: { plannedEndAt: at } };
}

/**
 * S41 + D32 : consolider et clôturer la soirée.
 * - le gérant principal, ou le gérant désigné par le patron pour CETTE soirée (mission head_manager_replacement) ;
 * - à défaut de tout responsable habilité : le patron, à titre exceptionnel, avec justification obligatoire,
 *   journalisée et reportée dans la soirée et son rapport de clôture.
 */
async function requireClosing(
  ctx: OpContext,
  nightId: string,
  exceptionalReason: string | undefined,
): Promise<void> {
  if (exceptionalReason === undefined) {
    await ctx.require('s41.consolider_et_verrouiller_la_soiree', { nightId });
    return;
  }
  const role = await ctx.role();
  if (role !== 'owner') fail('RIGHT_DENIED', 'Seul le patron clôture à titre exceptionnel (D32)');
  await ctx.c.query(
    `UPDATE club.night SET exceptional_close_by = coalesce(exceptional_close_by, $3),
            exceptional_close_reason = coalesce(exceptional_close_reason, $4)
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, nightId, ctx.actor, exceptionalReason],
  );
  await ctx.audit(
    'night.exceptional_close',
    'night',
    nightId,
    { type: ctx.env.type },
    exceptionalReason,
  );
}

export async function nightEndService(
  ctx: OpContext,
  p: Payload<'night.end_service'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId, { mode: 'read' });
  await requireClosing(ctx, n.id, p.exceptionalReason);
  if (n.status !== 'operating') fail('ALREADY_DONE', 'Service déjà terminé');
  await ctx.c.query(
    `UPDATE club.night SET status = 'service_ended', service_ended_at = $3, service_ended_by = $4
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, n.id, ctx.at, ctx.actor],
  );
  // D35 : les sessions ouvertes sur un téléphone emprunté pour cette soirée prennent fin avec le service.
  // Les saisies restées sur ces téléphones repartent à la reconnexion de leur auteur (D21).
  const closed = await ctx.c.query(
    `UPDATE platform.session SET revoked_at = now(), revoke_reason = 'night_ended'
      WHERE kind = 'borrowed' AND revoked_at IS NULL
        AND (night_id = $1 OR (night_id IS NULL AND active_club_id = $2))`,
    [n.id, ctx.clubId],
  );
  // D45 : une déclaration par code dont la saisie d'origine n'est pas arrivée passe « À vérifier ».
  await expireRescue(ctx.c, ctx.clubId, n.id, ctx.at);
  return {
    nightId: n.id,
    result: { status: 'service_ended', borrowedSessionsClosed: closed.rowCount ?? 0 },
  };
}

/** Chiffres de clôture calculés depuis le registre (aucune saisie manuelle). */
export async function closingFigures(
  ctx: OpContext,
  nightId: string,
): Promise<Record<string, unknown>> {
  const byKind = await ctx.q<{ kind: string; unit: string; total: number; value: number }>(
    `SELECT a.kind, a.unit, coalesce(sum(e.amount), 0)::bigint AS total, coalesce(sum(e.value_fg), 0)::bigint AS value
       FROM club.ledger_entry e
       JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
       JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
      WHERE e.club_id = $1 AND t.night_id = $2
      GROUP BY a.kind, a.unit ORDER BY a.kind, a.unit`,
    [ctx.clubId, nightId],
  );
  const salesByCounter = await ctx.q<{ counter_id: string; sales_fg: number }>(
    `SELECT a.counter_id, (-sum(e.amount))::bigint AS sales_fg
       FROM club.ledger_entry e JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
       JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
      WHERE e.club_id = $1 AND t.night_id = $2 AND a.kind = 'sales'
      GROUP BY a.counter_id ORDER BY a.counter_id`,
    [ctx.clubId, nightId],
  );
  const counts = await ctx.one<Record<string, number>>(
    `SELECT
       (SELECT count(*) FROM club.service_order WHERE club_id = $1 AND night_id = $2)::int AS orders,
       (SELECT count(*) FROM club.order_line WHERE club_id = $1 AND night_id = $2)::int AS lines,
       (SELECT count(*) FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status = 'cancelled')::int AS lines_cancelled,
       (SELECT count(*) FROM club.payment WHERE club_id = $1 AND night_id = $2 AND status = 'confirmed')::int AS payments,
       (SELECT coalesce(sum(amount_fg), 0) FROM club.customer_credit WHERE club_id = $1 AND night_id = $2)::bigint AS credits_fg,
       (SELECT coalesce(sum(amount_fg), 0) FROM club.expense WHERE club_id = $1 AND night_id = $2)::bigint AS expenses_fg,
       (SELECT count(*) FROM club.cash_variance WHERE club_id = $1 AND night_id = $2)::int AS cash_variances,
       (SELECT coalesce(sum(amount_fg), 0) FROM club.cash_variance WHERE club_id = $1 AND night_id = $2)::bigint AS cash_variance_fg,
       (SELECT count(*) FROM club.stock_variance WHERE club_id = $1 AND night_id = $2)::int AS stock_variances,
       (SELECT count(*) FROM club.operation WHERE club_id = $1 AND night_id = $2 AND late)::int AS late_operations`,
    [ctx.clubId, nightId],
    'Chiffres',
  );
  // D58 : annulations après remise ventilées par devenir (casse, ouvert perdu, entamée, offert, à examiner…).
  const outcomes = await ctx.q<{
    outcome: string;
    qty: number;
    sale_fg: number;
    refund_fg: number;
    credit_fg: number;
  }>(
    `SELECT c.outcome, sum(c.qty)::int AS qty, sum(c.qty * (l.unit_price_fg - l.unit_discount_fg))::bigint AS sale_fg,
            sum(c.refund_fg)::bigint AS refund_fg, sum(c.credit_released_fg)::bigint AS credit_fg
       FROM club.line_cancellation c JOIN club.order_line l ON l.club_id = c.club_id AND l.id = c.line_id
      WHERE c.club_id = $1 AND l.night_id = $2 AND c.after_delivery AND c.outcome IS NOT NULL
      GROUP BY c.outcome ORDER BY c.outcome`,
    [ctx.clubId, nightId],
  );
  const kinds: Record<string, number> = {};
  for (const r of byKind) kinds[`${r.kind}:${r.unit}`] = r.total;
  return {
    salesFg: -(kinds['sales:FG'] ?? 0),
    salesByCounter: salesByCounter.map((r) => ({ counterId: r.counter_id, salesFg: r.sales_fg })),
    stockOutUnits: kinds['stock_out:unit'] ?? 0,
    stockOutCostFg: byKind.filter((r) => r.kind === 'stock_out').reduce((a, r) => a + r.value, 0),
    ledgerByKind: kinds,
    cancelOutcomes: Object.fromEntries(
      outcomes.map((r) => [
        r.outcome,
        { qty: r.qty, saleFg: r.sale_fg, refundFg: r.refund_fg, creditReleasedFg: r.credit_fg },
      ]),
    ),
    ...counts,
  };
}

export async function writeReport(
  ctx: OpContext,
  nightId: string,
  kind: 'provisional' | 'final' | 'supplementary',
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const figures = { ...(await closingFigures(ctx, nightId)), ...extra };
  const exc = await ctx.one<{ by: string | null; reason: string | null }>(
    'SELECT exceptional_close_by AS by, exceptional_close_reason AS reason FROM club.night WHERE club_id = $1 AND id = $2',
    [ctx.clubId, nightId],
    'Soirée',
  );
  if (exc.by) figures['exceptionalClose'] = { by: exc.by, reason: exc.reason };
  const v = await ctx.one<{ v: number }>(
    'SELECT coalesce(max(version), 0) + 1 AS v FROM club.closing_report WHERE club_id = $1 AND night_id = $2 AND kind = $3',
    [ctx.clubId, nightId, kind],
    'Version',
  );
  const hash = createHash('sha256').update(canonicalJson(figures)).digest('hex');
  await ctx.c.query(
    `INSERT INTO club.closing_report (club_id, night_id, kind, version, figures, figures_hash, created_by, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ctx.clubId, nightId, kind, v.v, figures, hash, ctx.actor, ctx.env.id],
  );
  return { version: v.v, hash, figures };
}

export async function nightCloseProvisional(
  ctx: OpContext,
  p: Payload<'night.close_provisional'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId, { mode: 'read' });
  await requireClosing(ctx, n.id, p.exceptionalReason);
  if (n.status === 'operating')
    fail('LINE_STATE', 'Terminer le service avant la clôture provisoire');
  if (n.status === 'closed_final')
    fail('PERIOD_CLOSED', 'Soirée déjà clôturée définitivement', { nightId: n.id });
  if (n.status === 'service_ended') {
    await ctx.c.query(
      `UPDATE club.night SET status = 'closed_provisional', closed_provisional_at = $3, closed_provisional_by = $4
        WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, n.id, ctx.at, ctx.actor],
    );
  }
  // Une nouvelle clôture provisoire après des opérations tardives produit une nouvelle version.
  return { nightId: n.id, result: await writeReport(ctx, n.id, 'provisional') };
}

export async function nightCloseFinal(
  ctx: OpContext,
  p: Payload<'night.close_final'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId, { mode: 'read' });
  await requireClosing(ctx, n.id, p.exceptionalReason);
  if (n.status !== 'closed_provisional')
    fail('LINE_STATE', 'Clôture provisoire requise avant la clôture définitive');
  const blockers = await ctx.one<Record<string, number>>(
    `SELECT
       (SELECT count(*) FROM club.shift WHERE club_id = $1 AND night_id = $2 AND closed_at IS NULL)::int AS open_shifts,
       (SELECT count(*) FROM club.money_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'declared')::int AS transfers_in_transit,
       (SELECT count(*) FROM club.stock_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'sent')::int AS stock_in_transit,
       (SELECT count(*) FROM club.payment WHERE club_id = $1 AND night_id = $2 AND status = 'declared')::int AS payments_to_confirm,
       (SELECT count(*) FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status IN ('pending', 'accepted'))::int AS lines_open,
       (SELECT count(*) FROM club.quarantine_item q JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
         WHERE q.club_id = $1 AND o.night_id = $2 AND q.status = 'open')::int AS quarantine_open`,
    [ctx.clubId, n.id],
    'Contrôles',
  );
  // D83 : aucun reste dû sans qualification (payé, crédit client autorisé ou impayé à suivre).
  blockers['unpaid_tabs'] = (await unqualifiedDue(ctx, n.id)).length;
  // D77 : espèces arrivées après la clôture d'un tiroir, ni remises à une caisse ouverte ni déposées au coffre.
  blockers['late_cash'] = (await lateCashOf(ctx.c, ctx.clubId, n.id)).length;
  if (Object.values(blockers).some((v) => v > 0))
    fail('CLOSING_BLOCKED', 'Clôture définitive bloquée', blockers);
  const report = await writeReport(ctx, n.id, 'final');
  // D75 : chaque écart encore à examiner entre au dossier de suivi, au nom de qui verrouille.
  await assignOpenVariances(ctx, n.id);
  await ctx.c.query(
    `UPDATE club.night SET status = 'closed_final', final_closed_at = $3, final_closed_by = $4 WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, n.id, ctx.at, ctx.actor],
  );
  return { nightId: n.id, result: report };
}

export async function shiftOpen(
  ctx: OpContext,
  payload: Payload<'shift.open'>,
): Promise<HandlerResult> {
  let p = payload;
  const n = await ctx.night(p.nightId);
  if (n.status !== 'operating') fail('NIGHT_NOT_OPERATING', 'Soirée non ouverte');
  const self = p.holderMemberId === ctx.actor;
  if (p.kind === 'provisional') {
    // S32 : caisse provisoire du serveur désigné, sous une mission de vente distincte de l'ouverture.
    if (!self) fail('VALIDATION', 'Caisse provisoire : ouverte par le serveur désigné lui-même');
    const m = await ctx.q<{ id: string }>(
      `SELECT id FROM club.mission WHERE club_id = $1 AND member_id = $2 AND kind = 'provisional_till'
         AND valid @> $3::timestamptz AND (ended_at IS NULL OR ended_at > $3::timestamptz)
         AND (night_id IS NULL OR night_id = $4) AND (counter_id IS NULL OR counter_id = $5) ORDER BY id DESC LIMIT 1`,
      [ctx.clubId, ctx.actor, ctx.at, n.id, p.counterId],
    );
    await ctx.require('s32.vendre_avant_la_releve', {
      nightId: n.id,
      missionCovers: m.length > 0,
    });
    p = { ...p, missionId: m[0]?.id ?? '' };
  } else if (p.previousShiftId) {
    await ctx.require('s12.passer_un_comptoir_a_un_collegue', { nightId: n.id, assigned: true });
  } else {
    await ctx.require('s31.ouvrir_la_soiree', {
      nightId: n.id,
      assigned: self,
      missionCovers: await ctx.missionCovers('opening', { nightId: n.id }),
    });
  }
  await ctx.c.query(
    `INSERT INTO club.shift (club_id, id, night_id, counter_id, holder_member_id, kind, mission_id, opened_at,
       previous_shift_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      ctx.clubId,
      p.shiftId,
      n.id,
      p.counterId,
      p.holderMemberId,
      p.kind,
      p.missionId ?? null,
      ctx.at,
      p.previousShiftId ?? null,
      ctx.env.id,
    ],
  );
  return { nightId: n.id, result: { shiftId: p.shiftId } };
}

/** S41 : clôture de comptoir avec comptage ; tout écart devient un écart à examiner (jamais effacé). */
/** Une somme due au client par cette caisse se verse avant sa fermeture ou sa relève : elle n'est jamais oubliée. */
async function assertNoRefundDue(ctx: OpContext, shiftId: string): Promise<void> {
  const r = await ctx.one<{ n: number; fg: number }>(
    `SELECT count(*)::int AS n, coalesce(sum(d.amount_fg), 0)::bigint AS fg FROM club.refund_due d
      WHERE d.club_id = $1 AND d.shift_id = $2
        AND NOT EXISTS (SELECT 1 FROM club.refund_payout x WHERE x.club_id = d.club_id AND x.refund_due_id = d.id)`,
    [ctx.clubId, shiftId],
    'Remboursements dus',
  );
  if (r.n > 0)
    fail(
      'VALIDATION',
      `Remboursement de ${String(r.fg)} FG à verser au client avant de fermer cette caisse`,
      {
        refundDueFg: r.fg,
      },
    );
}

export async function shiftClose(
  ctx: OpContext,
  p: Payload<'shift.close'>,
): Promise<HandlerResult> {
  const s = await ctx.one<{
    id: string;
    night_id: string;
    holder_member_id: string;
    closed_at: Date | null;
  }>(
    'SELECT id, night_id, holder_member_id, closed_at FROM club.shift WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.shiftId],
    'Poste',
  );
  if (s.closed_at) fail('ALREADY_DONE', 'Poste déjà clos');
  await ctx.night(s.night_id, { mode: 'read' });
  await ctx.require('s41.cloturer_son_comptoir', {
    nightId: s.night_id,
    assigned: s.holder_member_id === ctx.actor,
  });
  await assertNoRefundDue(ctx, s.id);
  const r = await countAndClose(ctx, s, p.cashCountId, p.countedCashFg);
  return {
    nightId: s.night_id,
    result: { expectedFg: r.expectedFg, countedFg: r.countedFg, varianceFg: r.varianceFg },
  };
}

/**
 * Comptage de caisse d'un poste puis clôture : l'écart avec l'attendu (registre) devient un écart à
 * examiner au nom du titulaire, jamais effacé. Droits vérifiés par l'appelant.
 */
async function countAndClose(
  ctx: OpContext,
  s: { id: string; night_id: string; holder_member_id: string },
  cashCountId: string,
  countedCashFg: number,
) {
  const p = { cashCountId, countedCashFg };
  const drawer = await ctx.ledger.account('drawer', { shift: s.id });
  const variance = await ctx.ledger.account('cash_variance', { night: s.night_id });
  await ctx.ledger.lock(drawer, variance);
  const expected = (await ctx.ledger.balance(drawer)).qty;
  const diff = p.countedCashFg - expected;
  await ctx.c.query(
    `INSERT INTO club.cash_count (club_id, id, night_id, shift_id, expected_fg, counted_fg, counted_by, counted_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      ctx.clubId,
      p.cashCountId,
      s.night_id,
      s.id,
      expected,
      p.countedCashFg,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  if (diff !== 0) {
    const tx = await ctx.ledger.post(
      'cash_count_variance',
      {
        nightId: s.night_id,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['cash_count', p.cashCountId],
      },
      [
        { account: drawer, amount: diff },
        { account: variance, amount: -diff },
      ],
    );
    await ctx.c.query(
      `INSERT INTO club.cash_variance (club_id, night_id, account_id, amount_fg, source, source_id, responsible_member_id, ledger_tx_id)
       VALUES ($1, $2, $3, $4, 'count', $5, $6, $7)`,
      [ctx.clubId, s.night_id, drawer, diff, p.cashCountId, s.holder_member_id, tx],
    );
  }
  await ctx.c.query('UPDATE club.shift SET closed_at = $3 WHERE club_id = $1 AND id = $2', [
    ctx.clubId,
    s.id,
    ctx.at,
  ]);
  return { expectedFg: expected, countedFg: p.countedCashFg, varianceFg: diff, drawer };
}

/**
 * S12 (planche 09) : relève au comptoir. Le sortant (ou un responsable, relève forcée motivée) compte la
 * caisse : son poste est clos avec ce comptage, l'entrant reçoit un nouveau poste, et l'argent compté passe
 * « en transit » au nom du sortant jusqu'au comptage de l'entrant (money.transfer.confirm, D6).
 * Les ventes, remises et encaissements passés restent sur le poste du sortant.
 */
export async function shiftHandover(
  ctx: OpContext,
  p: Payload<'shift.handover'>,
): Promise<HandlerResult> {
  const s = await ctx.one<{
    id: string;
    night_id: string;
    counter_id: string;
    holder_member_id: string;
    closed_at: Date | null;
    kind: string;
    mission_id: string | null;
  }>(
    'SELECT id, night_id, counter_id, holder_member_id, closed_at, kind, mission_id FROM club.shift WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.fromShiftId],
    'Poste',
  );
  if (s.closed_at) fail('ALREADY_DONE', 'Poste déjà clos : relève déjà faite');
  await assertNoRefundDue(ctx, s.id);
  const till = s.kind === 'provisional';
  const n = await ctx.night(s.night_id);
  if (n.status !== 'operating') fail('NIGHT_NOT_OPERATING', 'Soirée non ouverte');
  const own = s.holder_member_id === ctx.actor;
  if (own && p.kind === 'forced') fail('VALIDATION', 'Relève forcée : réservée à un responsable');
  if (!own && p.kind !== 'forced')
    fail('VALIDATION', 'Relève sans le titulaire : choisir une relève forcée, motivée');
  if (p.kind === 'forced' && !p.reason) fail('VALIDATION', 'Relève forcée : motif obligatoire');
  if (p.incomingMemberId === s.holder_member_id)
    fail('VALIDATION', 'L’entrant doit être un autre gérant');
  // S32 : le serveur désigné remet sa caisse provisoire au gérant qui arrive (relève à double comptage) ;
  // sans lui, la reprise est forcée par un responsable.
  if (!(till && own))
    await ctx.require('s12.passer_un_comptoir_a_un_collegue', {
      nightId: n.id,
      counterId: s.counter_id,
      assigned: own,
    });
  // L'entrant doit pouvoir tenir ce comptoir (droit vérifié à son nom, pas à celui de l'auteur).
  await ctx.require(
    's41.cloturer_son_comptoir',
    { nightId: n.id, counterId: s.counter_id, assigned: true },
    p.incomingMemberId,
  );
  const busy = await ctx.q(
    'SELECT 1 FROM club.shift WHERE club_id = $1 AND night_id = $2 AND holder_member_id = $3 AND closed_at IS NULL',
    [ctx.clubId, n.id, p.incomingMemberId],
  );
  if (busy.length) fail('VALIDATION', 'L’entrant tient déjà un autre comptoir ouvert');
  const closed = await countAndClose(ctx, s, p.cashCountId, p.countedCashFg);
  await ctx.c.query(
    // Poste « regular » (le poste « provisional » est la caisse provisoire du serveur désigné, S32) ;
    // le type de relève (normale, provisoire, forcée) et son motif sont portés par le poste entrant.
    `INSERT INTO club.shift (club_id, id, night_id, counter_id, holder_member_id, kind, opened_at,
       previous_shift_id, operation_id, handover_type, handover_reason)
     VALUES ($1, $2, $3, $4, $5, 'regular', $6, $7, $8, $9, $10)`,
    [
      ctx.clubId,
      p.toShiftId,
      n.id,
      s.counter_id,
      p.incomingMemberId,
      ctx.at,
      s.id,
      ctx.env.id,
      p.kind,
      p.reason ?? null,
    ],
  );
  let transferId: string | null = null;
  if (p.countedCashFg > 0) {
    const to = await ctx.ledger.account('drawer', { shift: p.toShiftId });
    // En transit au nom du sortant (D6), même quand un responsable déclare la relève forcée.
    const transit = await ctx.ledger.account('transit', {
      member: s.holder_member_id,
      night: n.id,
    });
    await ctx.ledger.lock(closed.drawer, transit);
    const tx = await ctx.ledger.post(
      'money_transfer_declare',
      {
        nightId: n.id,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['money_transfer', p.transferId],
      },
      [
        { account: closed.drawer, amount: -p.countedCashFg },
        { account: transit, amount: p.countedCashFg },
      ],
    );
    await ctx.c.query(
      `INSERT INTO club.money_transfer (club_id, id, night_id, kind, from_account_id, to_account_id, transit_account_id,
         amount_declared_fg, declared_by, declared_at, declare_tx_id, operation_id)
       VALUES ($1, $2, $3, 'shift_handover', $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ctx.clubId,
        p.transferId,
        n.id,
        closed.drawer,
        to,
        transit,
        p.countedCashFg,
        ctx.actor,
        ctx.at,
        tx,
        ctx.env.id,
      ],
    );
    transferId = p.transferId;
  }
  await ctx.c.query(
    `INSERT INTO club.shift_handover (club_id, id, night_id, counter_id, from_shift_id, to_shift_id,
       outgoing_member_id, incoming_member_id, kind, reason, expected_cash_fg, counted_cash_fg, transfer_id,
       declared_by, declared_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      ctx.clubId,
      p.handoverId,
      n.id,
      s.counter_id,
      s.id,
      p.toShiftId,
      s.holder_member_id,
      p.incomingMemberId,
      p.kind,
      p.reason ?? null,
      closed.expectedFg,
      p.countedCashFg,
      transferId,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  if (till && s.mission_id) {
    // S32 : la reprise met fin aux droits temporaires de vente, sans licence supplémentaire.
    await ctx.c.query(
      `UPDATE club.mission SET ended_at = $3, ended_by = $4, end_reason = $5, end_operation_id = $6
        WHERE club_id = $1 AND id = $2 AND ended_at IS NULL`,
      [
        ctx.clubId,
        s.mission_id,
        ctx.at,
        ctx.actor,
        'Caisse provisoire reprise par un gérant',
        ctx.env.id,
      ],
    );
  }
  await ctx.audit('shift.handover', 'shift', s.id, {
    kind: p.kind,
    toShiftId: p.toShiftId,
    varianceFg: closed.varianceFg,
  });
  return {
    nightId: n.id,
    result: {
      toShiftId: p.toShiftId,
      expectedFg: closed.expectedFg,
      countedFg: p.countedCashFg,
      varianceFg: closed.varianceFg,
      transferId,
    },
  };
}

/**
 * D79 : l'entrant d'une relève à l'aveugle ne se présente pas. Un responsable (relève de comptoir sans en être
 * le titulaire, motif obligatoire) confie la caisse à un autre gérant. Le poste de l'absent, resté inutilisé,
 * est clos à zéro ; l'argent compté par le sortant reste en transit à son nom (D6) et attend le recomptage à
 * l'aveugle du nouvel entrant (D74) : le transfert initial passe « rerouted », un nouveau le remplace.
 */
export async function shiftHandoverReroute(
  ctx: OpContext,
  p: Payload<'shift.handover_reroute'>,
): Promise<HandlerResult> {
  const h =
    (
      await ctx.q<{
        night_id: string;
        counter_id: string;
        from_shift_id: string;
        to_shift_id: string;
        outgoing_member_id: string;
        incoming_member_id: string;
        transfer_id: string | null;
      }>(
        `SELECT night_id, counter_id, from_shift_id, to_shift_id, outgoing_member_id, incoming_member_id, transfer_id
           FROM club.shift_handover WHERE club_id = $1 AND id = $2`,
        [ctx.clubId, p.handoverId],
      )
    )[0] ?? fail('NOT_FOUND', 'Relève introuvable');
  // La dernière reprise fait foi : l'entrant absent peut être celui d'une reprise précédente.
  const last = (
    await ctx.q<{
      new_shift_id: string;
      incoming_member_id: string;
      new_transfer_id: string | null;
    }>(
      `SELECT new_shift_id, incoming_member_id, new_transfer_id FROM club.handover_reroute
        WHERE club_id = $1 AND handover_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [ctx.clubId, p.handoverId],
    )
  )[0];
  const absentShift = last?.new_shift_id ?? h.to_shift_id;
  const absent = last?.incoming_member_id ?? h.incoming_member_id;
  const transferId = last ? last.new_transfer_id : h.transfer_id;
  const n = await ctx.night(h.night_id);
  if (n.status !== 'operating') fail('NIGHT_NOT_OPERATING', 'Soirée non ouverte');
  await ctx.require('s12.passer_un_comptoir_a_un_collegue', {
    nightId: n.id,
    counterId: h.counter_id,
    assigned: false,
  });
  if (ctx.actor === absent) fail('VALIDATION', 'L’entrant présent fait lui-même son recomptage');
  if (p.incomingMemberId === absent || p.incomingMemberId === h.outgoing_member_id)
    fail('VALIDATION', 'Le nouvel entrant doit être un autre gérant que le sortant et l’absent');
  const t = transferId
    ? await ctx.one<{
        status: string;
        from_account_id: string;
        transit_account_id: string;
        amount_declared_fg: number;
        declared_by: string;
        declared_at: Date;
        declare_tx_id: string;
        operation_id: string;
      }>(
        `SELECT status, from_account_id, transit_account_id, amount_declared_fg, declared_by, declared_at, declare_tx_id,
                operation_id FROM club.money_transfer WHERE club_id = $1 AND id = $2 FOR UPDATE`,
        [ctx.clubId, transferId],
        'Transfert',
      )
    : null;
  if (t && t.status !== 'declared') fail('ALREADY_DONE', 'L’entrant a déjà recompté la caisse');
  const s = await ctx.one<{ closed_at: Date | null; opened_at: Date }>(
    'SELECT closed_at, opened_at FROM club.shift WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, absentShift],
    'Poste',
  );
  if (s.closed_at) fail('ALREADY_DONE', 'Poste de l’entrant déjà clos');
  // Absent : aucune écriture sur sa caisse, aucune saisie de sa part depuis la relève.
  const acted = await ctx.q(
    `SELECT 1 FROM club.ledger_entry e JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
      WHERE e.club_id = $1 AND a.kind = 'drawer' AND a.shift_id = $2
     UNION ALL
     SELECT 1 FROM club.operation o WHERE o.club_id = $1 AND o.member_id = $3 AND o.status = 'applied'
        AND o.occurred_at >= $4::timestamptz
     LIMIT 1`,
    [ctx.clubId, absentShift, absent, s.opened_at],
  );
  if (acted.length)
    fail(
      'VALIDATION',
      'L’entrant a déjà agi sur ce comptoir : relève forcée à faire depuis son poste',
    );
  await ctx.require(
    's41.cloturer_son_comptoir',
    { nightId: n.id, counterId: h.counter_id, assigned: true },
    p.incomingMemberId,
  );
  const busy = await ctx.q(
    'SELECT 1 FROM club.shift WHERE club_id = $1 AND night_id = $2 AND holder_member_id = $3 AND closed_at IS NULL',
    [ctx.clubId, n.id, p.incomingMemberId],
  );
  if (busy.length) fail('VALIDATION', 'Le nouvel entrant tient déjà un comptoir ouvert');
  // Poste de l'absent clos à zéro (compté par le responsable : rien n'y est entré).
  await countAndClose(
    ctx,
    { id: absentShift, night_id: n.id, holder_member_id: absent },
    p.cashCountId,
    0,
  );
  await ctx.c.query(
    `INSERT INTO club.shift (club_id, id, night_id, counter_id, holder_member_id, kind, opened_at,
       previous_shift_id, operation_id, handover_type, handover_reason)
     VALUES ($1, $2, $3, $4, $5, 'regular', $6, $7, $8, 'forced', $9)`,
    [
      ctx.clubId,
      p.newShiftId,
      n.id,
      h.counter_id,
      p.incomingMemberId,
      ctx.at,
      absentShift,
      ctx.env.id,
      p.reason,
    ],
  );
  let newTransfer: string | null = null;
  if (t && transferId) {
    // L'argent ne bouge pas : il reste en transit au nom du sortant ; seule sa destination change.
    await ctx.c.query(
      `UPDATE club.money_transfer SET status = 'rerouted', note = $3, received_by = $4, received_at = $5
        WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, transferId, p.reason, ctx.actor, ctx.at],
    );
    const to = await ctx.ledger.account('drawer', { shift: p.newShiftId });
    await ctx.c.query(
      `INSERT INTO club.money_transfer (club_id, id, night_id, kind, from_account_id, to_account_id, transit_account_id,
         amount_declared_fg, declared_by, declared_at, declare_tx_id, operation_id)
       VALUES ($1, $2, $3, 'shift_handover', $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ctx.clubId,
        p.transferId,
        n.id,
        t.from_account_id,
        to,
        t.transit_account_id,
        t.amount_declared_fg,
        t.declared_by,
        t.declared_at,
        t.declare_tx_id,
        t.operation_id,
      ],
    );
    newTransfer = p.transferId;
  }
  await ctx.c.query(
    `INSERT INTO club.handover_reroute (club_id, id, night_id, handover_id, absent_member_id, absent_shift_id,
       incoming_member_id, new_shift_id, old_transfer_id, new_transfer_id, reason, decided_by, decided_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      ctx.clubId,
      p.rerouteId,
      n.id,
      p.handoverId,
      absent,
      absentShift,
      p.incomingMemberId,
      p.newShiftId,
      transferId,
      newTransfer,
      p.reason,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  await ctx.audit(
    'shift.handover_reroute',
    'shift_handover',
    p.handoverId,
    { absent, incoming: p.incomingMemberId, newShiftId: p.newShiftId },
    p.reason,
  );
  return {
    nightId: n.id,
    result: { newShiftId: p.newShiftId, transferId: newTransfer, absentMemberId: absent },
  };
}
