// S12 (planche Indigo 09) : relève d'un gérant au comptoir. Deux comptages distincts, argent en transit au
// nom du sortant, écarts examinés (jamais effacés), opérations passées gardant leur auteur, droits serveur.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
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
const counter = club.counters[1]!;
const waiter = new Device(club.id, club.waiters[0]!);
let n: Night;
let outgoing: Device;

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Relève de comptoir');
  outgoing = n.managerDevices.get(counter.id)!;
  // Stock propre à cette suite : les autres suites peuvent avoir vidé les rayons des comptoirs.
  const p = product(club, 'skol');
  for (const ct of club.counters)
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: ct.shelfId,
        lines: [{ productId: p.id, qty: 10, unitCostFg: p.unitCostFg }],
      }),
    );
});
afterAll(close);

describe('S12 · relève de gérant', () => {
  it('comptage du sortant, transit à son nom, comptage de l’entrant, écarts distincts', async () => {
    // Avant la relève : une vente servie et encaissée au comptoir, une ligne acceptée non remise.
    const sold = await quickOrder(app, n, waiter, { counterIndex: 1, qty: 2 });
    await ok(
      app,
      outgoing.op('line.decide', { decisions: [{ lineId: sold.lineId, accept: true }] }),
    );
    await ok(
      app,
      outgoing.op('line.deliver', {
        deliveries: [{ deliveryId: newId(), lineId: sold.lineId, qty: 2 }],
      }),
    );
    const payId = newId();
    await ok(
      app,
      outgoing.op('payment.record', {
        paymentId: payId,
        tabId: sold.tabId,
        method: 'cash',
        amountFg: sold.amountFg,
        allocations: [{ lineId: sold.lineId, amountFg: sold.amountFg }],
      }),
    );
    const waiting = await quickOrder(app, n, waiter, { counterIndex: 1, qty: 1 });
    await ok(
      app,
      outgoing.op('line.decide', { decisions: [{ lineId: waiting.lineId, accept: true }] }),
    );

    const fromShift = n.shifts.get(counter.id)!;
    const expected = await balanceOf(admin, club.id, 'drawer', { shift_id: fromShift });
    expect(expected).toBeGreaterThanOrEqual(sold.amountFg);
    const incomingId = await freshMember(admin, club.id, 'manager');
    const incoming = new Device(club.id, incomingId);
    const toShift = newId();
    const transferId = newId();
    const counted = expected - 1_000; // le sortant trouve 1 000 FG de moins que l'attendu
    const payload = {
      handoverId: newId(),
      fromShiftId: fromShift,
      toShiftId: toShift,
      incomingMemberId: incomingId,
      cashCountId: newId(),
      countedCashFg: counted,
      transferId,
      kind: 'normal' as const,
    };
    const handover = outgoing.op('shift.handover', payload);

    // Droits : un serveur ne relève pas ; un gérant non titulaire ne force pas ; motif obligatoire.
    const asWaiter = await apply(
      app,
      waiter.op('shift.handover', {
        ...payload,
        handoverId: newId(),
        kind: 'forced',
        reason: 'Test',
      }),
    );
    expect(asWaiter.errorCode).toBe('RIGHT_DENIED');
    const other = n.managerDevices.get(club.counters[2]!.id)!;
    const otherForced = await apply(
      app,
      other.op('shift.handover', {
        ...payload,
        handoverId: newId(),
        kind: 'forced',
        reason: 'Absent',
      }),
    );
    expect(otherForced.errorCode).toBe('RIGHT_DENIED');
    const noReason = await apply(
      app,
      n.gp.op('shift.handover', { ...payload, handoverId: newId(), kind: 'forced' }),
    );
    expect(noReason.errorCode).toBe('VALIDATION');

    const r = await ok(app, handover);
    expect(r.result).toMatchObject({
      expectedFg: expected,
      countedFg: counted,
      varianceFg: -1_000,
    });
    // Idempotence : même clé, même contenu → même résultat, aucune double écriture.
    expect((await ok(app, handover)).result).toEqual(r.result);

    const shifts = await sql<{
      id: string;
      holder_member_id: string;
      closed: boolean;
      prev: string | null;
    }>(
      admin,
      `SELECT id, holder_member_id, closed_at IS NOT NULL AS closed, previous_shift_id AS prev
         FROM club.shift WHERE club_id = $1 AND id IN ($2, $3) ORDER BY opened_at`,
      [club.id, fromShift, toShift],
    );
    expect(shifts).toEqual([
      { id: fromShift, holder_member_id: counter.holder, closed: true, prev: null },
      { id: toShift, holder_member_id: incomingId, closed: false, prev: fromShift },
    ]);
    // Argent : tiroir sortant vidé, compté en transit au nom du sortant ; premier écart au sortant.
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: fromShift })).toBe(0);
    expect(
      await balanceOf(admin, club.id, 'transit', {
        member_id: counter.holder,
        night_id: n.nightId,
      }),
    ).toBe(counted);
    const v1 = await sql<{ amount_fg: number; responsible_member_id: string }>(
      admin,
      `SELECT amount_fg, responsible_member_id FROM club.cash_variance
        WHERE club_id = $1 AND night_id = $2 AND source = 'count'`,
      [club.id, n.nightId],
    );
    expect(v1).toEqual([{ amount_fg: -1_000, responsible_member_id: counter.holder }]);

    // L'entrant compte à son tour : 500 FG de moins → écart de remise à examiner, au nom du sortant.
    const ownConfirm = await apply(
      app,
      outgoing.op('money.transfer.confirm', { transferId, amountReceivedFg: counted }),
    );
    expect(ownConfirm.errorCode).toBe('SAME_PERSON');
    const recv = await ok(
      app,
      incoming.op('money.transfer.confirm', { transferId, amountReceivedFg: counted - 500 }),
    );
    expect(recv.result).toMatchObject({ status: 'to_review', varianceFg: -500 });
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: toShift })).toBe(counted - 500);
    const v2 = await sql<{ amount_fg: number; responsible_member_id: string }>(
      admin,
      "SELECT amount_fg, responsible_member_id FROM club.cash_variance WHERE source = 'transfer' AND source_id = $1",
      [transferId],
    );
    expect(v2).toEqual([{ amount_fg: -500, responsible_member_id: counter.holder }]);

    // Les opérations passées gardent leur auteur ; l'entrant remet la ligne acceptée par le sortant.
    await ok(
      app,
      incoming.op('line.deliver', {
        deliveries: [{ deliveryId: newId(), lineId: waiting.lineId, qty: 1 }],
      }),
    );
    const [line] = await sql<{ decided_by: string; status: string }>(
      admin,
      'SELECT decided_by, status FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, waiting.lineId],
    );
    expect(line).toEqual({ decided_by: counter.holder, status: 'delivered' });
    const [pay] = await sql<{ received_by: string }>(
      admin,
      'SELECT received_by FROM club.payment WHERE club_id = $1 AND id = $2',
      [club.id, payId],
    );
    expect(pay?.received_by).toBe(counter.holder);
    const [h] = await sql<{ kind: string; outgoing_member_id: string; incoming_member_id: string }>(
      admin,
      'SELECT kind, outgoing_member_id, incoming_member_id FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
      [club.id, fromShift],
    );
    expect(h).toEqual({
      kind: 'normal',
      outgoing_member_id: counter.holder,
      incoming_member_id: incomingId,
    });
    // Relève déjà faite : le poste clos ne se relève pas deux fois.
    const again = await apply(
      app,
      outgoing.op('shift.handover', {
        ...payload,
        handoverId: newId(),
        toShiftId: newId(),
      }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
  });

  it('saisie hors ligne du sortant, faite avant la relève et reçue après : gardée à son auteur, à son ancien poste', async () => {
    const ct = club.counters[0]!;
    const gp = n.managerDevices.get(ct.id)!;
    const o = await quickOrder(app, n, waiter, { counterIndex: 0, qty: 1 });
    await ok(app, gp.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }));
    await new Promise((r) => setTimeout(r, 5));
    const before = new Date();
    // Remise et encaissement saisis hors ligne par le sortant, avant la relève.
    const lateDeliver = gp.op(
      'line.deliver',
      { deliveries: [{ deliveryId: newId(), lineId: o.lineId, qty: 1 }] },
      { at: before, offline: true },
    );
    const latePay = gp.op(
      'payment.record',
      {
        paymentId: newId(),
        tabId: o.tabId,
        method: 'cash',
        amountFg: o.amountFg,
        allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
      },
      { at: new Date(before.getTime() + 10), offline: true },
    );
    await new Promise((r) => setTimeout(r, 20));
    const fromShift = n.shifts.get(ct.id)!;
    const toShift = newId();
    const incomingId = await freshMember(admin, club.id, 'manager');
    await ok(
      app,
      gp.op('shift.handover', {
        handoverId: newId(),
        fromShiftId: fromShift,
        toShiftId: toShift,
        incomingMemberId: incomingId,
        cashCountId: newId(),
        countedCashFg: await balanceOf(admin, club.id, 'drawer', { shift_id: fromShift }),
        transferId: newId(),
        kind: 'normal',
      }),
    );
    // Arrivée après la relève : acceptée à son heure réelle, au nom du sortant.
    await ok(app, lateDeliver);
    await ok(app, latePay);
    const [line] = await sql<{ status: string }>(
      admin,
      'SELECT status FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, o.lineId],
    );
    expect(line?.status).toBe('delivered');
    // L'argent reste visible dans l'ancien tiroir (après comptage) : jamais fondu dans la caisse de l'entrant.
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: fromShift })).toBe(o.amountFg);
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: toShift })).toBe(0);
  });

  it('relève forcée par le gérant principal : motif tracé, transit au nom du titulaire absent', async () => {
    const ct = club.counters[2]!;
    const fromShift = n.shifts.get(ct.id)!;
    const incomingId = await freshMember(admin, club.id, 'manager');
    const r = await ok(
      app,
      n.gp.op('shift.handover', {
        handoverId: newId(),
        fromShiftId: fromShift,
        toShiftId: newId(),
        incomingMemberId: incomingId,
        cashCountId: newId(),
        countedCashFg: 0,
        transferId: newId(),
        kind: 'forced',
        reason: 'Gérant malade, parti sans relève',
      }),
    );
    expect(r.result).toMatchObject({ transferId: null });
    const [h] = await sql<{ kind: string; reason: string; declared_by: string }>(
      admin,
      'SELECT kind, reason, declared_by FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
      [club.id, fromShift],
    );
    expect(h).toEqual({
      kind: 'forced',
      reason: 'Gérant malade, parti sans relève',
      declared_by: club.headManager,
    });
    await expect(
      sql(admin, 'UPDATE club.shift_handover SET reason = $2 WHERE club_id = $1', [club.id, 'x']),
    ).rejects.toThrow();
  });
});
