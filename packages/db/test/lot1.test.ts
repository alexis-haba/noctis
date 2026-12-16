// Lot 1 — recette de la première démonstration (Le Baobab), au niveau du moteur d'opérations :
// ouverture par un serveur désigné, table VIP partagée par deux serveurs, vente directe, encaissements,
// remise d'argent avec écart, annulation validée par le gérant d'origine, configuration des tables (D46).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, apply, balanceOf, fx, newId, ok, pools, product, sql } from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.baobab;
const counter = club.counters[0]!;
const gp = new Device(club.id, club.headManager);
const owner = new Device(club.id, club.owner);
const w1 = new Device(club.id, club.waiters[0]!);
const w2 = new Device(club.id, club.waiters[1]!);
const vip = club.tables.find((t) => t.vip)!;
let nightId = '';
let shiftId = '';

const order = async (
  dev: Device,
  tab: { tabId: string; isNew: true; tableId?: string } | { tabId: string; isNew: false },
  key: string,
  qty: number,
) => {
  const lineId = newId();
  const r = await apply(
    app,
    dev.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: counter.id,
      tab,
      lines: [{ lineId, saleFormatId: product(club, key).formatId, qty }],
    }),
  );
  return { r, lineId };
};
const serve = async (lineId: string, qty: number) => {
  await ok(app, gp.op('line.decide', { decisions: [{ lineId, accept: true }] }));
  await ok(app, gp.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId, qty }] }));
};

beforeAll(async () => {
  const running = await sql<{ id: string }>(
    admin,
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
    [club.id],
  );
  for (const r of running) await ok(app, gp.op('night.end_service', { nightId: r.id }));
});
afterAll(close);

describe('Lot 1 — première démonstration (Le Baobab)', () => {
  it('1. un serveur ne peut ouvrir la soirée que s’il est désigné (mission d’ouverture)', async () => {
    const tryOpen = () =>
      apply(
        app,
        w1.op('night.open', {
          nightId: newId(),
          label: 'Démo',
          openingMode: 'designated_waiter',
        }),
      );
    expect((await tryOpen()).errorCode).toBe('RIGHT_DENIED');
    const now = Date.now();
    await ok(
      app,
      owner.op('mission.assign', {
        missionId: newId(),
        memberId: club.waiters[0]!,
        kind: 'opening',
        validFrom: new Date(now - 60_000).toISOString(),
        validTo: new Date(now + 6 * 3600_000).toISOString(),
        reason: 'Ouverture de la démonstration',
      }),
    );
    nightId = newId();
    await ok(
      app,
      w1.op('night.open', { nightId, label: 'Démo Lot 1', openingMode: 'designated_waiter' }),
    );
    // Contrôle n° 5 (S32) : la seule mission d'ouverture ne permet pas de vendre.
    const sale = await apply(
      app,
      w1.op('sale.direct', {
        orderId: newId(),
        nightId,
        counterId: counter.id,
        paymentId: newId(),
        method: 'cash',
        lines: [{ lineId: newId(), saleFormatId: product(club, 'eau').formatId, qty: 1 }],
      }),
    );
    expect(sale.errorCode).toBe('RIGHT_DENIED');
  });

  it('2. le gérant rejoint la soirée et ouvre sa caisse', async () => {
    shiftId = newId();
    await ok(
      app,
      gp.op('shift.open', {
        shiftId,
        nightId,
        counterId: counter.id,
        holderMemberId: club.headManager,
        kind: 'regular',
      }),
    );
  });

  const tab1 = newId();
  const tab2 = newId();
  let line1 = '';
  let line2 = '';

  it('3–4. table VIP : tarif VIP figé, acceptation (réservation) puis remise (sortie)', async () => {
    const skol = product(club, 'skol');
    const o = await order(w1, { tabId: tab1, isNew: true, tableId: vip.id }, 'skol', 4);
    expect(o.r.status).toBe('applied');
    const lines = o.r.result['lines'] as { unitPriceFg: number }[];
    expect(lines[0]?.unitPriceFg).toBe(skol.vipPriceFg);
    line1 = o.lineId;
    await serve(line1, 4);
    const out = await balanceOf(admin, club.id, 'stock_out', {
      night_id: nightId,
      product_id: skol.id,
    });
    expect(out).toBe(4);
  });

  it('5–6. un deuxième serveur commande sur la même table, sur sa propre facture', async () => {
    // Sur la facture du collègue : refusé (titulaire).
    const foreign = await order(w2, { tabId: tab1, isNew: false }, 'coca', 1);
    expect(foreign.r.errorCode).toBe('RIGHT_DENIED');
    // Table occupée : une nouvelle facture s'y ouvre quand même.
    const o = await order(w2, { tabId: tab2, isNew: true, tableId: vip.id }, 'redbull', 2);
    expect(o.r.status).toBe('applied');
    line2 = o.lineId;
    await serve(line2, 2);
    const tabs = await sql<{ n: number; holders: number }>(
      admin,
      `SELECT count(*)::int AS n, count(DISTINCT holder_member_id)::int AS holders FROM club.tab
        WHERE club_id = $1 AND night_id = $2 AND table_id = $3 AND status = 'open'`,
      [club.id, nightId, vip.id],
    );
    expect(tabs[0]).toEqual({ n: 2, holders: 2 });
  });

  it('7. T03 : client debout, vente directe rejouée → 1 vente, 1 encaissement, aucun serveur crédité', async () => {
    const op = gp.op('sale.direct', {
      orderId: newId(),
      nightId,
      counterId: counter.id,
      paymentId: newId(),
      method: 'cash',
      lines: [{ lineId: newId(), saleFormatId: product(club, 'redbull').formatId, qty: 2 }],
    });
    const first = await ok(app, op);
    expect(first.result['totalFg']).toBe(2 * 25_000);
    const again = await ok(app, op);
    expect(again.replay).toBe(true);
    const pays = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.payment WHERE club_id = $1 AND operation_id = $2`,
      [club.id, op.id],
    );
    expect(pays[0]?.n).toBe(1);
    expect(
      await balanceOf(admin, club.id, 'waiter_cash', { night_id: nightId, member_id: gp.memberId }),
    ).toBe(0);
  });

  it('8. un client règle au comptoir : l’argent entre dans la caisse du poste', async () => {
    const before = await balanceOf(admin, club.id, 'drawer', { shift_id: shiftId });
    const amount = 4 * product(club, 'skol').vipPriceFg;
    await ok(
      app,
      gp.op('payment.record', {
        paymentId: newId(),
        tabId: tab1,
        method: 'cash',
        amountFg: amount,
        allocations: [{ lineId: line1, amountFg: amount }],
      }),
    );
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: shiftId })).toBe(before + amount);
  });

  it('9–10. le serveur encaisse, remet l’argent au gérant ; écart examiné, jamais effacé', async () => {
    const amount = 2 * product(club, 'redbull').vipPriceFg; // 60 000 FG
    await ok(
      app,
      w2.op('payment.record', {
        paymentId: newId(),
        tabId: tab2,
        method: 'cash',
        amountFg: amount,
        allocations: [{ lineId: line2, amountFg: amount }],
      }),
    );
    // S14 : détenu par le serveur, hors de la caisse physique.
    expect(
      await balanceOf(admin, club.id, 'waiter_cash', {
        night_id: nightId,
        member_id: w2.memberId,
      }),
    ).toBe(amount);
    const transferId = newId();
    await ok(
      app,
      w2.op('money.transfer.declare', {
        transferId,
        kind: 'cash_handover',
        nightId,
        toShiftId: shiftId,
        amountFg: amount,
      }),
    );
    const r = await ok(
      app,
      gp.op('money.transfer.confirm', {
        transferId,
        amountReceivedFg: amount - 10_000,
        note: 'Il manque un billet de 10 000',
      }),
    );
    expect(r.result).toMatchObject({ status: 'to_review', varianceFg: -10_000 });
    const t = await sql<{ amount_declared_fg: number; amount_received_fg: number }>(
      admin,
      'SELECT amount_declared_fg, amount_received_fg FROM club.money_transfer WHERE club_id = $1 AND id = $2',
      [club.id, transferId],
    );
    expect(t[0]).toMatchObject({
      amount_declared_fg: amount,
      amount_received_fg: amount - 10_000,
    });
  });

  it('11. annulation : demandée par le serveur, validée par le gérant d’origine seulement', async () => {
    const o = await order(w1, { tabId: tab1, isNew: false }, 'guinness', 2);
    expect(o.r.status).toBe('applied');
    await ok(app, gp.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }));
    const guinness = product(club, 'guinness');
    const freeBefore = await balanceOf(admin, club.id, 'stock_free', {
      location_id: counter.shelfId,
      product_id: guinness.id,
    });
    // Le serveur n'annule pas lui-même une ligne acceptée…
    const direct = await apply(
      app,
      w1.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 2,
        reason: 'Client parti',
      }),
    );
    expect(direct.errorCode).toBe('RIGHT_DENIED');
    // … il la demande (rien ne bouge) ; un autre serveur ne la demande pas pour lui.
    const other = await apply(
      app,
      w2.op('line.cancel_request', {
        requestId: newId(),
        lineId: o.lineId,
        qty: 2,
        reason: 'Client parti',
      }),
    );
    expect(other.errorCode).toBe('RIGHT_DENIED');
    const requestId = newId();
    await ok(
      app,
      w1.op('line.cancel_request', { requestId, lineId: o.lineId, qty: 2, reason: 'Client parti' }),
    );
    expect(
      (
        await apply(
          app,
          w1.op('line.cancel_request', {
            requestId: newId(),
            lineId: o.lineId,
            qty: 1,
            reason: 'Encore',
          }),
        )
      ).errorCode,
    ).toBe('ALREADY_DONE');
    // Le patron n'est pas le gérant d'origine.
    const byOwner = await apply(
      app,
      owner.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 2,
        reason: 'Client parti',
        requestId,
      }),
    );
    expect(byOwner.errorCode).toBe('RIGHT_DENIED');
    // Quantité différente de la demande : refusée.
    const wrongQty = await apply(
      app,
      gp.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 1,
        reason: 'Client parti',
        requestId,
      }),
    );
    expect(wrongQty.errorCode).toBe('VALIDATION');
    const cancellationId = newId();
    await ok(
      app,
      gp.op('line.cancel', {
        cancellationId,
        lineId: o.lineId,
        qty: 2,
        reason: 'Client parti',
        requestId,
      }),
    );
    const req = await sql<{ status: string; decided_by: string; cancellation_id: string }>(
      admin,
      'SELECT status, decided_by, cancellation_id FROM club.cancel_request WHERE club_id = $1 AND id = $2',
      [club.id, requestId],
    );
    expect(req[0]).toEqual({
      status: 'approved',
      decided_by: club.headManager,
      cancellation_id: cancellationId,
    });
    // Réservation libérée (D16) ; ligne annulée.
    expect(
      await balanceOf(admin, club.id, 'stock_free', {
        location_id: counter.shelfId,
        product_id: guinness.id,
      }),
    ).toBe(freeBefore + 2);
  });

  it('11 bis. le gérant d’origine peut refuser la demande, avec un motif', async () => {
    const o = await order(w1, { tabId: tab1, isNew: false }, 'eau', 1);
    await serve(o.lineId, 1);
    const requestId = newId();
    await ok(
      app,
      w1.op('line.cancel_request', { requestId, lineId: o.lineId, qty: 1, reason: 'Erreur' }),
    );
    await ok(
      app,
      gp.op('line.cancel_decline', { requestId, reason: 'Bouteille déjà ouverte et servie' }),
    );
    const again = await apply(
      app,
      gp.op('line.cancel_decline', { requestId, reason: 'Toujours non' }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
  });
});

describe('D46 — espaces et tables', () => {
  it('le gérant principal crée un espace et des tables (ordinaire, VIP) ; un serveur ne peut pas', async () => {
    const areaId = newId();
    const denied = await apply(
      app,
      w1.op('area.save', { areaId, name: 'Rooftop', sort: 9, active: true }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    await ok(app, gp.op('area.save', { areaId, name: 'Rooftop', sort: 9, active: true }));
    const dup = await apply(
      app,
      gp.op('area.save', { areaId: newId(), name: 'rooftop', sort: 1, active: true }),
    );
    expect(dup.errorCode).toBe('VALIDATION');
    const plain = newId();
    const vipT = newId();
    await ok(
      app,
      gp.op('table.save', {
        tableId: plain,
        areaId,
        label: 'R1',
        capacity: 4,
        vip: false,
        active: true,
      }),
    );
    await ok(
      app,
      owner.op('table.save', {
        tableId: vipT,
        areaId,
        label: 'R2',
        capacity: 8,
        vip: true,
        active: true,
      }),
    );
    const rows = await sql<{ label: string; vip: boolean }>(
      admin,
      `SELECT label, vip_section_id IS NOT NULL AS vip FROM club.venue_table WHERE club_id = $1 AND area_id = $2 ORDER BY label`,
      [club.id, areaId],
    );
    expect(rows).toEqual([
      { label: 'R1', vip: false },
      { label: 'R2', vip: true },
    ]);
  });

  it('chaque espace a ses tables ordinaires et VIP ; un nouveau carré VIP reprend le tarif VIP (D49)', async () => {
    const salle = club.areas.find((a) => a.name === 'Salle')!;
    const tableId = newId();
    await ok(
      app,
      gp.op('table.save', {
        tableId,
        areaId: salle.id,
        label: 'S-VIP1',
        capacity: 6,
        vip: true,
        active: true,
      }),
    );
    const inSalle = await sql<{ vip: number; plain: number }>(
      admin,
      `SELECT count(*) FILTER (WHERE vip_section_id IS NOT NULL)::int AS vip,
              count(*) FILTER (WHERE vip_section_id IS NULL)::int AS plain
         FROM club.venue_table WHERE club_id = $1 AND area_id = $2`,
      [club.id, salle.id],
    );
    expect(inSalle[0]?.vip).toBe(1);
    expect(inSalle[0]?.plain).toBeGreaterThan(0);
    const o = await order(w1, { tabId: newId(), isNew: true, tableId }, 'skol', 1);
    const lines = o.r.result['lines'] as { unitPriceFg: number }[];
    expect(lines[0]?.unitPriceFg).toBe(product(club, 'skol').vipPriceFg);
  });

  it('une table qui porte une facture ouverte ne se désactive pas ; une table inactive ne prend pas de commande', async () => {
    const r = await apply(
      app,
      gp.op('table.save', {
        tableId: vip.id,
        areaId: vip.areaId,
        label: vip.label,
        capacity: 6,
        vip: true,
        active: false,
      }),
    );
    expect(r.errorCode).toBe('LINE_STATE');
    const free = club.tables.find((t) => !t.vip && t.label === 'T15')!;
    await ok(
      app,
      gp.op('table.save', {
        tableId: free.id,
        areaId: free.areaId,
        label: free.label,
        capacity: 6,
        vip: false,
        active: false,
      }),
    );
    const o = await order(w1, { tabId: newId(), isNew: true, tableId: free.id }, 'eau', 1);
    expect(o.r.errorCode).toBe('NOT_FOUND');
    await ok(
      app,
      gp.op('table.save', {
        tableId: free.id,
        areaId: free.areaId,
        label: free.label,
        capacity: 6,
        vip: false,
        active: true,
      }),
    );
  });
});
