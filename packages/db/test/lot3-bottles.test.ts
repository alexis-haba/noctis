// Lot 3 · 3.4 (S21, D88) : bouteilles entamées suivies une à une, ventes à la dose, mesures, transferts, pertes.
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
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const owner = new Device(club.id, club.owner);
const ct = club.counters.find((c) => c.holder !== club.headManager) ?? club.counters[1]!;
const other = club.counters.find((c) => c.id !== ct.id && c.holder !== club.headManager)!;
const table = club.tables.find((t) => !t.vip)!;
const vipTable = club.tables.find((t) => t.vip)!;
const waiter = new Device(club.id, club.waiters[0]!);
const COST = 750_000; // coût d'une bouteille de 750 ml : 1 000 FG le ml
let n: Night;
let productId: string;
let unitFormat: string;
let shot: string;
let double: string;

const bottles = () =>
  sql<{
    id: string;
    number: number;
    location_id: string;
    status: string;
    source: string;
    initial_ml: number;
  }>(
    admin,
    `SELECT id, number, location_id, status, source, initial_ml FROM club.open_bottle
      WHERE club_id = $1 AND product_id = $2 ORDER BY number`,
    [club.id, productId],
  );
const content = async (bottleId: string) => {
  const [r] = await sql<{ s: number }>(
    admin,
    `SELECT coalesce(sum(b.balance), 0)::int AS s FROM club.account_balance b
       JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
      WHERE a.club_id = $1 AND a.kind = 'open_bottle' AND a.dim_key LIKE '%ref=' || $2 || '%'`,
    [club.id, bottleId],
  );
  return r?.s ?? 0;
};
const free = (loc: string) =>
  balanceOf(admin, club.id, 'stock_free', { location_id: loc, product_id: productId });

/** Commande, acceptation et (éventuellement) remise d'une ligne à la dose au comptoir donné. */
async function pour(
  counter: typeof ct,
  formatId: string,
  qty: number,
  opts: { deliver?: number; tableId?: string; offline?: boolean } = {},
) {
  const lineId = newId();
  await ok(
    app,
    waiter.op('order.create', {
      orderId: newId(),
      nightId: n.nightId,
      counterId: counter.id,
      tab: { tabId: newId(), isNew: true, tableId: opts.tableId ?? table.id },
      lines: [{ lineId, saleFormatId: formatId, qty }],
    }),
  );
  const m = n.managerDevices.get(counter.id)!;
  const when = opts.offline ? { offline: true, at: new Date() } : {};
  const d = await apply(app, m.op('line.decide', { decisions: [{ lineId, accept: true }] }, when));
  if (d.status === 'applied' && (opts.deliver ?? qty) > 0)
    await ok(
      app,
      m.op('line.deliver', {
        deliveries: [{ deliveryId: newId(), lineId, qty: opts.deliver ?? qty }],
      }),
    );
  return { lineId, decide: d };
}

beforeAll(async () => {
  n = await openNight(app, admin, club, '3.4 bouteilles');
  productId = newId();
  await ok(
    app,
    owner.op('product.save', {
      productId,
      name: `Whisky 75 cl · ${productId.slice(-6)}`,
      category: 'Spiritueux',
      stockUnit: 'bottle',
      volumeMl: 750,
      active: true,
    }),
  );
  unitFormat = newId();
  shot = newId();
  double = newId();
  const suffix = productId.slice(-6);
  await ok(
    app,
    owner.op('format.save', {
      formatId: unitFormat,
      productId,
      label: `Bouteille ${suffix}`,
      unitsOut: 1,
      active: true,
    }),
  );
  await ok(
    app,
    owner.op('format.save', {
      formatId: shot,
      productId,
      label: `Shot ${suffix}`,
      doseMl: 30,
      kind: 'shot',
      active: true,
    }),
  );
  await ok(
    app,
    owner.op('format.save', {
      formatId: double,
      productId,
      label: `Double ${suffix}`,
      doseMl: 60,
      kind: 'double',
      active: true,
    }),
  );
  for (const [f, price] of [
    [unitFormat, 1_500_000],
    [shot, 60_000],
    [double, 110_000],
  ] as const)
    await ok(app, owner.op('price.set', { priceId: newId(), saleFormatId: f, priceFg: price }));
  // Prix indépendant par espace : le shot coûte plus cher en espace VIP.
  await ok(
    app,
    owner.op('price.set', {
      priceId: newId(),
      saleFormatId: shot,
      areaId: vipTable.areaId,
      priceFg: 80_000,
    }),
  );
  for (const c of [ct, other])
    await ok(
      app,
      n.managerDevices.get(c.id)!.op('stock.receive', {
        receiptId: newId(),
        locationId: c.shelfId,
        lines: [{ productId, qty: c === ct ? 3 : 1, unitCostFg: COST }],
      }),
    );
});
afterAll(close);

describe('3.4 · configuration des doses', () => {
  it('dose : produit sans volume refusé, dose supérieure au volume refusée, gérant sans droit refusé', async () => {
    // Produit sans volume connu (créé pour le test : la base est partagée entre fichiers).
    const noVolume = newId();
    await ok(
      app,
      owner.op('product.save', {
        productId: noVolume,
        name: `Sans volume ${noVolume.slice(-6)}`,
        category: 'Bières',
        stockUnit: 'bottle',
        active: true,
      }),
    );
    const r1 = await apply(
      app,
      owner.op('format.save', {
        formatId: newId(),
        productId: noVolume,
        label: `Verre ${newId().slice(-6)}`,
        doseMl: 25,
        active: true,
      }),
    );
    expect(r1.errorCode).toBe('VALIDATION');
    const r2 = await apply(
      app,
      owner.op('format.save', {
        formatId: newId(),
        productId,
        label: `Magnum ${newId().slice(-6)}`,
        doseMl: 900,
        active: true,
      }),
    );
    expect(r2.errorCode).toBe('VALIDATION');
    const m = n.managerDevices.get(ct.id)!;
    const r3 = await apply(
      app,
      m.op('product.pour_tolerance', { settingId: newId(), productId, toleranceMl: 50 }),
    );
    expect(r3.status).not.toBe('applied');
  });
});

describe('3.4 · ventes à la dose (S21, D88)', () => {
  it('S21 : cinq shots de 30 ml ouvrent une bouteille de 750 ml → 600 ml, coût au volume sorti', async () => {
    const before = await free(ct.shelfId);
    const { lineId } = await pour(ct, shot, 5);
    expect(await free(ct.shelfId)).toBe(before - 1);
    const [b] = await bottles();
    expect(b).toMatchObject({
      status: 'open',
      source: 'opened',
      initial_ml: 750,
    });
    expect(await content(b!.id)).toBe(600);
    const [line] = await sql<{ cost_fg: number; unit_price_fg: number }>(
      admin,
      'SELECT cost_fg, unit_price_fg FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, lineId],
    );
    expect(line).toEqual({ cost_fg: 150_000, unit_price_fg: 60_000 });
  });

  it('prix indépendant par espace : le shot en espace VIP au tarif VIP', async () => {
    const { lineId } = await pour(ct, shot, 1, { tableId: vipTable.id });
    const [line] = await sql<{ unit_price_fg: number }>(
      admin,
      'SELECT unit_price_fg FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, lineId],
    );
    expect(line?.unit_price_fg).toBe(80_000);
  });

  it('mesure : théorique 570, mesuré 560 → −10 à examiner ; tolérance versionnée 10 ml → écart expliqué', async () => {
    const [b] = await bottles();
    const m = n.managerDevices.get(ct.id)!;
    const r = await ok(
      app,
      m.op('bottle.measure', { measureId: newId(), bottleId: b!.id, measuredMl: 560 }),
    );
    expect(r.result).toMatchObject({
      theoreticalMl: 570,
      measuredMl: 560,
      diffMl: -10,
      withinTolerance: false,
    });
    await ok(
      app,
      owner.op('product.pour_tolerance', { settingId: newId(), productId, toleranceMl: 10 }),
    );
    const r2 = await ok(
      app,
      m.op('bottle.measure', { measureId: newId(), bottleId: b!.id, measuredMl: 555 }),
    );
    expect(r2.result).toMatchObject({ diffMl: -5, withinTolerance: true });
    const vs = await sql<{ qty: number; unit: string; status: string }>(
      admin,
      `SELECT qty, unit, status FROM club.stock_variance WHERE club_id = $1 AND bottle_id = $2 ORDER BY created_at`,
      [club.id, b!.id],
    );
    expect(vs).toEqual([
      { qty: -10, unit: 'ml', status: 'to_review' },
      { qty: -5, unit: 'ml', status: 'explained' },
    ]);
    expect(await content(b!.id)).toBe(555);
  });

  it('restes d’abord : 10 doubles (600 ml) vident la bouteille entamée avant d’en ouvrir une autre', async () => {
    const { lineId } = await pour(ct, double, 10, { deliver: 0 });
    const [a, b2] = await bottles();
    expect(await content(a!.id)).toBe(0);
    expect(await content(b2!.id)).toBe(750 - 45);
    // Annulation de 2 doubles avant remise : 120 ml retournent dans les bouteilles d'où ils venaient
    // (les derniers prélèvements d'abord : 45 ml dans la nouvelle, 75 ml dans l'ancienne).
    const m = n.managerDevices.get(ct.id)!;
    await ok(
      app,
      m.op('line.cancel', {
        cancellationId: newId(),
        lineId,
        qty: 2,
        reason: 'Client parti avant service',
      }),
    );
    expect(await content(b2!.id)).toBe(750);
    expect(await content(a!.id)).toBe(75);
    await ok(app, m.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId, qty: 8 }] }));
    const pours = await sql<{ bottle_id: string; s: number }>(
      admin,
      `SELECT bottle_id, sum(qty_ml)::int AS s FROM club.bottle_event WHERE club_id = $1 AND line_id = $2 AND kind = 'pour'
        GROUP BY bottle_id`,
      [club.id, lineId],
    );
    expect(pours).toEqual([{ bottle_id: a!.id, s: 480 }]);
    // Bouteille vide mesurée à 0 : terminée ; plus aucune sortie possible.
    await ok(app, m.op('bottle.measure', { measureId: newId(), bottleId: a!.id, measuredMl: 0 }));
    expect(
      (
        await apply(
          app,
          m.op('bottle.measure', { measureId: newId(), bottleId: a!.id, measuredMl: 0 }),
        )
      ).errorCode,
    ).toBe('ALREADY_DONE');
  });

  it('transfert entre comptoirs : la bouteille entamée passe avant les bouteilles entières du comptoir', async () => {
    const [, b2] = await bottles();
    const m = n.managerDevices.get(ct.id)!;
    const ml = await content(b2!.id);
    await ok(
      app,
      m.op('bottle.transfer', {
        transferId: newId(),
        bottleId: b2!.id,
        toLocationId: other.shelfId,
      }),
    );
    expect(await content(b2!.id)).toBe(ml);
    const wholeBefore = await free(other.shelfId);
    await pour(other, shot, 2);
    expect(await free(other.shelfId)).toBe(wholeBefore);
    expect(await content(b2!.id)).toBe(ml - 60);
  });

  it('pertes : renversé au coût du volume ; offert sans accord refusé ; jamais plus que le contenu', async () => {
    const [, b2] = await bottles();
    const m = n.managerDevices.get(other.id)!;
    const ml = await content(b2!.id);
    const lost = await ok(
      app,
      m.op('bottle.loss', {
        lossId: newId(),
        bottleId: b2!.id,
        ml: 30,
        cause: 'spilled',
        reason: 'Renversé au service',
      }),
    );
    expect(lost.result).toMatchObject({ ml: 30, valueFg: 30_000 });
    expect(await content(b2!.id)).toBe(ml - 30);
    expect(
      (
        await apply(
          app,
          m.op('bottle.loss', {
            lossId: newId(),
            bottleId: b2!.id,
            ml: 30,
            cause: 'offered',
            reason: 'Client fidèle',
          }),
        )
      ).errorCode,
    ).toBe('RIGHT_DENIED');
    expect(
      (
        await apply(
          app,
          m.op('bottle.loss', {
            lossId: newId(),
            bottleId: b2!.id,
            ml: 5000,
            cause: 'broken',
            reason: 'Bouteille cassée',
          }),
        )
      ).errorCode,
    ).toBe('VALIDATION');
  });

  it('en ligne, volume insuffisant refusé ; hors ligne, le service a eu lieu : écart en ml à examiner', async () => {
    const [, b2] = await bottles();
    const have = (await content(b2!.id)) + (await free(other.shelfId)) * 750;
    const shots = Math.floor(have / 30) + 2;
    const online = await pour(other, shot, shots, { deliver: 0 });
    expect(online.decide.errorCode).toBe('STOCK_INSUFFICIENT');
    const offline = await pour(other, shot, shots, { deliver: 0, offline: true });
    expect(offline.decide.status).toBe('applied');
    const [v] = await sql<{ qty: number; unit: string; source: string }>(
      admin,
      `SELECT qty, unit, source FROM club.stock_variance WHERE club_id = $1 AND source_id = $2`,
      [club.id, offline.lineId],
    );
    expect(v).toEqual({ qty: -(shots * 30 - have), unit: 'ml', source: 'offline_excess' });
  });

  it('bouteille entière vendue puis annulée, entamée conservée : suivie avec son volume restant', async () => {
    const { lineId } = await pour(ct, unitFormat, 1);
    const m = n.managerDevices.get(ct.id)!;
    await ok(
      app,
      m.op('line.cancel', {
        cancellationId: newId(),
        lineId,
        qty: 1,
        reason: 'Client mécontent, bouteille entamée',
        outcome: 'opened_kept',
        remainingMl: 500,
      }),
    );
    const kept = (await bottles()).find((b) => b.source === 'cancel_kept');
    expect(kept).toMatchObject({ initial_ml: 500, location_id: ct.shelfId, status: 'open' });
    expect(await content(kept!.id)).toBe(500);
  });

  it('accès croisé : une bouteille d’un autre établissement est introuvable', async () => {
    const [b] = await bottles();
    const hz = fx.clubs.horizon;
    const r = await apply(
      app,
      new Device(hz.id, hz.headManager).op('bottle.measure', {
        measureId: newId(),
        bottleId: b!.id,
        measuredMl: 10,
      }),
    );
    expect(r.errorCode).toBe('NOT_FOUND');
  });
});
