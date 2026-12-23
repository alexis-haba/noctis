// Recette S64 (origine du tarif, mode « espace du client ») : dix bouteilles commandées depuis l'espace Super VIP à
// 30 000 FG, retirées au comptoir du plein air, coûtent 300 000 FG ; le stock diminue au plein air, pas au VIP.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const vin = product(club, 'vin');
const vipTable = club.tables.find((t) => t.vip)!;
const owner = new Device(club.id, club.owner);
const waiter = new Device(club.id, club.waiters[3]!);
let n: Night;
let outdoor: (typeof club.counters)[number];

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Recette S64');
  // Le comptoir du plein air : celui dont l'espace par défaut n'est pas le VIP.
  const vipAreas = new Set(club.areas.filter((x) => x.vip).map((x) => x.id));
  const rows = await sql<{ id: string; area: string | null }>(
    admin,
    'SELECT id, default_area_id AS area FROM club.counter WHERE club_id = $1 AND id = ANY($2::uuid[])',
    [club.id, club.counters.map((c) => c.id)],
  );
  const row = rows.find((r) => !vipAreas.has(r.area ?? ''));
  outdoor = club.counters.find((c) => c.id === row!.id)!;
  await ok(
    app,
    owner.op('price.set', {
      priceId: newId(),
      saleFormatId: vin.formatId,
      vipSectionId: club.vipSectionId,
      priceFg: 30_000,
    }),
  );
  await ok(
    app,
    n.gp.op('stock.receive', {
      receiptId: newId(),
      locationId: outdoor.shelfId,
      lines: [{ productId: vin.id, qty: 12, unitCostFg: vin.unitCostFg }],
    }),
  );
});
afterAll(close);

describe('S64 · tarif de l’espace du client, stock du comptoir fournisseur', () => {
  it('10 bouteilles Super VIP à 30 000 FG retirées au plein air → 300 000 FG, stock du plein air −10', async () => {
    const shelf = { location_id: outdoor.shelfId, product_id: vin.id };
    const vipShelves = club.counters.filter((c) => c.id !== outdoor.id).map((c) => c.shelfId);
    const vipBefore = await Promise.all(
      vipShelves.map((l) =>
        balanceOf(admin, club.id, 'stock_free', { location_id: l, product_id: vin.id }),
      ),
    );
    const before = await balanceOf(admin, club.id, 'stock_free', shelf);
    const lineId = newId();
    await ok(
      app,
      waiter.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: outdoor.id,
        tab: { tabId: newId(), isNew: true, tableId: vipTable.id },
        lines: [{ lineId, saleFormatId: vin.formatId, qty: 10 }],
      }),
    );
    await acceptAndDeliver(app, n, outdoor.id, lineId, 10);
    const [l] = await sql<{ unit: number; total: number }>(
      admin,
      `SELECT unit_price_fg - unit_discount_fg AS unit, (qty - cancelled_qty) * (unit_price_fg - unit_discount_fg) AS total
         FROM club.order_line WHERE club_id = $1 AND id = $2`,
      [club.id, lineId],
    );
    expect([l!.unit, l!.total]).toEqual([30_000, 300_000]);
    expect(await balanceOf(admin, club.id, 'stock_free', shelf)).toBe(before - 10);
    const vipAfter = await Promise.all(
      vipShelves.map((x) =>
        balanceOf(admin, club.id, 'stock_free', { location_id: x, product_id: vin.id }),
      ),
    );
    expect(vipAfter).toEqual(vipBefore);
  });
});
