// Lot 3 · 3.1 : les formules du domaine (C2, FIN-02) recoupent le registre sur une soirée réelle, et chaque
// écriture remonte à son opération (C4). Recoupement indépendant : l'attendu est recalculé par nature de
// mouvement (domaine), jamais lu comme un solde.
import { drawerReport, fg, missingTrace } from '@noctis/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drawerLedgerOf } from '../src/index.ts';
import {
  Device,
  acceptAndDeliver,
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
const bar1 = club.counters[0]!;
const waiter = new Device(club.id, club.waiters[0]!);
let n: Night;

beforeAll(async () => {
  n = await openNight(app, admin, club, '3.1 formules');
  await ok(
    app,
    n.gp.op('stock.receive', {
      receiptId: newId(),
      locationId: bar1.shelfId,
      lines: [{ productId: skol.id, qty: 30, unitCostFg: skol.unitCostFg }],
    }),
  );
});
afterAll(close);

describe('3.1 · C2 recoupé avec le registre', () => {
  it('attendu du domaine = solde du registre avant comptage ; écart = compté − attendu', async () => {
    const bar = n.managerDevices.get(bar1.id)!;
    const shiftId = n.shifts.get(bar1.id)!;
    // Vente encaissée au comptoir, encaissement d'un serveur remis en deux temps, dépense, dépôt au coffre.
    const a = await quickOrder(app, n, waiter, { qty: 4 });
    await acceptAndDeliver(app, n, bar1.id, a.lineId, 4);
    await ok(
      app,
      bar.op('payment.record', {
        paymentId: newId(),
        tabId: a.tabId,
        method: 'cash',
        amountFg: a.amountFg,
        allocations: [{ lineId: a.lineId, amountFg: a.amountFg }],
      }),
    );
    const b = await quickOrder(app, n, waiter, { qty: 2, tableIndex: 1 });
    await acceptAndDeliver(app, n, bar1.id, b.lineId, 2);
    await ok(
      app,
      waiter.op('payment.record', {
        paymentId: newId(),
        tabId: b.tabId,
        method: 'cash',
        amountFg: b.amountFg,
        allocations: [{ lineId: b.lineId, amountFg: b.amountFg }],
      }),
    );
    const handover = newId();
    await ok(
      app,
      waiter.op('money.transfer.declare', {
        transferId: handover,
        kind: 'cash_handover',
        nightId: n.nightId,
        toShiftId: shiftId,
        amountFg: b.amountFg,
      }),
    );
    await ok(
      app,
      bar.op('money.transfer.confirm', { transferId: handover, amountReceivedFg: b.amountFg }),
    );
    await ok(
      app,
      n.gp.op('expense.record', {
        expenseId: newId(),
        nightId: n.nightId,
        category: 'Glace',
        description: 'Sacs de glace',
        amountFg: 5_000,
        fromShiftId: shiftId,
      }),
    );
    await ok(
      app,
      bar.op('money.transfer.declare', {
        transferId: newId(),
        kind: 'safe_deposit',
        nightId: n.nightId,
        fromShiftId: shiftId,
        toMoneyAccountId: club.safeId,
        amountFg: 10_000,
      }),
    );
    const before = await drawerLedgerOf(admin, club.id, shiftId);
    const r = drawerReport(before.flows);
    expect(r.expectedFg).toBe(before.balanceFg);
    expect(r.byKind.cash_sale).toBe(a.amountFg);
    expect(r.byKind.handover_in).toBe(b.amountFg);
    expect(r.byKind.expense).toBe(5_000);
    expect(r.byKind.safe_deposit).toBe(10_000);
    expect(r.expectedFg).toBe(a.amountFg + b.amountFg - 15_000);

    // Comptage à l'aveugle avec 1 000 FG de moins : l'écart du domaine égale l'ajustement du registre.
    await ok(app, n.gp.op('night.end_service', { nightId: n.nightId }));
    const counted = r.expectedFg - 1_000;
    await ok(app, bar.op('shift.close', { shiftId, cashCountId: newId(), countedCashFg: counted }));
    const after = await drawerLedgerOf(admin, club.id, shiftId);
    const closed = drawerReport(after.flows, fg(counted));
    expect(closed.expectedFg).toBe(r.expectedFg);
    expect(closed.varianceFg).toBe(-1_000);
    expect(after.countAdjustFg).toBe(-1_000);
    expect(after.balanceFg).toBe(counted);
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: shiftId })).toBe(counted);
  });

  it('C4 : chaque écriture de la soirée remonte à une opération datée, nommée et reçue', async () => {
    const rows = await sql<{
      id: string;
      operation_id: string | null;
      member_id: string | null;
      occurred_at: Date | null;
      received_at: Date | null;
    }>(
      admin,
      `SELECT t.id, t.operation_id, o.member_id, o.occurred_at, o.received_at
         FROM club.ledger_tx t LEFT JOIN club.operation o ON o.club_id = t.club_id AND o.id = t.operation_id
        WHERE t.club_id = $1 AND t.night_id = $2`,
      [club.id, n.nightId],
    );
    expect(rows.length).toBeGreaterThan(5);
    for (const t of rows)
      expect(
        missingTrace({
          id: t.id,
          clubId: club.id,
          authorId: t.member_id ?? '',
          occurredAt: t.occurred_at?.toISOString() ?? '',
          receivedAt: t.received_at?.toISOString() ?? '',
          sourceRef: t.operation_id ?? '',
        }),
      ).toEqual([]);
  });
});
