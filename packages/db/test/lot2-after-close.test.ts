// D83 : aucun reste dû sans qualification à la clôture définitive (payé, crédit client autorisé ou impayé à suivre,
// la créance restant au registre). D76 : après la définitive, une saisie légitime se régularise (rejouée au nom
// et à l'heure de son auteur, rapport complémentaire, rapport définitif intact) ; un doublon possible est signalé.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { heldCashOf } from '../src/index.ts';
import {
  Device,
  apply,
  balanceOf,
  fx,
  newId,
  ok,
  openNight,
  pools,
  product,
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const skol = product(club, 'skol');
const waiterId = club.waiters[0]!;
const waiter = new Device(club.id, waiterId);
let n: Night;
let unpaid: Awaited<ReturnType<typeof quickOrder>>;
let dupOrder: ReturnType<Device['op']>;
let latePayment: ReturnType<Device['op']>;
let dupPayment: ReturnType<Device['op']>;

const closeAll = async () => {
  for (const ct of club.counters) {
    const shiftId = n.shifts.get(ct.id)!;
    const bal = await balanceOf(admin, club.id, 'drawer', { shift_id: shiftId });
    await ok(
      app,
      n.managerDevices
        .get(ct.id)!
        .op('shift.close', { shiftId, cashCountId: newId(), countedCashFg: bal }),
    );
  }
};

beforeAll(async () => {
  n = await openNight(app, admin, club, 'D83 impayés');
  await ok(
    app,
    n.gp.op('stock.receive', {
      receiptId: newId(),
      locationId: club.counters[0]!.shelfId,
      lines: [{ productId: skol.id, qty: 20, unitCostFg: skol.unitCostFg }],
    }),
  );
  unpaid = await quickOrder(app, n, waiter, { qty: 2, tableIndex: 4 });
  await ok(
    app,
    n.gp.op('line.serve', {
      items: [{ lineId: unpaid.lineId, acceptQty: 2, deliverQty: 2, deliveryId: newId() }],
    }),
  );
  // Le serveur a encaissé hors ligne avant la fin ; son téléphone ne se reconnecte qu'après la définitive.
  latePayment = new Device(club.id, waiterId).op(
    'payment.record',
    {
      paymentId: newId(),
      tabId: unpaid.tabId,
      method: 'cash',
      amountFg: unpaid.amountFg,
      allocations: [{ lineId: unpaid.lineId, amountFg: unpaid.amountFg }],
    },
    { at: new Date(Date.now() - 120_000), offline: true },
  );
  // Le même encaissement, resté aussi sur un second téléphone : doublon possible.
  dupPayment = new Device(club.id, waiterId).op(
    'payment.record',
    { ...(latePayment.payload as Record<string, unknown>), paymentId: newId() },
    { at: new Date(Date.now() - 110_000), offline: true },
  );
  // Commande saisie deux fois : en ligne (appliquée), puis la même, restée sur un autre téléphone.
  const tableId = club.tables[6]!.id;
  const tabId = newId();
  await ok(
    app,
    waiter.op('order.create', {
      orderId: newId(),
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId, isNew: true, tableId },
      lines: [{ lineId: newId(), saleFormatId: skol.formatId, qty: 1 }],
    }),
  );
  dupOrder = new Device(club.id, waiterId).op(
    'order.create',
    {
      orderId: newId(),
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId: newId(), isNew: true, tableId },
      lines: [{ lineId: newId(), saleFormatId: skol.formatId, qty: 1 }],
    },
    { at: new Date(Date.now() - 60_000), offline: true },
  );
  const pending = await sql<{ id: string }>(
    admin,
    "SELECT id FROM club.order_line WHERE night_id = $1 AND status = 'pending'",
    [n.nightId],
  );
  await ok(
    app,
    n.gp.op('line.decide', {
      decisions: pending.map((l) => ({ lineId: l.id, accept: false, reason: 'Rupture' })),
    }),
  );
});
afterAll(close);

describe('D83 · impayés qualifiés avant la clôture définitive', () => {
  it('reste dû non qualifié : la définitive est bloquée ; le gérant principal qualifie, la créance reste', async () => {
    await ok(app, n.gp.op('night.end_service', { nightId: n.nightId }));
    await closeAll();
    await ok(app, n.gp.op('night.close_provisional', { nightId: n.nightId }));
    const blocked = await apply(app, n.gp.op('night.close_final', { nightId: n.nightId }));
    expect(blocked.errorCode).toBe('CLOSING_BLOCKED');
    expect(blocked.result).toMatchObject({ unpaid_tabs: 1 });
    const denied = await apply(
      app,
      waiter.op('tab.unpaid', { caseId: newId(), tabId: unpaid.tabId, reason: 'Client parti' }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    const q = await ok(
      app,
      n.gp.op('tab.unpaid', {
        caseId: newId(),
        tabId: unpaid.tabId,
        reason: 'Client parti sans payer, connu du serveur',
      }),
    );
    expect(q.result).toMatchObject({ amountFg: unpaid.amountFg });
    const again = await apply(
      app,
      n.gp.op('tab.unpaid', { caseId: newId(), tabId: unpaid.tabId, reason: 'Deuxième fois' }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
    const [c] = await sql<{ responsible_member_id: string; status: string }>(
      admin,
      'SELECT responsible_member_id, status FROM club.unpaid_case WHERE tab_id = $1',
      [unpaid.tabId],
    );
    expect(c).toMatchObject({ responsible_member_id: waiterId, status: 'to_follow' });
    // Aucune dette personnelle : la créance client reste entière au registre.
    expect(await balanceOf(admin, club.id, 'staff_debt')).toBe(0);
    await ok(app, n.gp.op('night.close_final', { nightId: n.nightId }));
  });
});

describe('D76 · saisies reçues après la clôture définitive', () => {
  it('doublon possible signalé puis refusé ; saisie légitime régularisée ; rapport définitif intact', async () => {
    const [finalBefore] = await sql<{ figures_hash: string }>(
      admin,
      "SELECT figures_hash FROM club.closing_report WHERE night_id = $1 AND kind = 'final'",
      [n.nightId],
    );
    const dup = await apply(app, dupOrder);
    expect(dup).toMatchObject({ status: 'quarantined', errorCode: 'PERIOD_CLOSED' });
    const flagged = await apply(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: dup.id,
        resolution: 'applied_as_exception',
        note: 'Commande arrivée tard',
      }),
    );
    // Une commande ouvrirait des lignes à décider sur une soirée verrouillée : refus motivé seulement.
    expect(flagged).toMatchObject({ errorCode: 'VALIDATION' });
    await ok(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: dup.id,
        resolution: 'rejected_with_reason',
        note: 'Doublon de la commande saisie en ligne',
      }),
    );
    const pay = await apply(app, latePayment);
    expect(pay).toMatchObject({ status: 'quarantined', errorCode: 'PERIOD_CLOSED' });
    // Un serveur ne régularise pas.
    const denied = await apply(
      app,
      waiter.op('quarantine.resolve', {
        operationId: pay.id,
        resolution: 'applied_as_exception',
        note: 'Je régularise',
      }),
    );
    expect(denied.status).not.toBe('applied');
    const done = await ok(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: pay.id,
        resolution: 'applied_as_exception',
        note: 'Encaissement réel avant la fin, téléphone reconnecté le lendemain',
      }),
    );
    expect(done.result['report']).toMatchObject({ version: 1 });
    // Le même encaissement reçu d'un second téléphone : signalé comme doublon possible, puis refusé.
    const dp = await apply(app, dupPayment);
    expect(dp).toMatchObject({ status: 'quarantined', errorCode: 'PERIOD_CLOSED' });
    const dpFlag = await apply(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: dp.id,
        resolution: 'applied_as_exception',
        note: 'Encaissement tardif',
      }),
    );
    expect(dpFlag.errorCode).toBe('POSSIBLE_DUPLICATE');
    await ok(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: dp.id,
        resolution: 'rejected_with_reason',
        note: 'Même encaissement déjà régularisé',
      }),
    );
    // Paiement appliqué au nom du serveur ; l'argent est chez lui, la créance soldée.
    const [line] = await sql<{ paid_fg: number }>(
      admin,
      'SELECT paid_fg FROM club.order_line WHERE id = $1',
      [unpaid.lineId],
    );
    expect(Number(line?.paid_fg)).toBe(unpaid.amountFg);
    const [payment] = await sql<{ received_by: string }>(
      admin,
      'SELECT received_by FROM club.payment WHERE id = $1',
      [(latePayment.payload as { paymentId: string }).paymentId],
    );
    expect(payment?.received_by).toBe(waiterId);
    const reports = await sql<{ kind: string; version: number; figures_hash: string }>(
      admin,
      'SELECT kind, version, figures_hash FROM club.closing_report WHERE night_id = $1 ORDER BY kind, version',
      [n.nightId],
    );
    expect(reports.filter((r) => r.kind === 'final')).toEqual([
      { kind: 'final', version: 1, figures_hash: finalBefore!.figures_hash },
    ]);
    expect(reports.filter((r) => r.kind === 'supplementary').map((r) => r.version)).toEqual([1]);
    const again = await apply(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: pay.id,
        resolution: 'rejected_with_reason',
        note: 'Encore',
      }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
  });
});

describe('D77 · espèces régularisées après la définitive', () => {
  it('détenues par le serveur : signalées, déposées au coffre en deux temps, jamais sans issue', async () => {
    const amount = unpaid.amountFg;
    expect(await heldCashOf(admin, club.id, n.nightId)).toEqual([
      { holderId: waiterId, shiftId: null, amountFg: amount },
    ]);
    // Après la définitive, seul le dépôt au coffre passe : aucune remise à une caisse.
    const handover = await apply(
      app,
      waiter.op('money.transfer.declare', {
        transferId: newId(),
        kind: 'cash_handover',
        nightId: n.nightId,
        toShiftId: n.shifts.get(club.counters[0]!.id)!,
        amountFg: amount,
      }),
    );
    expect(handover.status).not.toBe('applied');
    const transferId = newId();
    await ok(
      app,
      waiter.op('money.transfer.declare', {
        transferId,
        kind: 'safe_deposit',
        nightId: n.nightId,
        toMoneyAccountId: club.safeId,
        amountFg: amount,
      }),
    );
    const self = await apply(
      app,
      waiter.op('money.transfer.confirm', { transferId, amountReceivedFg: amount }),
    );
    expect(self.status).not.toBe('applied');
    const safeBefore = await balanceOf(admin, club.id, 'safe', { money_account_id: club.safeId });
    await ok(app, n.gp.op('money.transfer.confirm', { transferId, amountReceivedFg: amount }));
    expect(await balanceOf(admin, club.id, 'safe', { money_account_id: club.safeId })).toBe(
      safeBefore + amount,
    );
    expect(await heldCashOf(admin, club.id, n.nightId)).toEqual([]);
    const [unbalanced] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM (SELECT tx_id FROM club.ledger_entry e JOIN club.ledger_account a
          ON a.club_id = e.club_id AND a.id = e.account_id WHERE a.unit = 'FG' AND e.club_id = $1
        GROUP BY tx_id HAVING sum(e.amount) <> 0) x`,
      [club.id],
    );
    expect(unbalanced?.n).toBe(0);
  });
});
