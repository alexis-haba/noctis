// Argent : paiements (jamais au-delà du dû), confirmations, transferts en deux temps (D6), crédits, dépenses.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import { lateCashOf } from '../late-cash.ts';
import { checkAuthorization } from './authorization.ts';
import type { HandlerResult } from './types.ts';

interface PaymentLedgerInput {
  paymentId: string;
  nightId: string;
  tabId: string | null;
  orderId: string | null;
  method: 'cash' | 'mobile_money' | 'card' | 'bank';
  amountFg: number;
  allocations: { lineId: string; amountFg: number }[];
  shiftId: string | null;
  receivable: string;
  moneyAccountId?: string | undefined;
  reference?: string | undefined;
}

/**
 * Espèces : confirmées à la saisie (l'argent est dans la main de la personne nommée, compte non négatif).
 * Mobile money, carte, virement : « déclaré » jusqu'à confirmation par un validateur — rien n'est imputé avant.
 */
export async function recordPaymentLedger(
  ctx: OpContext,
  i: PaymentLedgerInput,
): Promise<'confirmed' | 'declared'> {
  const sum = i.allocations.reduce((a, x) => a + x.amountFg, 0);
  if (sum !== i.amountFg)
    fail('ALLOCATION_MISMATCH', 'La somme des imputations doit égaler le montant', {
      sum,
      amount: i.amountFg,
    });
  const immediate = i.method === 'cash';
  let tx: string | null = null;
  if (immediate) {
    // L'écriture précède la ligne de paiement : un paiement confirmé n'est plus jamais modifié.
    const cash = i.shiftId
      ? await ctx.ledger.account('drawer', { shift: i.shiftId })
      : await ctx.ledger.account('waiter_cash', { member: ctx.actor, night: i.nightId });
    await ctx.ledger.lock(cash, i.receivable);
    tx = await ctx.ledger.post(
      'payment',
      {
        nightId: i.nightId,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['payment', i.paymentId],
      },
      [
        { account: cash, amount: i.amountFg },
        { account: i.receivable, amount: -i.amountFg },
      ],
    );
  }
  await ctx.c.query(
    `INSERT INTO club.payment (club_id, id, night_id, tab_id, order_id, method, amount_fg, received_by, shift_id, money_account_id,
       reference, status, confirmed_by, confirmed_at, occurred_at, ledger_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      ctx.clubId,
      i.paymentId,
      i.nightId,
      i.tabId,
      i.orderId,
      i.method,
      i.amountFg,
      ctx.actor,
      i.shiftId,
      i.moneyAccountId ?? null,
      i.reference ?? null,
      immediate ? 'confirmed' : 'declared',
      immediate ? ctx.actor : null,
      immediate ? ctx.at : null,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  if (!immediate) return 'declared';
  await allocate(ctx, i.paymentId, i.allocations, { tabId: i.tabId, orderId: i.orderId });
  return 'confirmed';
}

/** Imputation sur des lignes : chaque ligne est verrouillée ; le CHECK refuse tout dépassement du dû. */
async function allocate(
  ctx: OpContext,
  paymentId: string,
  allocations: { lineId: string; amountFg: number }[],
  owner: { tabId: string | null; orderId: string | null },
): Promise<void> {
  for (const a of [...allocations].sort((x, y) => x.lineId.localeCompare(y.lineId))) {
    const l = await ctx.one<{ tab_id: string | null; order_id: string; status: string }>(
      'SELECT tab_id, order_id, status FROM club.order_line WHERE club_id = $1 AND id = $2',
      [ctx.clubId, a.lineId],
      'Ligne',
    );
    if ((owner.tabId && l.tab_id !== owner.tabId) || (!owner.tabId && l.order_id !== owner.orderId))
      fail('VALIDATION', 'Ligne hors de cette facture', { lineId: a.lineId });
    if (l.status === 'pending' || l.status === 'refused')
      fail('LINE_STATE', 'Ligne non acceptée', { lineId: a.lineId });
    await ctx.c.query(
      'INSERT INTO club.payment_allocation (club_id, payment_id, line_id, amount_fg) VALUES ($1, $2, $3, $4)',
      [ctx.clubId, paymentId, a.lineId, a.amountFg],
    );
  }
}

export async function paymentRecord(
  ctx: OpContext,
  p: Payload<'payment.record'>,
): Promise<HandlerResult> {
  const t = await ctx.one<{
    id: string;
    night_id: string;
    holder_member_id: string;
    status: string;
  }>(
    'SELECT id, night_id, holder_member_id, status FROM club.tab WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.tabId],
    'Facture',
  );
  const n = await ctx.night(t.night_id, { mode: 'followup' });
  const shift = await ctx.heldShift(n.id);
  const own = t.holder_member_id === ctx.actor;
  await ctx.require('s15.selectionner_les_commandes_a_regler', {
    nightId: n.id,
    ownRecord: own,
    assigned: shift !== undefined,
  });
  if (p.method === 'cash' && !shift)
    await ctx.require('s14.declarer_des_especes_recues', { nightId: n.id, ownRecord: own });
  // D6 : un comptoir n'encaisse que ses propres lignes. Encaisser pour plusieurs comptoirs relève de la
  // formule Pro avec accord (S63, Lot 7.1). Le serveur, lui, peut recevoir le total puis déposer chaque part.
  if (shift) {
    const others = await ctx.q(
      `SELECT 1 FROM club.order_line WHERE club_id = $1 AND id = ANY($2::uuid[]) AND counter_id <> $3 LIMIT 1`,
      [ctx.clubId, p.allocations.map((a) => a.lineId), shift.counter_id],
    );
    if (others.length > 0)
      await ctx.require('s63.encaisser_pour_plusieurs_comptoirs', {
        nightId: n.id,
        assigned: true,
      });
  }
  const receivable = await ctx.ledger.account('tab_receivable', { ref: t.id });
  const status = await recordPaymentLedger(ctx, {
    paymentId: p.paymentId,
    nightId: n.id,
    tabId: t.id,
    orderId: null,
    method: p.method,
    amountFg: p.amountFg,
    allocations: p.allocations,
    shiftId: shift?.id ?? null,
    receivable,
    moneyAccountId: p.moneyAccountId,
    reference: p.reference,
  });
  return { nightId: n.id, result: { status } };
}

export async function paymentConfirm(
  ctx: OpContext,
  p: Payload<'payment.confirm'>,
): Promise<HandlerResult> {
  const pay = await ctx.one<{
    id: string;
    night_id: string;
    tab_id: string | null;
    order_id: string | null;
    amount_fg: number;
    status: string;
    method: string;
    money_account_id: string | null;
    received_by: string;
    operation_id: string;
  }>(
    `SELECT id, night_id, tab_id, order_id, amount_fg, status, method, money_account_id, received_by, operation_id
       FROM club.payment WHERE club_id = $1 AND id = $2 FOR UPDATE`,
    [ctx.clubId, p.paymentId],
    'Paiement',
  );
  const n = await ctx.night(pay.night_id, { mode: 'read' });
  if (n.status === 'closed_final' && ctx.regularizing !== n.id)
    fail('PERIOD_CLOSED', 'Soirée clôturée définitivement', { nightId: n.id });
  if (pay.status !== 'declared') fail('ALREADY_DONE', `Paiement déjà ${pay.status}`);
  const shift = await ctx.heldShift(n.id);
  await ctx.require('s14.confirmer_un_depot_en_caisse', {
    nightId: n.id,
    assigned:
      shift !== undefined || (await ctx.missionCovers('payment_validator', { nightId: n.id })),
  });
  if (pay.received_by === ctx.actor)
    fail('SAME_PERSON', 'Le déclarant ne confirme pas son propre paiement');
  if (!p.accept) {
    await ctx.c.query(
      `UPDATE club.payment SET status = 'rejected', confirmed_by = $3, confirmed_at = $4, reject_reason = $5 WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, pay.id, ctx.actor, ctx.at, p.reason ?? 'Non reçu'],
    );
    return { nightId: n.id, result: { status: 'rejected' } };
  }
  // Les imputations d'origine sont relues dans l'opération de déclaration (immuable).
  const op = await ctx.one<{ payload: Payload<'payment.record'> }>(
    'SELECT payload FROM club.operation WHERE club_id = $1 AND id = $2',
    [ctx.clubId, pay.operation_id],
    'Déclaration',
  );
  const kind = pay.method === 'bank' ? 'bank' : 'mobile';
  const target = await ctx.ledger.account(kind, {
    money: pay.money_account_id ?? undefined,
    night: pay.money_account_id ? undefined : n.id,
  });
  const receivable = await ctx.ledger.account('tab_receivable', {
    ref: pay.tab_id ?? pay.order_id ?? undefined,
  });
  await ctx.ledger.lock(target, receivable);
  const tx = await ctx.ledger.post(
    'payment',
    { nightId: n.id, occurredAt: ctx.at, operationId: ctx.env.id, source: ['payment', pay.id] },
    [
      { account: target, amount: pay.amount_fg },
      { account: receivable, amount: -pay.amount_fg },
    ],
  );
  await ctx.c.query(
    `UPDATE club.payment SET status = 'confirmed', confirmed_by = $3, confirmed_at = $4, ledger_tx_id = $5 WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, pay.id, ctx.actor, ctx.at, tx],
  );
  await allocate(ctx, pay.id, op.payload.allocations, { tabId: pay.tab_id, orderId: pay.order_id });
  return { nightId: n.id, result: { status: 'confirmed' } };
}

/** D6 : remise déclarée → l'argent est « en transit » au nom de l'émetteur jusqu'à la réception comptée. */
export async function moneyTransferDeclare(
  ctx: OpContext,
  p: Payload<'money.transfer.declare'>,
): Promise<HandlerResult> {
  const n = await ctx.night(p.nightId, { mode: 'read' });
  // D77 après la définitive : des espèces arrivées par régularisation (D76) chez un serveur ou dans un tiroir déjà
  // compté ne restent jamais sans issue. Leur détenteur les dépose au coffre, en deux temps ; rien d'autre ne passe.
  const afterFinal = n.status === 'closed_final' && ctx.regularizing !== n.id;
  if (afterFinal && p.kind !== 'safe_deposit')
    fail('PERIOD_CLOSED', 'Soirée clôturée définitivement', { nightId: n.id });
  let from: string;
  let to: string;
  if (afterFinal && !p.fromShiftId) {
    if (!p.toMoneyAccountId) fail('VALIDATION', 'Coffre requis');
    await ctx.require('s41.rendre_ses_comptes', { nightId: n.id, ownRecord: true });
    from = await ctx.ledger.account('waiter_cash', { member: ctx.actor, night: n.id });
    to = await ctx.ledger.account('safe', { money: p.toMoneyAccountId });
    if ((await ctx.ledger.balance(from)).qty < p.amountFg)
      fail('PERIOD_CLOSED', 'Soirée clôturée définitivement', { nightId: n.id });
  } else if (p.kind === 'cash_handover') {
    if (!p.toShiftId) fail('VALIDATION', 'Poste destinataire requis');
    if (!p.fromShiftId)
      await ctx.require('s41.rendre_ses_comptes', { nightId: n.id, ownRecord: true });
    if (p.fromShiftId) {
      // D74 : argent arrivé dans un tiroir déjà compté (saisie tardive) : son ancien titulaire le remet.
      const old = await ctx.one<{ holder_member_id: string; closed: boolean }>(
        'SELECT holder_member_id, closed_at IS NOT NULL AS closed FROM club.shift WHERE club_id = $1 AND id = $2',
        [ctx.clubId, p.fromShiftId],
        'Poste',
      );
      await ctx.require('s23.confirmer_la_sortie_de_son_tiroir', {
        nightId: n.id,
        assigned: old.holder_member_id === ctx.actor,
      });
      if (old.holder_member_id !== ctx.actor)
        fail('RIGHT_DENIED', 'Seul l’ancien titulaire remet l’argent de son tiroir');
      if (!old.closed) fail('VALIDATION', 'Tiroir encore ouvert : il se compte à la clôture');
      if (p.fromShiftId === p.toShiftId) fail('VALIDATION', 'Poste destinataire identique');
      from = await ctx.ledger.account('drawer', { shift: p.fromShiftId });
    } else from = await ctx.ledger.account('waiter_cash', { member: ctx.actor, night: n.id });
    to = await ctx.ledger.account('drawer', { shift: p.toShiftId });
  } else {
    if (!p.fromShiftId || !p.toMoneyAccountId) fail('VALIDATION', 'Poste et coffre requis');
    const s = await ctx.one<{ holder_member_id: string }>(
      'SELECT holder_member_id FROM club.shift WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.fromShiftId],
      'Poste',
    );
    await ctx.require('s23.confirmer_la_sortie_de_son_tiroir', {
      nightId: n.id,
      assigned: s.holder_member_id === ctx.actor,
    });
    if (afterFinal) {
      if (s.holder_member_id !== ctx.actor)
        fail('RIGHT_DENIED', 'Seul l’ancien titulaire dépose l’argent de son tiroir');
      const late = (await lateCashOf(ctx.c, ctx.clubId, n.id)).find(
        (l) => l.shiftId === p.fromShiftId,
      );
      // Rien d'arrivé après le comptage : la saisie relève de la régularisation (quarantaine, D76).
      if ((late?.amountFg ?? 0) < p.amountFg)
        fail(
          'PERIOD_CLOSED',
          'Après la définitive, seules les espèces arrivées après le comptage se déposent',
          {
            heldFg: late?.amountFg ?? 0,
          },
        );
    }
    from = await ctx.ledger.account('drawer', { shift: p.fromShiftId });
    to = await ctx.ledger.account('safe', { money: p.toMoneyAccountId });
  }
  const transit = await ctx.ledger.account('transit', { member: ctx.actor, night: n.id });
  await ctx.ledger.lock(from, transit);
  const b = await ctx.ledger.balance(from);
  if (b.qty < p.amountFg)
    fail('FUNDS_INSUFFICIENT', 'Montant supérieur aux espèces détenues', { heldFg: b.qty });
  const tx = await ctx.ledger.post(
    'money_transfer_declare',
    {
      nightId: n.id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['money_transfer', p.transferId],
    },
    [
      { account: from, amount: -p.amountFg },
      { account: transit, amount: p.amountFg },
    ],
  );
  await ctx.c.query(
    `INSERT INTO club.money_transfer (club_id, id, night_id, kind, from_account_id, to_account_id, transit_account_id,
       amount_declared_fg, declared_by, declared_at, declare_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      ctx.clubId,
      p.transferId,
      n.id,
      p.kind,
      from,
      to,
      transit,
      p.amountFg,
      ctx.actor,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  return { nightId: n.id, result: { status: 'declared' } };
}

export async function moneyTransferConfirm(
  ctx: OpContext,
  p: Payload<'money.transfer.confirm'>,
): Promise<HandlerResult> {
  const t = await ctx.one<{
    id: string;
    night_id: string;
    kind: string;
    to_account_id: string;
    transit_account_id: string;
    amount_declared_fg: number;
    status: string;
    declared_by: string;
  }>(
    `SELECT id, night_id, kind, to_account_id, transit_account_id, amount_declared_fg, status, declared_by
       FROM club.money_transfer WHERE club_id = $1 AND id = $2 FOR UPDATE`,
    [ctx.clubId, p.transferId],
    'Transfert',
  );
  const n = await ctx.night(t.night_id, { mode: 'read' });
  if (n.status === 'closed_final' && ctx.regularizing !== n.id && t.kind !== 'safe_deposit')
    fail('PERIOD_CLOSED', 'Soirée clôturée définitivement', { nightId: n.id });
  if (t.status !== 'declared') fail('ALREADY_DONE', 'Transfert déjà confirmé');
  if (t.declared_by === ctx.actor)
    fail('SAME_PERSON', "L'émetteur ne confirme pas sa propre remise");
  if (t.kind === 'cash_handover' || t.kind === 'shift_handover') {
    const to = await ctx.one<{ shift_id: string }>(
      'SELECT shift_id FROM club.ledger_account WHERE club_id = $1 AND id = $2',
      [ctx.clubId, t.to_account_id],
      'Caisse',
    );
    const s = await ctx.one<{ holder_member_id: string }>(
      'SELECT holder_member_id FROM club.shift WHERE club_id = $1 AND id = $2',
      [ctx.clubId, to.shift_id],
      'Poste',
    );
    await ctx.require('s14.confirmer_un_depot_en_caisse', {
      nightId: n.id,
      assigned: s.holder_member_id === ctx.actor,
    });
  } else {
    await ctx.require('s23.collecter_les_especes_disponibles', { nightId: n.id });
  }
  const variance = p.amountReceivedFg - t.amount_declared_fg;
  const varianceAcct = await ctx.ledger.account('cash_variance', { night: n.id });
  await ctx.ledger.lock(t.transit_account_id, t.to_account_id, varianceAcct);
  const tx = await ctx.ledger.post(
    'money_transfer_receive',
    {
      nightId: n.id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['money_transfer', t.id],
    },
    [
      { account: t.transit_account_id, amount: -t.amount_declared_fg },
      { account: t.to_account_id, amount: p.amountReceivedFg },
      { account: varianceAcct, amount: -variance },
    ],
  );
  await ctx.c.query(
    `UPDATE club.money_transfer SET amount_received_fg = $3, variance_fg = $4, status = $5, received_by = $6, received_at = $7,
       note = $8, receive_tx_id = $9, receive_operation_id = $10 WHERE club_id = $1 AND id = $2`,
    [
      ctx.clubId,
      t.id,
      p.amountReceivedFg,
      variance,
      variance === 0 ? 'received' : 'to_review',
      ctx.actor,
      ctx.at,
      p.note ?? null,
      tx,
      ctx.env.id,
    ],
  );
  if (variance !== 0) {
    // Écart au nom de celui dont l'argent était en transit (l'émetteur ; le sortant pour une relève).
    const responsible =
      (
        await ctx.one<{ member_id: string | null }>(
          'SELECT member_id FROM club.ledger_account WHERE club_id = $1 AND id = $2',
          [ctx.clubId, t.transit_account_id],
          'Compte',
        )
      ).member_id ?? t.declared_by;
    await ctx.c.query(
      `INSERT INTO club.cash_variance (club_id, night_id, account_id, amount_fg, source, source_id, responsible_member_id, ledger_tx_id)
       VALUES ($1, $2, $3, $4, 'transfer', $5, $6, $7)`,
      [ctx.clubId, n.id, t.transit_account_id, variance, t.id, responsible, tx],
    );
  }
  return {
    nightId: n.id,
    result: { status: variance === 0 ? 'received' : 'to_review', varianceFg: variance },
  };
}

/** S25 : crédit accordé par une personne habilitée, enregistré par le titulaire ; jamais sans nom. */
export async function creditGrant(
  ctx: OpContext,
  p: Payload<'credit.grant'>,
): Promise<HandlerResult> {
  const t = await ctx.one<{ id: string; night_id: string; holder_member_id: string }>(
    'SELECT id, night_id, holder_member_id FROM club.tab WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.tabId],
    'Facture',
  );
  const n = await ctx.night(t.night_id, { mode: 'followup' });
  await ctx.require('s25.enregistrer_le_credit_autorise', {
    nightId: n.id,
    ownRecord: t.holder_member_id === ctx.actor,
    assigned: (await ctx.heldShift(n.id)) !== undefined,
  });
  const amount = p.allocations.reduce((a, x) => a + x.amountFg, 0);
  // D34 : accord nominatif vérifié (en son nom propre, confirmation personnelle ou code à usage unique).
  const auth = await checkAuthorization(ctx, 's25.accorder_un_credit', p.authorization, {
    nightId: n.id,
    amountFg: amount,
  });
  const receivable = await ctx.ledger.account('tab_receivable', { ref: t.id });
  const credit = await ctx.ledger.account('customer_credit', { ref: p.creditId });
  await ctx.ledger.lock(receivable, credit);
  const tx = await ctx.ledger.post(
    'credit_grant',
    {
      nightId: n.id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['customer_credit', p.creditId],
    },
    [
      { account: credit, amount },
      { account: receivable, amount: -amount },
    ],
  );
  await ctx.c.query(
    `INSERT INTO club.customer_credit (club_id, id, night_id, tab_id, customer_name, customer_phone, amount_fg, due_date,
       granted_by, granted_at, ledger_tx_id, operation_id, authorization_mode, approval_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      ctx.clubId,
      p.creditId,
      n.id,
      t.id,
      p.customerName,
      p.customerPhone ?? null,
      amount,
      p.dueDate ?? null,
      auth.by,
      ctx.at,
      tx,
      ctx.env.id,
      auth.mode,
      auth.approvalId,
    ],
  );
  for (const a of [...p.allocations].sort((x, y) => x.lineId.localeCompare(y.lineId))) {
    const l = await ctx.one<{ tab_id: string | null; status: string }>(
      'SELECT tab_id, status FROM club.order_line WHERE club_id = $1 AND id = $2',
      [ctx.clubId, a.lineId],
      'Ligne',
    );
    if (l.tab_id !== t.id) fail('VALIDATION', 'Ligne hors de cette facture');
    if (l.status === 'pending' || l.status === 'refused') fail('LINE_STATE', 'Ligne non acceptée');
    await ctx.c.query(
      'INSERT INTO club.credit_allocation (club_id, credit_id, line_id, amount_fg) VALUES ($1, $2, $3, $4)',
      [ctx.clubId, p.creditId, a.lineId, a.amountFg],
    );
  }
  return { nightId: n.id, result: { amountFg: amount } };
}

export async function expenseRecord(
  ctx: OpContext,
  p: Payload<'expense.record'>,
): Promise<HandlerResult> {
  let from: string;
  let assigned = false;
  if (p.fromShiftId) {
    const s = await ctx.one<{ holder_member_id: string }>(
      'SELECT holder_member_id FROM club.shift WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.fromShiftId],
      'Poste',
    );
    assigned = s.holder_member_id === ctx.actor;
    from = await ctx.ledger.account('drawer', { shift: p.fromShiftId });
  } else if (p.fromMoneyAccountId) {
    from = await ctx.ledger.account('safe', { money: p.fromMoneyAccountId });
  } else {
    return fail('VALIDATION', 'Source de la dépense requise');
  }
  if (p.nightId) {
    const n = await ctx.night(p.nightId, { mode: 'read' });
    if (n.status === 'closed_final' && ctx.regularizing !== n.id)
      fail('PERIOD_CLOSED', 'Soirée clôturée définitivement', { nightId: n.id });
  }
  await ctx.require('s24.saisir_une_depense', {
    assigned,
    ...(p.nightId ? { nightId: p.nightId } : {}),
  });
  const exp = await ctx.ledger.account('expenses', { night: p.nightId });
  await ctx.ledger.lock(from, exp);
  const b = await ctx.ledger.balance(from);
  if (b.qty < p.amountFg)
    fail('FUNDS_INSUFFICIENT', 'Caisse insuffisante pour cette dépense', { heldFg: b.qty });
  const tx = await ctx.ledger.post(
    'expense',
    {
      nightId: p.nightId ?? null,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      source: ['expense', p.expenseId],
    },
    [
      { account: from, amount: -p.amountFg },
      { account: exp, amount: p.amountFg },
    ],
  );
  await ctx.c.query(
    `INSERT INTO club.expense (club_id, id, night_id, category, description, amount_fg, paid_from_account, recorded_by, occurred_at,
       ledger_tx_id, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      p.expenseId,
      p.nightId ?? null,
      p.category,
      p.description,
      p.amountFg,
      from,
      ctx.actor,
      ctx.at,
      tx,
      ctx.env.id,
    ],
  );
  return { nightId: p.nightId ?? null, result: { amountFg: p.amountFg } };
}

/**
 * D74 : examen d'un écart de caisse ou de stock. Contestation (personne concernée), recomptage journalisé
 * d'une caisse reçue (titulaire du poste qui l'a reçue, tant qu'il est ouvert) et arbitrage nommé (gérant
 * principal ou patron, jamais sur son propre écart). Aucun geste ne crée de dette ni de retenue (D18).
 */
export async function varianceReview(
  ctx: OpContext,
  p: Payload<'variance.review'>,
): Promise<HandlerResult> {
  const table = p.kind === 'cash' ? 'club.cash_variance' : 'club.stock_variance';
  const v = await ctx.one<{
    id: string;
    night_id: string | null;
    status: string;
    source: string;
    source_id: string;
    responsible: string | null;
  }>(
    `SELECT id, night_id, status, source, source_id, ${p.kind === 'cash' ? 'responsible_member_id' : 'NULL::uuid'} AS responsible
       FROM ${table} WHERE club_id = $1 AND id = $2 FOR UPDATE`,
    [ctx.clubId, p.varianceId],
    'Écart',
  );
  if (v.status === 'explained') fail('ALREADY_DONE', 'Écart déjà arbitré');
  const role = await ctx.role();
  const transfer =
    p.kind === 'cash' && v.source === 'transfer'
      ? await ctx.one<{
          declared_by: string;
          received_by: string | null;
          to_account_id: string;
          amount_received_fg: number | null;
        }>(
          'SELECT declared_by, received_by, to_account_id, amount_received_fg FROM club.money_transfer WHERE club_id = $1 AND id = $2',
          [ctx.clubId, v.source_id],
          'Remise',
        )
      : null;
  let recount: { fg: number; delta: number; tx: string } | null = null;
  if (p.action === 'contest') {
    const involved = [v.responsible, transfer?.declared_by, transfer?.received_by];
    if (!involved.includes(ctx.actor) && role !== 'head_manager' && role !== 'manager')
      fail('RIGHT_DENIED', 'Seule une personne concernée conteste un écart');
  } else if (p.action === 'recount') {
    const tr =
      transfer ?? fail('VALIDATION', 'Recomptage : seulement une caisse reçue (remise ou relève)');
    const recountFg = p.recountFg ?? fail('VALIDATION', 'Recomptage : nouveau montant requis');
    const to = await ctx.one<{ shift_id: string }>(
      'SELECT shift_id FROM club.ledger_account WHERE club_id = $1 AND id = $2',
      [ctx.clubId, tr.to_account_id],
      'Caisse',
    );
    const sh = await ctx.one<{ holder_member_id: string; closed: boolean }>(
      'SELECT holder_member_id, closed_at IS NOT NULL AS closed FROM club.shift WHERE club_id = $1 AND id = $2',
      [ctx.clubId, to.shift_id],
      'Poste',
    );
    if (sh.holder_member_id !== ctx.actor)
      fail('RIGHT_DENIED', 'Le recomptage revient au titulaire de la caisse qui a reçu');
    if (sh.closed) fail('PERIOD_CLOSED', 'Caisse déjà clôturée : arbitrage seulement');
    // Base : dernier montant constaté (réception, puis recomptages successifs).
    const last = await ctx.q<{ fg: number }>(
      `SELECT recount_fg AS fg FROM club.variance_review WHERE club_id = $1 AND variance_kind = 'cash'
         AND variance_id = $2 AND action = 'recount' ORDER BY reviewed_at DESC, id DESC LIMIT 1`,
      [ctx.clubId, v.id],
    );
    const base = last[0]?.fg ?? tr.amount_received_fg ?? 0;
    const delta = recountFg - base;
    const varianceAcct = await ctx.ledger.account('cash_variance', { night: v.night_id ?? '' });
    await ctx.ledger.lock(tr.to_account_id, varianceAcct);
    if (delta < 0) {
      const b = await ctx.ledger.balance(tr.to_account_id);
      if (b.qty < -delta) fail('FUNDS_INSUFFICIENT', 'Caisse insuffisante pour ce recomptage');
    }
    const tx = await ctx.ledger.post(
      'variance_recount',
      {
        nightId: v.night_id,
        occurredAt: ctx.at,
        operationId: ctx.env.id,
        source: ['variance_review', p.reviewId],
      },
      [
        { account: tr.to_account_id, amount: delta },
        { account: varianceAcct, amount: -delta },
      ],
    );
    recount = { fg: recountFg, delta, tx };
  } else {
    if (!p.decision) fail('VALIDATION', 'Arbitrage : décision obligatoire');
    if (role !== 'owner' && role !== 'partner')
      await ctx.require('s41.consolider_et_verrouiller_la_soiree', {
        ...(v.night_id ? { nightId: v.night_id } : {}),
      });
    if (v.responsible === ctx.actor || transfer?.declared_by === ctx.actor)
      fail('SAME_PERSON', 'On n’arbitre pas son propre écart');
    await ctx.c.query(
      `UPDATE ${table} SET status = 'explained', explanation = $3, reviewed_by = $4, reviewed_at = $5
        WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, v.id, `${p.decision} : ${p.note}`, ctx.actor, ctx.at],
    );
  }
  await ctx.c.query(
    `INSERT INTO club.variance_review (club_id, id, variance_kind, variance_id, action, note, recount_fg, delta_fg,
       decision, ledger_tx_id, reviewed_by, reviewed_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      ctx.clubId,
      p.reviewId,
      p.kind,
      v.id,
      p.action,
      p.note,
      recount?.fg ?? null,
      recount?.delta ?? null,
      p.action === 'arbitrate' ? (p.decision ?? null) : null,
      recount?.tx ?? null,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  return {
    nightId: v.night_id,
    result: { action: p.action, ...(recount ? { deltaFg: recount.delta } : {}) },
  };
}
