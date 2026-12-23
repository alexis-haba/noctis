// D74 (clôture) : fin du service, clôture individuelle des caisses, clôture provisoire, résolution des anomalies
// (écart arbitré, argent tardif remis, ligne tardive décidée, quarantaine refusée avec motif) et clôture
// définitive ; une saisie hors ligne arrive après chacune de ces étapes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const waiter = new Device(club.id, club.waiters[0]!);
let n: Night;
const ct = () => club.counters[1]!;
const shift = (i: number) => n.shifts.get(club.counters[i]!.id)!;
const dev = (i: number) => n.managerDevices.get(club.counters[i]!.id)!;
// Téléphones restés hors ligne : leurs saisies sont datées de leur capture, envoyées plus tard.
const phone = (member: string) => new Device(club.id, member);
const orderAt = (d: Device, at: Date, offline = true) =>
  d.op(
    'order.create',
    {
      orderId: newId(),
      nightId: n.nightId,
      counterId: ct().id,
      tab: { tabId: newId(), isNew: true, tableId: club.tables[5]!.id },
      lines: [{ lineId: newId(), saleFormatId: skol.formatId, qty: 1 }],
    },
    { at, offline },
  );
const status = async () =>
  (
    await sql<{ status: string }>(admin, 'SELECT status FROM club.night WHERE id = $1', [n.nightId])
  )[0]?.status;

beforeAll(async () => {
  n = await openNight(app, admin, club, 'D74 clôture');
  await ok(
    app,
    n.gp.op('stock.receive', {
      receiptId: newId(),
      locationId: ct().shelfId,
      lines: [{ productId: skol.id, qty: 20, unitCostFg: skol.unitCostFg }],
    }),
  );
});
afterAll(close);

describe('D74 · clôture de bout en bout, saisie hors ligne après chaque étape', () => {
  const beforeEnd = new Date(Date.now() - 60_000);
  let sold: Awaited<ReturnType<typeof quickOrder>>;
  let lateOrderLine = '';
  let quarantined = '';
  let latePayment: ReturnType<Device['op']>;

  it('1 · fin du service : saisie hors ligne antérieure rattachée, postérieure en quarantaine', async () => {
    sold = await quickOrder(app, n, waiter, { counterIndex: 1, qty: 2 });
    await ok(
      app,
      dev(1).op('line.serve', {
        items: [{ lineId: sold.lineId, acceptQty: 2, deliverQty: 2, deliveryId: newId() }],
      }),
    );
    // Encaissement saisi au comptoir avant le comptage, mais reçu après : il arrivera dans un tiroir clos.
    latePayment = phone(club.counters[1]!.holder).op(
      'payment.record',
      {
        paymentId: newId(),
        tabId: sold.tabId,
        method: 'cash',
        amountFg: sold.amountFg,
        allocations: [{ lineId: sold.lineId, amountFg: sold.amountFg }],
      },
      { at: new Date(), offline: true },
    );
    const early = orderAt(phone(club.waiters[1]!), beforeEnd);
    await ok(app, n.gp.op('night.end_service', { nightId: n.nightId }));
    expect(await status()).toBe('service_ended');
    const attached = await apply(app, early);
    expect(attached.status).toBe('applied');
    lateOrderLine = (attached.result['lines'] as { lineId: string }[])[0]!.lineId;
    const after = await apply(app, orderAt(phone(club.waiters[2] ?? club.waiters[0]!), new Date()));
    expect(after.status).toBe('quarantined');
    quarantined = after.id;
    // Aucune nouvelle commande en ligne après la fin du service.
    expect((await apply(app, orderAt(waiter, new Date(), false))).status).toBe('rejected');
  });

  it('2 · clôture individuelle : l’encaissement reçu après le comptage reste au tiroir clos, son titulaire le remet', async () => {
    const drawer = await balanceOf(admin, club.id, 'drawer', { shift_id: shift(1) });
    // Comptage du comptoir 1 avec 1 000 FG de trop : écart au nom du titulaire, à examiner.
    await ok(
      app,
      dev(1).op('shift.close', {
        shiftId: shift(1),
        cashCountId: newId(),
        countedCashFg: drawer + 1_000,
      }),
    );
    const closed = await balanceOf(admin, club.id, 'drawer', { shift_id: shift(1) });
    const paid = await apply(app, latePayment);
    expect(paid.status, JSON.stringify(paid)).toBe('applied');
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: shift(1) })).toBe(
      closed + sold.amountFg,
    );
    // L'ancien titulaire remet l'argent tardif à la caisse encore ouverte du gérant principal.
    const transferId = newId();
    await ok(
      app,
      dev(1).op('money.transfer.declare', {
        transferId,
        kind: 'cash_handover',
        nightId: n.nightId,
        fromShiftId: shift(1),
        toShiftId: shift(0),
        amountFg: closed + sold.amountFg,
      }),
    );
    await ok(
      app,
      dev(0).op('money.transfer.confirm', { transferId, amountReceivedFg: closed + sold.amountFg }),
    );
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: shift(1) })).toBe(0);
  });

  it('3 · lignes tardives refusées par qui consolide, caisses closes, clôture provisoire versionnée', async () => {
    // Caisse du comptoir 1 déjà close : la ligne tardive est refusée avec motif par le gérant principal.
    await ok(
      app,
      n.gp.op('line.decide', {
        decisions: [{ lineId: lateOrderLine, accept: false, reason: 'Service terminé' }],
      }),
    );
    for (let i = 0; i < club.counters.length; i += 1) {
      if (i === 1) continue;
      const bal = await balanceOf(admin, club.id, 'drawer', { shift_id: shift(i) });
      await ok(
        app,
        dev(i).op('shift.close', { shiftId: shift(i), cashCountId: newId(), countedCashFg: bal }),
      );
    }
    // Saisie hors ligne capturée avant la fin du service, reçue après toutes les clôtures de caisse.
    const lateArrival = await apply(app, orderAt(phone(club.waiters[0]!), beforeEnd));
    expect(lateArrival.status).toBe('applied');
    await ok(app, n.gp.op('night.close_provisional', { nightId: n.nightId }));
    expect(await status()).toBe('closed_provisional');
    const line = (lateArrival.result['lines'] as { lineId: string }[])[0]!.lineId;
    // Après la clôture provisoire, la caisse de son comptoir étant close, la ligne bloque la définitive ;
    // l'ancien titulaire ne la décide plus, qui consolide la soirée la refuse avec un motif.
    const blocked = await apply(app, n.gp.op('night.close_final', { nightId: n.nightId }));
    expect(blocked.errorCode).toBe('CLOSING_BLOCKED');
    expect(blocked.result).toMatchObject({ lines_open: 1, quarantine_open: 1 });
    const former = await apply(
      app,
      dev(1).op('line.decide', {
        decisions: [{ lineId: line, accept: false, reason: 'Arrivée après clôture' }],
      }),
    );
    expect(former.errorCode).toBe('RIGHT_DENIED');
    const accept = await apply(
      app,
      n.gp.op('line.decide', { decisions: [{ lineId: line, accept: true }] }),
    );
    expect(accept.errorCode).toBe('RIGHT_DENIED');
    await ok(
      app,
      n.gp.op('line.decide', {
        decisions: [{ lineId: line, accept: false, reason: 'Arrivée après clôture' }],
      }),
    );
    await ok(app, n.gp.op('night.close_provisional', { nightId: n.nightId }));
    const versions = await sql<{ version: number }>(
      admin,
      "SELECT version FROM club.closing_report WHERE night_id = $1 AND kind = 'provisional' ORDER BY version",
      [n.nightId],
    );
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
  });

  it('4 · résolution : écart arbitré sans dette, quarantaine refusée avec motif (nommée, immuable)', async () => {
    const [v] = await sql<{ id: string; amount_fg: number }>(
      admin,
      "SELECT id, amount_fg FROM club.cash_variance WHERE night_id = $1 AND source = 'count' AND status = 'to_review'",
      [n.nightId],
    );
    expect(Number(v?.amount_fg)).toBe(1_000);
    // Le titulaire ne tranche pas son propre écart ; le gérant principal arbitre.
    const self = await apply(
      app,
      dev(1).op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: v!.id,
        action: 'arbitrate',
        note: 'Je tranche',
        decision: 'counting_error',
      }),
    );
    expect(self.status).not.toBe('applied');
    await ok(
      app,
      n.gp.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: v!.id,
        action: 'arbitrate',
        note: 'Billet compté deux fois au tiroir',
        decision: 'counting_error',
      }),
    );
    // Un serveur ne traite pas la quarantaine.
    const denied = await apply(
      app,
      waiter.op('quarantine.resolve', {
        operationId: quarantined,
        resolution: 'rejected_with_reason',
        note: 'Hors période',
      }),
    );
    expect(denied.status).not.toBe('applied');
    await ok(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: quarantined,
        resolution: 'rejected_with_reason',
        note: 'Commande saisie après la fin du service',
      }),
    );
    const again = await apply(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: quarantined,
        resolution: 'rejected_with_reason',
        note: 'Deuxième fois',
      }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
    // L'opération reste au journal avec son auteur ; aucune dette ni retenue créée.
    const [kept] = await sql<{ n: number }>(
      admin,
      'SELECT count(*)::int AS n FROM club.operation WHERE id = $1',
      [quarantined],
    );
    expect(kept?.n).toBe(1);
    expect(await balanceOf(admin, club.id, 'staff_debt')).toBe(0);
  });

  it('5 · clôture définitive, puis saisie hors ligne reçue après : quarantaine, jamais perdue, traitable', async () => {
    await ok(app, n.gp.op('night.close_final', { nightId: n.nightId }));
    expect(await status()).toBe('closed_final');
    const r = await apply(app, orderAt(phone(club.waiters[1]!), beforeEnd));
    expect(r).toMatchObject({ status: 'quarantined', errorCode: 'PERIOD_CLOSED' });
    await ok(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: r.id,
        resolution: 'rejected_with_reason',
        note: 'Soirée verrouillée : commande reportée au registre papier',
      }),
    );
    const open = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.quarantine_item q JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
        WHERE o.night_id = $1 AND q.status = 'open'`,
      [n.nightId],
    );
    expect(open[0]?.n).toBe(0);
  });
});
