// Lot 1, étape 1.7 — configuration minimale par le journal d'opérations : comptoir et son étagère, magasin et
// frigo (S10), produits et formats (S21), prix (S34). Rien n'est supprimé ; ce qui détermine les sorties de
// stock est figé après la création (D52) ; un changement de prix n'affecte jamais une ligne existante (CFG-05).
import { afterAll, describe, expect, it } from 'vitest';
import { Device, apply, fx, newId, ok, openNight, pools, sql } from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.horizon;
const owner = new Device(club.id, club.owner);
const gp = new Device(club.id, club.headManager);
const waiter = new Device(club.id, club.waiters[0]!);

afterAll(close);

describe('étape 1.7 — comptoirs, magasin et frigo (S10)', () => {
  const counterId = newId();
  const shelfId = newId();

  it('le patron crée un comptoir : son étagère est créée avec lui', async () => {
    await ok(
      app,
      owner.op('counter.save', { counterId, name: 'Bar terrasse', active: true, shelfId }),
    );
    const [shelf] = await sql<{ kind: string; counter_id: string }>(
      admin,
      'SELECT kind, counter_id FROM club.stock_location WHERE club_id = $1 AND id = $2',
      [club.id, shelfId],
    );
    expect(shelf).toEqual({ kind: 'counter_shelf', counter_id: counterId });
    // Renommer ne recrée pas d'étagère.
    await ok(
      app,
      owner.op('counter.save', { counterId, name: 'Bar de la terrasse', active: true }),
    );
    const shelves = await sql(
      admin,
      'SELECT 1 FROM club.stock_location WHERE club_id = $1 AND counter_id = $2 AND kind = $3',
      [club.id, counterId, 'counter_shelf'],
    );
    expect(shelves).toHaveLength(1);
  });

  it('serveur refusé ; gérant principal « Sur accord » sans accord refusé', async () => {
    const r1 = await apply(
      app,
      waiter.op('counter.save', {
        counterId: newId(),
        name: 'Bar X',
        active: true,
        shelfId: newId(),
      }),
    );
    expect(r1.errorCode).toBe('RIGHT_DENIED');
    const r2 = await apply(
      app,
      gp.op('counter.save', { counterId: newId(), name: 'Bar Y', active: true, shelfId: newId() }),
    );
    expect(['RIGHT_DENIED', 'APPROVAL_MISSING']).toContain(r2.errorCode);
  });

  it('nom en double, frigo sans comptoir, type figé : refusés', async () => {
    const dup = await apply(
      app,
      owner.op('counter.save', {
        counterId: newId(),
        name: 'bar de la terrasse',
        active: true,
        shelfId: newId(),
      }),
    );
    expect(dup.errorCode).toBe('VALIDATION');
    const orphan = await apply(
      app,
      owner.op('location.save', {
        locationId: newId(),
        kind: 'fridge',
        name: 'Frigo perdu',
        active: true,
      }),
    );
    expect(orphan.errorCode).toBe('VALIDATION');
    const fridge = newId();
    await ok(
      app,
      owner.op('location.save', {
        locationId: fridge,
        kind: 'fridge',
        counterId,
        name: 'Frigo terrasse',
        active: true,
      }),
    );
    const moved = await apply(
      app,
      owner.op('location.save', {
        locationId: fridge,
        kind: 'storeroom',
        name: 'Frigo terrasse',
        active: true,
      }),
    );
    expect(moved.errorCode).toBe('VALIDATION');
    await ok(
      app,
      owner.op('location.save', {
        locationId: newId(),
        kind: 'storeroom',
        name: 'Réserve terrasse',
        active: true,
      }),
    );
  });

  it('un emplacement qui contient du stock reste actif', async () => {
    const storeroom = club.storerooms[0]!;
    const [loc] = await sql<{ name: string }>(
      admin,
      'SELECT name FROM club.stock_location WHERE club_id = $1 AND id = $2',
      [club.id, storeroom],
    );
    const r = await apply(
      app,
      owner.op('location.save', {
        locationId: storeroom,
        kind: 'storeroom',
        name: loc!.name,
        active: false,
      }),
    );
    expect(r.errorCode).toBe('LINE_STATE');
  });
});

describe('étape 1.7 — catalogue (S21, S34)', () => {
  const productId = newId();
  const formatId = newId();

  it('produit et format créés ; unités sorties et volume figés (D52)', async () => {
    await ok(
      app,
      owner.op('product.save', {
        productId,
        name: 'Gin Terrasse',
        category: 'Spiritueux',
        stockUnit: 'bottle',
        volumeMl: 700,
        active: true,
      }),
    );
    await ok(
      app,
      owner.op('format.save', {
        formatId,
        productId,
        label: 'Gin Terrasse 70 cl',
        unitsOut: 1,
        active: true,
      }),
    );
    const vol = await apply(
      app,
      owner.op('product.save', {
        productId,
        name: 'Gin Terrasse',
        category: 'Spiritueux',
        stockUnit: 'bottle',
        volumeMl: 750,
        active: true,
      }),
    );
    expect(vol.errorCode).toBe('VALIDATION');
    const units = await apply(
      app,
      owner.op('format.save', {
        formatId,
        productId,
        label: 'Gin Terrasse 70 cl',
        unitsOut: 2,
        active: true,
      }),
    );
    expect(units.errorCode).toBe('VALIDATION');
    const denied = await apply(
      app,
      waiter.op('product.save', {
        productId: newId(),
        name: 'Interdit',
        category: 'Bières',
        stockUnit: 'bottle',
        active: true,
      }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
  });

  it('CFG-05 : un nouveau prix ne change pas une ligne déjà commandée', async () => {
    await ok(
      app,
      owner.op('price.set', { priceId: newId(), saleFormatId: formatId, priceFg: 350_000 }),
    );
    const n = await openNight(app, admin, club, 'Configuration 1.7');
    const lineId = newId();
    await ok(
      app,
      waiter.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: club.counters[0]!.id,
        tab: { tabId: newId(), isNew: true, tableId: club.tables[0]!.id },
        lines: [{ lineId, saleFormatId: formatId, qty: 1 }],
      }),
    );
    await ok(
      app,
      owner.op('price.set', { priceId: newId(), saleFormatId: formatId, priceFg: 400_000 }),
    );
    const [l] = await sql<{ unit_price_fg: string }>(
      admin,
      'SELECT unit_price_fg::text FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, lineId],
    );
    expect(Number(l!.unit_price_fg)).toBe(350_000);
    await ok(app, n.gp.op('night.end_service', { nightId: n.nightId }));
  });
});
