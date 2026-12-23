// Finalisation du Lot 2 (décisions validées le 23/12/2026) :
// - D77 : espèces tardives (saisie capturée avant la clôture du tiroir, reçue après) : la provisoire passe, la
//   définitive est bloquée jusqu'au dépôt au coffre confirmé par une autre personne ;
// - D83 : l'impayé distingue titulaire, auteurs réels du crédit et responsable du recouvrement ; aucune dette du
//   personnel, aucun double comptage du chiffre d'affaires ;
// - D75 : à la définitive, chaque écart non arbitré entre au dossier de suivi, confié à qui verrouille ; il se
//   réaffecte à une personne qui peut arbitrer, et reste arbitrable.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  acceptAndDeliver,
  apply,
  balanceOf,
  freshMember,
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
const bar1 = club.counters[0]!;
const bar2 = club.counters[1]!;
const holderA = new Device(club.id, club.waiters[3]!);
const owner = new Device(club.id, club.owner);
let n: Night;
let unpaid: Awaited<ReturnType<typeof quickOrder>>;
let latePay: ReturnType<Device['op']>;
let bar1Shift = '';
let lateDeposit: ReturnType<Device['op']>;
let lateDepositFg = 0;

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Finalisation du Lot 2');
  bar1Shift = n.shifts.get(bar1.id)!;
  await ok(
    app,
    n.gp.op('stock.receive', {
      receiptId: newId(),
      locationId: bar1.shelfId,
      lines: [{ productId: skol.id, qty: 20, unitCostFg: skol.unitCostFg }],
    }),
  );
  unpaid = await quickOrder(app, n, holderA, { qty: 2, tableIndex: 3 });
  const paid = await quickOrder(app, n, holderA, { qty: 1, tableIndex: 2 });
  for (const o of [unpaid, paid])
    await ok(
      app,
      n.gp.op('line.serve', {
        items: [
          {
            lineId: o.lineId,
            acceptQty: o === unpaid ? 2 : 1,
            deliverQty: o === unpaid ? 2 : 1,
            deliveryId: newId(),
          },
        ],
      }),
    );
  // Bar 2 : une vente encaissée avant la clôture, l'argent reste au tiroir (dépôt tardif D76).
  await ok(
    app,
    n.gp.op('stock.receive', {
      receiptId: newId(),
      locationId: bar2.shelfId,
      lines: [{ productId: skol.id, qty: 5, unitCostFg: skol.unitCostFg }],
    }),
  );
  const o2 = await quickOrder(app, n, holderA, { qty: 1, tableIndex: 4, counterIndex: 1 });
  await acceptAndDeliver(app, n, bar2.id, o2.lineId, 1);
  await ok(
    app,
    n.managerDevices.get(bar2.id)!.op('payment.record', {
      paymentId: newId(),
      tabId: o2.tabId,
      method: 'cash',
      amountFg: o2.amountFg,
      allocations: [{ lineId: o2.lineId, amountFg: o2.amountFg }],
    }),
  );
  // Le titulaire du Bar 1 encaisse hors ligne avant la clôture de son tiroir ; reçu après elle.
  latePay = n.managerDevices.get(bar1.id)!.op(
    'payment.record',
    {
      paymentId: newId(),
      tabId: paid.tabId,
      method: 'cash',
      amountFg: paid.amountFg,
      allocations: [{ lineId: paid.lineId, amountFg: paid.amountFg }],
    },
    { at: new Date(), offline: true },
  );
});
afterAll(close);

describe('Finalisation du Lot 2 · D77, D83, D75', () => {
  it('D77 : espèces tardives bloquent la définitive jusqu’au dépôt au coffre confirmé', async () => {
    await ok(app, n.gp.op('night.end_service', { nightId: n.nightId }));
    for (const ct of club.counters) {
      const shiftId = n.shifts.get(ct.id)!;
      const bal = await balanceOf(admin, club.id, 'drawer', { shift_id: shiftId });
      // Bar 1 : 1 000 FG de trop au comptage → écart non arbitré (D75).
      await ok(
        app,
        n.managerDevices.get(ct.id)!.op('shift.close', {
          shiftId,
          cashCountId: newId(),
          countedCashFg: ct.id === bar1.id ? bal + 1000 : bal,
        }),
      );
    }
    await ok(app, latePay);
    await ok(app, n.gp.op('night.close_provisional', { nightId: n.nightId }));
    const blocked = await apply(app, n.gp.op('night.close_final', { nightId: n.nightId }));
    expect(blocked.errorCode).toBe('CLOSING_BLOCKED');
    expect(blocked.result).toMatchObject({ late_cash: 1, unpaid_tabs: 1 });
    const late = (latePay.payload as { amountFg: number }).amountFg;
    const transferId = newId();
    await ok(
      app,
      n.managerDevices.get(bar1.id)!.op('money.transfer.declare', {
        transferId,
        kind: 'safe_deposit',
        nightId: n.nightId,
        fromShiftId: bar1Shift,
        toMoneyAccountId: club.safeId,
        amountFg: late,
      }),
    );
    // L'émetteur ne confirme jamais sa propre remise ; une autre personne habilitée compte et confirme.
    const self = await apply(
      app,
      n.managerDevices
        .get(bar1.id)!
        .op('money.transfer.confirm', { transferId, amountReceivedFg: late }),
    );
    expect(self.errorCode).toBe('SAME_PERSON');
    await ok(app, owner.op('money.transfer.confirm', { transferId, amountReceivedFg: late }));
    // D76 : un dépôt réellement fait hors ligne avant le verrouillage, reçu après lui.
    lateDepositFg = await balanceOf(admin, club.id, 'drawer', { shift_id: n.shifts.get(bar2.id)! });
    expect(lateDepositFg).toBeGreaterThan(0);
    lateDeposit = n.managerDevices.get(bar2.id)!.op(
      'money.transfer.declare',
      {
        transferId: newId(),
        kind: 'safe_deposit',
        nightId: n.nightId,
        fromShiftId: n.shifts.get(bar2.id)!,
        toMoneyAccountId: club.safeId,
        amountFg: lateDepositFg,
      },
      { at: new Date(), offline: true },
    );
    const again = await apply(app, n.gp.op('night.close_final', { nightId: n.nightId }));
    expect(again.result).toMatchObject({ late_cash: 0, unpaid_tabs: 1 });
  });

  it('D83 : titulaire, auteurs du crédit et responsable du recouvrement distincts ; ventes inchangées', async () => {
    const receivable = () =>
      sql<{ s: number }>(
        admin,
        `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.account_balance b
           JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
          WHERE a.club_id = $1 AND a.kind = 'tab_receivable' AND a.dim_key LIKE '%' || $2 || '%'`,
        [club.id, unpaid.tabId],
      ).then((r) => r[0]?.s ?? 0);
    const waiterCash = () =>
      balanceOf(admin, club.id, 'waiter_cash', { member_id: club.waiters[3]! });
    const sales = () => balanceOf(admin, club.id, 'sales');
    const before = [await receivable(), await waiterCash(), await sales()];
    expect(before[0]).not.toBe(0);
    const r = await ok(
      app,
      n.gp.op('tab.unpaid', {
        caseId: newId(),
        tabId: unpaid.tabId,
        reason: 'Client parti, connu de la maison',
        recoveryMemberId: club.owner,
      }),
    );
    expect(r.result).toMatchObject({
      holder: club.waiters[3]!,
      creditAuthors: [club.waiters[3]!],
      recoveryMemberId: club.owner,
    });
    const [c] = await sql<{ recovery_member_id: string; credit_author_ids: string[] }>(
      admin,
      'SELECT recovery_member_id, credit_author_ids FROM club.unpaid_case WHERE club_id = $1 AND tab_id = $2',
      [club.id, unpaid.tabId],
    );
    expect(c).toEqual({ recovery_member_id: club.owner, credit_author_ids: [club.waiters[3]!] });
    // Aucune dette du personnel ; la créance client reste ; le chiffre d'affaires n'est pas compté deux fois.
    expect(await balanceOf(admin, club.id, 'staff_debt', { member_id: club.waiters[3]! })).toBe(0);
    expect([await receivable(), await waiterCash(), await sales()]).toEqual(before);
  });

  it('D75 : définitive avec écart non arbitré, confié à qui verrouille, réaffectable et arbitrable', async () => {
    await ok(app, n.gp.op('night.close_final', { nightId: n.nightId }));
    const [v] = await sql<{ id: string }>(
      admin,
      "SELECT id FROM club.cash_variance WHERE club_id = $1 AND night_id = $2 AND status = 'to_review' AND source = 'count'",
      [club.id, n.nightId],
    );
    expect(v).toBeDefined();
    const assigned = await sql<{ assignee_member_id: string }>(
      admin,
      'SELECT assignee_member_id FROM club.variance_assignment WHERE club_id = $1 AND variance_id = $2',
      [club.id, v!.id],
    );
    expect(assigned.map((a) => a.assignee_member_id)).toEqual([club.headManager]);
    const assign = (d: Device, memberId: string) =>
      d.op('variance.assign', {
        assignmentId: newId(),
        kind: 'cash',
        varianceId: v!.id,
        memberId,
        note: 'Entretien à prévoir',
      });
    expect(
      (await apply(app, assign(new Device(club.id, club.managers[0]!), club.owner))).errorCode,
    ).toBe('RIGHT_DENIED');
    expect((await apply(app, assign(owner, club.waiters[0]!))).errorCode).toBe('VALIDATION');
    await ok(app, assign(n.gp, club.owner));
    const history = await sql<{ assignee_member_id: string }>(
      admin,
      'SELECT assignee_member_id FROM club.variance_assignment WHERE club_id = $1 AND variance_id = $2 ORDER BY created_at, id',
      [club.id, v!.id],
    );
    expect(history.map((a) => a.assignee_member_id)).toEqual([club.headManager, club.owner]);
    // Toujours arbitrable après le verrouillage, sans retenue.
    await ok(
      app,
      owner.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: v!.id,
        action: 'arbitrate',
        decision: 'staff_follow_up',
        note: 'Entretien fait, aucune retenue',
      }),
    );
    expect(await balanceOf(admin, club.id, 'staff_debt', {})).toBe(0);
  });

  it('D76 : transfert réellement fait, reçu après le verrouillage : régularisé avec sa réception comptée', async () => {
    const q = await apply(app, lateDeposit);
    expect(q.status).toBe('quarantined');
    expect(q.errorCode).toBe('PERIOD_CLOSED');
    const resolve = (d: Device, extra: Record<string, unknown>) =>
      d.op('quarantine.resolve', {
        operationId: lateDeposit.id,
        resolution: 'applied_as_exception',
        note: 'Dépôt fait avant le verrouillage, compté au coffre',
        ...extra,
      });
    expect((await apply(app, resolve(n.gp, {}))).errorCode).toBe('VALIDATION');
    // Seul le gérant principal régularise (S41) ; le patron ne consolide pas.
    expect((await apply(app, resolve(owner, { amountReceivedFg: lateDepositFg }))).errorCode).toBe(
      'RIGHT_DENIED',
    );
    const r = await ok(app, resolve(n.gp, { amountReceivedFg: lateDepositFg - 500 }));
    expect(r.result).toMatchObject({ received: { status: 'to_review', varianceFg: -500 } });
    expect(await balanceOf(admin, club.id, 'transit', { night_id: n.nightId })).toBe(0);
    const [t] = await sql<{ status: string; received_by: string }>(
      admin,
      'SELECT status, received_by FROM club.money_transfer WHERE club_id = $1 AND id = $2',
      [club.id, (lateDeposit.payload as { transferId: string }).transferId],
    );
    expect(t).toEqual({ status: 'to_review', received_by: club.headManager });
    const reports = await sql<{ kind: string }>(
      admin,
      'SELECT kind FROM club.closing_report WHERE club_id = $1 AND night_id = $2 ORDER BY version',
      [club.id, n.nightId],
    );
    expect(reports.map((x) => x.kind)).toContain('supplementary');
    expect(reports.filter((x) => x.kind === 'final')).toHaveLength(1);
    const [v] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.variance_assignment a JOIN club.cash_variance v
         ON v.club_id = a.club_id AND v.id = a.variance_id WHERE v.club_id = $1 AND v.source = 'transfer' AND v.night_id = $2`,
      [club.id, n.nightId],
    );
    expect(v?.n).toBe(1);
    expect((await apply(app, resolve(n.gp, { amountReceivedFg: lateDepositFg }))).errorCode).toBe(
      'ALREADY_DONE',
    );
  });

  it('D79 : entrant absent d’une relève à l’aveugle : caisse confiée à un autre gérant, argent toujours en transit', async () => {
    const n2 = await openNight(app, admin, club, 'D79 · entrant absent');
    const absentId = await freshMember(admin, club.id, 'manager');
    const nextId = await freshMember(admin, club.id, 'manager');
    const outgoing = n2.managerDevices.get(bar2.id)!;
    const fromShift = n2.shifts.get(bar2.id)!;
    await ok(
      app,
      outgoing.op('sale.direct', {
        orderId: newId(),
        nightId: n2.nightId,
        counterId: bar2.id,
        paymentId: newId(),
        method: 'cash',
        lines: [{ lineId: newId(), saleFormatId: skol.formatId, qty: 1 }],
      }),
    );
    const cash = await balanceOf(admin, club.id, 'drawer', { shift_id: fromShift });
    const handoverId = newId();
    const firstTransfer = newId();
    await ok(
      app,
      outgoing.op('shift.handover', {
        handoverId,
        fromShiftId: fromShift,
        toShiftId: newId(),
        incomingMemberId: absentId,
        cashCountId: newId(),
        countedCashFg: cash,
        transferId: firstTransfer,
        kind: 'normal',
      }),
    );
    const reroute = (d: Device, incomingMemberId: string) =>
      d.op('shift.handover_reroute', {
        rerouteId: newId(),
        handoverId,
        incomingMemberId,
        newShiftId: newId(),
        cashCountId: newId(),
        transferId: newId(),
        reason: 'Entrant absent, ne répond pas',
      });
    // Un gérant de comptoir ne décide pas ; le sortant ne reprend pas sa propre caisse.
    expect(
      (await apply(app, reroute(n2.managerDevices.get(club.counters[2]!.id)!, nextId))).status,
    ).toBe('rejected');
    expect((await apply(app, reroute(n2.gp, outgoing.memberId))).errorCode).toBe('VALIDATION');
    const r = await ok(app, reroute(n2.gp, nextId));
    const transferId = r.result['transferId'] as string;
    const rows = await sql<{ id: string; status: string; declared_by: string }>(
      admin,
      'SELECT id, status, declared_by FROM club.money_transfer WHERE club_id = $1 AND id = ANY($2) ORDER BY status',
      [club.id, [firstTransfer, transferId]],
    );
    expect(rows).toEqual([
      { id: transferId, status: 'declared', declared_by: outgoing.memberId },
      { id: firstTransfer, status: 'rerouted', declared_by: outgoing.memberId },
    ]);
    // L'argent reste en transit au nom du sortant jusqu'au recomptage à l'aveugle du nouvel entrant.
    expect(
      await balanceOf(admin, club.id, 'transit', {
        member_id: outgoing.memberId,
        night_id: n2.nightId,
      }),
    ).toBe(cash);
    const absent = new Device(club.id, absentId);
    const next = new Device(club.id, nextId);
    expect(
      (
        await apply(
          app,
          absent.op('money.transfer.confirm', { transferId, amountReceivedFg: cash }),
        )
      ).status,
    ).toBe('rejected');
    expect(
      (
        await apply(
          app,
          next.op('money.transfer.confirm', { transferId: firstTransfer, amountReceivedFg: cash }),
        )
      ).errorCode,
    ).toBe('ALREADY_DONE');
    await ok(app, next.op('money.transfer.confirm', { transferId, amountReceivedFg: cash }));
    const newShift = r.result['newShiftId'] as string;
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: newShift })).toBe(cash);
    expect(
      await balanceOf(admin, club.id, 'transit', {
        member_id: outgoing.memberId,
        night_id: n2.nightId,
      }),
    ).toBe(0);
    const [shifts] = await sql<{ open: number }>(
      admin,
      'SELECT count(*)::int AS open FROM club.shift WHERE club_id = $1 AND night_id = $2 AND counter_id = $3 AND closed_at IS NULL',
      [club.id, n2.nightId, bar2.id],
    );
    expect(shifts?.open).toBe(1);
    // Une seconde reprise n'est plus possible : la caisse a été recomptée.
    expect((await apply(app, reroute(n2.gp, absentId))).status).toBe('rejected');
  });

  it('D80 : ligne arrivée après la fermeture de sa caisse : refus motivé, ou constat de la remise réelle', async () => {
    const n3 = await openNight(app, admin, club, 'D80 · lignes tardives');
    const waiter = new Device(club.id, club.waiters[5]!);
    const capture = () => {
      const tabId = newId();
      const lineId = newId();
      return {
        lineId,
        tabId,
        op: waiter.op(
          'order.create',
          {
            orderId: newId(),
            nightId: n3.nightId,
            counterId: bar1.id,
            tab: { tabId, isNew: true, tableId: club.tables[7]!.id },
            lines: [{ lineId, saleFormatId: skol.formatId, qty: 1 }],
          },
          { at: new Date(), offline: true },
        ),
      };
    };
    const served = capture();
    const notServed = capture();
    await ok(app, n3.gp.op('night.end_service', { nightId: n3.nightId }));
    for (const ct of club.counters) {
      const shiftId = n3.shifts.get(ct.id)!;
      const bal = await balanceOf(admin, club.id, 'drawer', { shift_id: shiftId });
      await ok(
        app,
        n3.managerDevices
          .get(ct.id)!
          .op('shift.close', { shiftId, cashCountId: newId(), countedCashFg: bal }),
      );
    }
    await ok(app, served.op);
    await ok(app, notServed.op);
    const shelf = () =>
      balanceOf(admin, club.id, 'stock_free', { location_id: bar1.shelfId, product_id: skol.id });
    const before = await shelf();
    const observe = (d: Device, extra: Record<string, unknown> = {}) =>
      d.op('line.serve', {
        items: [
          {
            lineId: served.lineId,
            acceptQty: 1,
            deliverQty: 1,
            deliveryId: newId(),
            observedReason: 'Servie au bar, confirmé par le serveur',
            ...extra,
          },
        ],
      });
    // Le titulaire d'un autre comptoir ne constate rien ; un constat ne vaut que pour la quantité remise.
    expect((await apply(app, observe(n3.managerDevices.get(bar2.id)!))).status).toBe('rejected');
    expect(
      (await apply(app, observe(n3.gp, { deliverQty: 0, deliveryId: undefined }))).errorCode,
    ).toBe('VALIDATION');
    await ok(app, observe(n3.gp));
    expect(await shelf()).toBe(before - 1);
    const [line] = await sql<{ status: string; decided_by: string }>(
      admin,
      'SELECT status, decided_by FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, served.lineId],
    );
    expect(line).toEqual({ status: 'delivered', decided_by: club.headManager });
    // Non servie : refus motivé, sans mouvement de stock.
    await ok(
      app,
      n3.gp.op('line.decide', {
        decisions: [
          {
            lineId: notServed.lineId,
            accept: false,
            reason: 'Arrivée après la fermeture, non servie',
          },
        ],
      }),
    );
    expect(await shelf()).toBe(before - 1);
    // Le reste dû du constat suit la facture : la définitive attend sa qualification (D83).
    await ok(app, n3.gp.op('night.close_provisional', { nightId: n3.nightId }));
    const blocked = await apply(app, n3.gp.op('night.close_final', { nightId: n3.nightId }));
    expect(blocked.result).toMatchObject({ unpaid_tabs: 1, lines_open: 0 });
  });

  it('D81 : la caisse tenue vaut affectation à son comptoir seulement ; un retrait explicite prime', async () => {
    const n4 = await openNight(app, admin, club, 'D81 · stock du comptoir tenu');
    // L'entrant d'une relève, sans aucune affectation explicite.
    const incomingId = await freshMember(admin, club.id, 'manager');
    const holder = new Device(club.id, incomingId);
    await ok(
      app,
      n4.managerDevices.get(bar2.id)!.op('shift.handover', {
        handoverId: newId(),
        fromShiftId: n4.shifts.get(bar2.id)!,
        toShiftId: newId(),
        incomingMemberId: incomingId,
        cashCountId: newId(),
        countedCashFg: await balanceOf(admin, club.id, 'drawer', {
          shift_id: n4.shifts.get(bar2.id)!,
        }),
        transferId: newId(),
        kind: 'normal',
      }),
    );
    const count = (locationId: string) =>
      holder.op('stock.count', {
        countId: newId(),
        locationId,
        kind: 'spot',
        lines: [{ productId: skol.id, countedQty: 0 }],
      });
    const first = count(bar2.shelfId);
    await ok(app, first);
    // Ni un autre comptoir, ni le magasin central.
    expect((await apply(app, count(club.counters[2]!.shelfId))).errorCode).toBe('RIGHT_DENIED');
    expect((await apply(app, count(club.storerooms[0]!))).errorCode).toBe('RIGHT_DENIED');
    // Le patron retire explicitement l'affectation à ce rayon pendant le poste : le retrait l'emporte.
    const assignmentId = newId();
    await ok(
      app,
      owner.op('stock.assign', {
        assignmentId,
        memberId: holder.memberId,
        locationId: bar2.shelfId,
        validFrom: new Date(Date.now() - 1000).toISOString(),
      }),
    );
    await ok(
      app,
      owner.op('stock.assignment_end', { assignmentId, reason: 'Comptage confié à un autre' }),
    );
    expect((await apply(app, count(bar2.shelfId))).errorCode).toBe('RIGHT_DENIED');
    // Les opérations antérieures légitimes restent appliquées.
    const [c] = await sql<{ n: number }>(
      admin,
      'SELECT count(*)::int AS n FROM club.stock_count WHERE club_id = $1 AND operation_id = $2',
      [club.id, first.id],
    );
    expect(c?.n).toBe(1);
    await ok(app, n4.gp.op('night.end_service', { nightId: n4.nightId }));
  });
});
