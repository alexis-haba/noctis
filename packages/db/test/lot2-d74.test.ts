// D74 (validée avec ajustements) : double comptage indépendant et trois écarts distincts, caisse de l'entrant
// au montant reçu, aucune dette automatique, contestation, recomptage journalisé et arbitrage ; stock transmis
// (physique, endommagé, justification) ; retour après une relève provisoire ; argent arrivé après comptage ;
// approvisionnement simple ou à double contrôle réglé par le patron.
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
const skol = product(club, 'skol');
let n: Night;
let outgoing: Device;
let incomingId: string;
let incoming: Device;

const handover = (
  dev: Device,
  from: string,
  to: string,
  inc: string,
  counted: number,
  kind = 'normal',
) =>
  dev.op('shift.handover', {
    handoverId: newId(),
    fromShiftId: from,
    toShiftId: to,
    incomingMemberId: inc,
    cashCountId: newId(),
    countedCashFg: counted,
    transferId: newId(),
    kind,
  });

beforeAll(async () => {
  n = await openNight(app, admin, club, 'D74 relève');
  outgoing = n.managerDevices.get(counter.id)!;
  incomingId = await freshMember(admin, club.id, 'manager');
  incoming = new Device(club.id, incomingId);
  for (const ct of club.counters)
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: ct.shelfId,
        lines: [{ productId: skol.id, qty: 30, unitCostFg: skol.unitCostFg }],
      }),
    );
});
afterAll(close);

describe('D74 · caisse : double comptage, trois écarts, examen', () => {
  it('attendu 60 000, sortant 55 000, entrant 52 000 → −5 000, −3 000, −8 000 ; caisse entrante 52 000', async () => {
    // 4 Skol servies et payées au comptoir (60 000) ; une facture servie non payée (dette client antérieure).
    const sold = await quickOrder(app, n, waiter, { counterIndex: 1, qty: 4 });
    await ok(
      app,
      outgoing.op('line.serve', {
        items: [{ lineId: sold.lineId, acceptQty: 4, deliverQty: 4, deliveryId: newId() }],
      }),
    );
    await ok(
      app,
      outgoing.op('payment.record', {
        paymentId: newId(),
        tabId: sold.tabId,
        method: 'cash',
        amountFg: 60_000,
        allocations: [{ lineId: sold.lineId, amountFg: 60_000 }],
      }),
    );
    const debt = await quickOrder(app, n, waiter, { counterIndex: 1, qty: 1, tableIndex: 3 });
    await ok(
      app,
      outgoing.op('line.serve', {
        items: [{ lineId: debt.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
      }),
    );
    const receivable = () =>
      sql<{ s: number }>(
        admin,
        `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.account_balance b
           JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
          WHERE a.club_id = $1 AND a.kind = 'tab_receivable' AND a.dim_key LIKE '%' || $2 || '%'`,
        [club.id, debt.tabId],
      );
    const debtBefore = (await receivable())[0]?.s;

    const from = n.shifts.get(counter.id)!;
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: from })).toBe(60_000);
    const to = newId();
    const h = handover(outgoing, from, to, incomingId, 55_000);
    await ok(app, h);
    const tr = await sql<{ id: string }>(
      admin,
      'SELECT transfer_id AS id FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
      [club.id, from],
    );
    const transferId = tr[0]!.id;
    await ok(app, incoming.op('money.transfer.confirm', { transferId, amountReceivedFg: 52_000 }));
    // La caisse de l'entrant démarre avec le montant réellement reçu et confirmé.
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: to })).toBe(52_000);
    const v = await sql<{
      id: string;
      source: string;
      amount_fg: number;
      responsible_member_id: string;
    }>(
      admin,
      `SELECT id, source, amount_fg, responsible_member_id FROM club.cash_variance
        WHERE club_id = $1 AND night_id = $2 ORDER BY created_at`,
      [club.id, n.nightId],
    );
    const initial = v.find((x) => x.source === 'count')!;
    const between = v.find((x) => x.source === 'transfer')!;
    expect(initial.amount_fg).toBe(-5_000); // écart initial (sortant − attendu)
    expect(between.amount_fg).toBe(-3_000); // différence entre les deux comptages
    expect(initial.amount_fg + between.amount_fg).toBe(-8_000); // écart global (entrant − attendu)
    // Aucune dette personnelle automatique ; les dettes clients antérieures restent identiques.
    expect(await balanceOf(admin, club.id, 'staff_debt')).toBe(0);
    expect((await receivable())[0]?.s).toBe(debtBefore);

    // Contestation par la personne concernée ; un serveur étranger à l'écart est refusé.
    await ok(
      app,
      outgoing.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: between.id,
        action: 'contest',
        note: 'J’ai remis 55 000, je conteste le recomptage',
      }),
    );
    const stranger = await apply(
      app,
      waiter.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: between.id,
        action: 'contest',
        note: 'Contestation',
      }),
    );
    expect(stranger.errorCode).toBe('RIGHT_DENIED');
    // Recomptage journalisé : seul le titulaire de la caisse qui a reçu ; un billet retrouvé (+2 000).
    const bad = await apply(
      app,
      outgoing.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: between.id,
        action: 'recount',
        note: 'Recompte',
        recountFg: 60_000,
      }),
    );
    expect(bad.errorCode).toBe('RIGHT_DENIED');
    const recount = await ok(
      app,
      incoming.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: between.id,
        action: 'recount',
        note: 'Billet de 2 000 retrouvé sous le tiroir',
        recountFg: 54_000,
      }),
    );
    expect(recount.result).toMatchObject({ deltaFg: 2_000 });
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: to })).toBe(54_000);
    // Arbitrage nommé par le gérant principal ; jamais par la personne concernée ; une seule fois.
    const self = await apply(
      app,
      outgoing.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: between.id,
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
        varianceId: between.id,
        action: 'arbitrate',
        note: 'Erreur de comptage confirmée après recomptage',
        decision: 'counting_error',
      }),
    );
    const again = await apply(
      app,
      n.gp.op('variance.review', {
        reviewId: newId(),
        kind: 'cash',
        varianceId: between.id,
        action: 'arbitrate',
        note: 'Encore',
        decision: 'accepted_loss',
      }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
    const reviews = await sql<{ action: string }>(
      admin,
      'SELECT action FROM club.variance_review WHERE club_id = $1 AND variance_id = $2 ORDER BY reviewed_at, id',
      [club.id, between.id],
    );
    expect(reviews.map((r) => r.action)).toEqual(['contest', 'recount', 'arbitrate']);
    expect(await balanceOf(admin, club.id, 'staff_debt')).toBe(0);
    // Annulation demandée après le départ du gérant d'origine : l'entrant (relève) la décide.
    const left = await quickOrder(app, n, waiter, { counterIndex: 1, qty: 2, tableIndex: 4 });
    await ok(
      app,
      incoming.op('line.decide', { decisions: [{ lineId: left.lineId, accept: true }] }),
    );
  });
});

describe('D74 · stock transmis, retour après relève provisoire, argent arrivé après comptage', () => {
  it('compte 1 de moins dont 2 endommagées → écart −1 à examiner, 2 en quarantaine, mouvement à son auteur', async () => {
    const ct = club.counters[2]!;
    const holder = n.managerDevices.get(ct.id)!;
    const free = () =>
      balanceOf(admin, club.id, 'stock_free', { location_id: ct.shelfId, product_id: skol.id });
    const reserved = () =>
      balanceOf(admin, club.id, 'stock_reserved', { location_id: ct.shelfId, product_id: skol.id });
    // Une ligne acceptée non remise (réservée) et une partiellement remise passent la relève.
    const part = await quickOrder(app, n, waiter, { counterIndex: 2, qty: 3 });
    await ok(
      app,
      holder.op('line.serve', {
        items: [{ lineId: part.lineId, acceptQty: 3, deliverQty: 1, deliveryId: newId() }],
      }),
    );
    const f0 = await free();
    const r0 = await reserved();
    expect(r0).toBeGreaterThanOrEqual(2);
    const handoverId = newId();
    const countId = newId();
    await ok(
      app,
      holder.op('stock.count', {
        countId,
        locationId: ct.shelfId,
        kind: 'spot',
        handoverId,
        lines: [
          {
            productId: skol.id,
            countedQty: f0 + r0 - 1,
            damagedQty: 2,
            note: '1 manquante, 2 cassées',
          },
        ],
      }),
    );
    const sv = await sql<{ qty: number; status: string }>(
      admin,
      'SELECT qty, status FROM club.stock_variance WHERE club_id = $1 AND source_id = $2',
      [club.id, countId],
    );
    expect(sv).toEqual([{ qty: -1, status: 'to_review' }]);
    expect(
      await balanceOf(admin, club.id, 'stock_quarantine', {
        location_id: ct.shelfId,
        product_id: skol.id,
      }),
    ).toBe(2);
    expect(await free()).toBe(f0 - 3);
    expect(await reserved()).toBe(r0); // la réservation suit le comptoir, rien ne bouge
    const line = await sql<{
      damaged_qty: number;
      note: string;
      counted_by: string;
      handover_id: string;
    }>(
      admin,
      `SELECT l.damaged_qty, l.note, c.counted_by, c.handover_id FROM club.stock_count_line l
         JOIN club.stock_count c ON c.club_id = l.club_id AND c.id = l.count_id WHERE l.club_id = $1 AND l.count_id = $2`,
      [club.id, countId],
    );
    expect(line[0]).toMatchObject({
      damaged_qty: 2,
      note: '1 manquante, 2 cassées',
      counted_by: ct.holder,
      handover_id: handoverId,
    });

    // Relève provisoire, puis retour du gérant d'origine : nouvelle relève, l'historique garde les trois postes.
    const back = await freshMember(admin, club.id, 'manager');
    const backDev = new Device(club.id, back);
    const s1 = n.shifts.get(ct.id)!;
    const s2 = newId();
    const drawer1 = await balanceOf(admin, club.id, 'drawer', { shift_id: s1 });
    await ok(app, handover(holder, s1, s2, back, drawer1, 'provisional'));
    const t2 = await sql<{ id: string | null }>(
      admin,
      'SELECT transfer_id AS id FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
      [club.id, s1],
    );
    if (t2[0]?.id)
      await ok(
        app,
        backDev.op('money.transfer.confirm', { transferId: t2[0].id, amountReceivedFg: drawer1 }),
      );
    // L'entrant remet la ligne partiellement remise acceptée par le sortant (2 restantes).
    await ok(
      app,
      backDev.op('line.deliver', {
        deliveries: [{ deliveryId: newId(), lineId: part.lineId, qty: 2 }],
      }),
    );
    // Paiement encaissé hors ligne par le provisoire pendant son poste, reçu après la relève de retour.
    const late = await quickOrder(app, n, waiter, { counterIndex: 2, qty: 1, tableIndex: 5 });
    await ok(
      app,
      backDev.op('line.serve', {
        items: [{ lineId: late.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
      }),
    );
    const lateFg = 15_000;
    await new Promise((r) => setTimeout(r, 5));
    const payLate = backDev.op(
      'payment.record',
      {
        paymentId: newId(),
        tabId: late.tabId,
        method: 'cash',
        amountFg: lateFg,
        allocations: [{ lineId: late.lineId, amountFg: lateFg }],
      },
      { at: new Date(), offline: true },
    );
    await new Promise((r) => setTimeout(r, 5));
    const s3 = newId();
    await ok(
      app,
      handover(
        backDev,
        s2,
        s3,
        ct.holder,
        await balanceOf(admin, club.id, 'drawer', { shift_id: s2 }),
      ),
    );
    const chain = await sql<{ id: string; holder_member_id: string; handover_type: string }>(
      admin,
      `SELECT id, holder_member_id, handover_type FROM club.shift WHERE club_id = $1 AND counter_id = $2 AND night_id = $3 ORDER BY opened_at`,
      [club.id, ct.id, n.nightId],
    );
    expect(chain.map((c) => c.holder_member_id)).toEqual([ct.holder, back, ct.holder]);
    expect(chain[1]?.handover_type).toBe('provisional');

    const lateRes = await apply(app, payLate);
    // Saisie datée d'avant la relève de retour : appliquée au poste provisoire (tiroir clos), à son auteur.
    expect(lateRes.status, JSON.stringify(lateRes)).toBe('applied');
    {
      expect(await balanceOf(admin, club.id, 'drawer', { shift_id: s2 })).toBe(lateFg);
      const declare = await apply(
        app,
        backDev.op('money.transfer.declare', {
          transferId: newId(),
          kind: 'cash_handover',
          nightId: n.nightId,
          fromShiftId: s2,
          toShiftId: s3,
          amountFg: lateFg,
        }),
      );
      expect(declare.status, JSON.stringify(declare)).toBe('applied');
      expect(await balanceOf(admin, club.id, 'drawer', { shift_id: s2 })).toBe(0);
      // Un tiers ne vide pas le tiroir d'un autre.
      const steal = await apply(
        app,
        holder.op('money.transfer.declare', {
          transferId: newId(),
          kind: 'cash_handover',
          nightId: n.nightId,
          fromShiftId: s1,
          toShiftId: s3,
          amountFg: 1,
        }),
      );
      expect(steal.status).not.toBe('applied');
    }
  });
});

describe('D74 · approvisionnement simple ou à double contrôle', () => {
  it('double contrôle par défaut ; le patron passe en simple ; une seule sortie même rejouée', async () => {
    const ct = club.counters[2]!;
    const holder = n.managerDevices.get(ct.id)!;
    const storeroom = club.storerooms[0]!;
    const send = (dev: Device, transferId: string) =>
      dev.op('stock.transfer.send', {
        transferId,
        productId: skol.id,
        fromLocationId: storeroom,
        toLocationId: ct.shelfId,
        qty: 6,
      });
    // Stock propre au test (la base de test est partagée entre exécutions).
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: storeroom,
        lines: [{ productId: skol.id, qty: 24, unitCostFg: skol.unitCostFg }],
      }),
    );
    // Double contrôle (par défaut) : le gérant affecté au magasin prélève, mais ne réceptionne pas lui-même.
    const t0 = newId();
    await ok(app, send(holder, t0));
    expect(
      (await apply(app, holder.op('stock.transfer.receive', { transferId: t0, qtyReceived: 6 })))
        .errorCode,
    ).toBe('SAME_PERSON');
    const t1 = t0;
    await ok(app, n.gp.op('stock.transfer.receive', { transferId: t1, qtyReceived: 6 }));
    // Seul le patron règle le mode.
    expect(
      (await apply(app, n.gp.op('club.storeroom_mode', { settingId: newId(), mode: 'simple' })))
        .errorCode,
    ).toBe('RIGHT_DENIED');
    const owner = new Device(club.id, club.owner);
    await ok(app, owner.op('club.storeroom_mode', { settingId: newId(), mode: 'simple' }));
    await new Promise((r) => setTimeout(r, 5));
    const t2 = newId();
    const free0 = await balanceOf(admin, club.id, 'stock_free', {
      location_id: ct.shelfId,
      product_id: skol.id,
    });
    await ok(app, send(holder, t2));
    const recv = holder.op('stock.transfer.receive', { transferId: t2, qtyReceived: 6 });
    await ok(app, recv);
    expect((await apply(app, recv)).status).toBe('applied'); // même opération rejouée : même résultat
    const twice = await apply(
      app,
      holder.op('stock.transfer.receive', { transferId: t2, qtyReceived: 6 }),
    );
    expect(twice.errorCode).toBe('ALREADY_DONE');
    expect(
      await balanceOf(admin, club.id, 'stock_free', {
        location_id: ct.shelfId,
        product_id: skol.id,
      }),
    ).toBe(free0 + 6);
    // Retour au double contrôle pour les autres suites.
    await new Promise((r) => setTimeout(r, 5));
    await ok(app, owner.op('club.storeroom_mode', { settingId: newId(), mode: 'dual' }));
  });
});
