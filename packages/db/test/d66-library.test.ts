// D66 · bibliothèque centrale de produits : adoption par établissement (sans prix ni stock hérités), personnalisation,
// produits locaux, photos (WebP ≤ 60 Ko, append-only, retour à l'illustration par défaut), isolation entre clubs,
// et cycle complet : adoption → prix propre → réception en stock → commande au prix figé → remise.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withClub } from '../src/pool.ts';
import {
  Device,
  acceptAndDeliver,
  apply,
  balanceOf,
  fx,
  newId,
  ok,
  openNight,
  pools,
  sql,
} from './helpers.ts';

const { app, admin, close } = pools();
const A = fx.clubs.baobab;
const B = fx.clubs.horizon;
const tag = newId().slice(-6);
let itemId = '';
let imageId = '';

/** WebP minimal valide (en-tête RIFF/WEBP) de la taille voulue. */
function webp(size = 200): string {
  const b = Buffer.alloc(size, 7);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(size - 8, 4);
  b.write('WEBPVP8 ', 8, 'ascii');
  b.writeUInt32LE(size - 20, 16);
  return b.toString('base64');
}

beforeAll(async () => {
  const [acc] = await sql<{ id: string }>(admin, 'SELECT id FROM platform.account LIMIT 1');
  const [img] = await sql<{ id: string }>(
    admin,
    `INSERT INTO platform.catalog_image (mime, bytes, sha256, author_account_id)
     VALUES ('image/webp', $1, repeat('a', 64), $2) RETURNING id`,
    [Buffer.from(webp(), 'base64'), acc?.id],
  );
  imageId = img?.id ?? '';
  const [it] = await sql<{ id: string }>(
    admin,
    `INSERT INTO platform.catalog_item (name, category, stock_unit, volume_ml, format_label, units_out, image_id)
     VALUES ($1, 'Bières', 'bottle', 650, 'Bouteille', 1, $2) RETURNING id`,
    [`Bière bibliothèque ${tag}`, imageId],
  );
  itemId = it?.id ?? '';
});
afterAll(close);

const adopt = (d: Device, productId = newId(), formatId = newId()) =>
  d.op('catalog.adopt', { items: [{ catalogItemId: itemId, productId, formatId }] });

describe('D66 · bibliothèque centrale', () => {
  const ids = {
    A: { productId: newId(), formatId: newId() },
    B: { productId: newId(), formatId: newId() },
  };

  it('chaque établissement adopte la fiche, sans prix ni stock hérités ; une seule adoption', async () => {
    const a = new Device(A.id, A.owner);
    const b = new Device(B.id, B.owner);
    await ok(app, adopt(a, ids.A.productId, ids.A.formatId));
    await ok(app, adopt(b, ids.B.productId, ids.B.formatId));
    const [p] = await sql<{ catalog_item_id: string; name: string; volume_ml: number }>(
      admin,
      'SELECT catalog_item_id, name, volume_ml FROM club.product WHERE club_id = $1 AND id = $2',
      [A.id, ids.A.productId],
    );
    expect(p).toMatchObject({ catalog_item_id: itemId, volume_ml: 650 });
    const prices = await sql(
      admin,
      'SELECT 1 FROM club.price WHERE club_id = $1 AND sale_format_id = $2',
      [A.id, ids.A.formatId],
    );
    expect(prices).toHaveLength(0);
    const again = await apply(app, adopt(a));
    expect(again.errorCode).toBe('VALIDATION');
    // Produit local du même nom : refusé (un nom par établissement).
    const local = await apply(
      app,
      a.op('product.save', {
        productId: newId(),
        name: `Bière bibliothèque ${tag}`,
        category: 'Bières',
        stockUnit: 'bottle',
        active: true,
      }),
    );
    expect(local.errorCode).toBe('VALIDATION');
  });

  it('adoption groupée (D67) : plusieurs fiches en une opération, formats nommés selon la convention', async () => {
    const made = [];
    for (const [n, units] of [
      [`Eau bibliothèque ${tag}`, 1],
      [`Pack bibliothèque ${tag}`, 6],
    ] as const) {
      const [r] = await sql<{ id: string }>(
        admin,
        `INSERT INTO platform.catalog_item (name, category, stock_unit, volume_ml, format_label, units_out)
         VALUES ($1, 'Softs', 'bottle', 500, 'Pack de 6', $2) RETURNING id`,
        [n, units],
      );
      made.push(r?.id ?? '');
    }
    const a = new Device(A.id, A.owner);
    await ok(
      app,
      a.op('catalog.adopt', {
        items: made.map((catalogItemId) => ({
          catalogItemId,
          productId: newId(),
          formatId: newId(),
        })),
      }),
    );
    const labels = await sql<{ label: string }>(
      admin,
      `SELECT f.label FROM club.sale_format f JOIN club.product p ON p.club_id = f.club_id AND p.id = f.product_id
        WHERE p.club_id = $1 AND p.catalog_item_id = ANY($2::uuid[]) ORDER BY f.units_out`,
      [A.id, made],
    );
    expect(labels.map((l) => l.label)).toEqual([
      `Eau bibliothèque ${tag}`,
      `Pack bibliothèque ${tag} · Pack de 6`,
    ]);
  });

  it('personnalisation locale sans toucher la fiche centrale ; un serveur ne peut pas adopter', async () => {
    const a = new Device(A.id, A.owner);
    await ok(
      app,
      a.op('product.save', {
        productId: ids.A.productId,
        name: `Bière maison ${tag}`,
        category: 'Bières locales',
        stockUnit: 'bottle',
        volumeMl: 650,
        active: true,
      }),
    );
    const [c] = await sql<{ name: string }>(
      admin,
      'SELECT name FROM platform.catalog_item WHERE id = $1',
      [itemId],
    );
    expect(c?.name).toBe(`Bière bibliothèque ${tag}`);
    const w = new Device(A.id, A.waiters[0]!);
    const r = await apply(
      app,
      w.op('catalog.adopt', {
        items: [{ catalogItemId: itemId, productId: newId(), formatId: newId() }],
      }),
    );
    expect(r.errorCode).toBe('RIGHT_DENIED');
    // Fiche centrale : unité et contenance figées.
    await expect(
      admin.query('UPDATE platform.catalog_item SET volume_ml = 330 WHERE id = $1', [itemId]),
    ).rejects.toThrow();
  });

  it('cycle complet : prix propres à chaque club, stock reçu, prix figé sur la commande, remise', async () => {
    for (const [club, own, price] of [
      [A, ids.A, 12_000],
      [B, ids.B, 18_000],
    ] as const) {
      const n = await openNight(app, admin, club, 'Bibliothèque');
      await ok(
        app,
        new Device(club.id, club.owner).op('price.set', {
          priceId: newId(),
          saleFormatId: own.formatId,
          priceFg: price,
        }),
      );
      const counter = club.counters[0]!;
      await ok(
        app,
        n.gp.op('stock.receive', {
          receiptId: newId(),
          locationId: counter.shelfId,
          lines: [{ productId: own.productId, qty: 6, unitCostFg: 7_000 }],
        }),
      );
      const shelf = () =>
        balanceOf(admin, club.id, 'stock_free', {
          location_id: counter.shelfId,
          product_id: own.productId,
        });
      expect(await shelf()).toBe(6);
      const lineId = newId();
      const waiter = new Device(club.id, club.waiters[0]!);
      const r = await ok(
        app,
        waiter.op('order.create', {
          orderId: newId(),
          nightId: n.nightId,
          counterId: counter.id,
          tab: { tabId: newId(), isNew: true, tableId: club.tables[0]!.id },
          lines: [{ lineId, saleFormatId: own.formatId, qty: 2 }],
        }),
      );
      expect((r.result['lines'] as { unitPriceFg: number }[])[0]?.unitPriceFg).toBe(price);
      await acceptAndDeliver(app, n, counter.id, lineId, 2);
      expect(await shelf()).toBe(4);
    }
  });

  it('photo propre au club : WebP ≤ 60 Ko, historique conservé, retour à l’illustration par défaut', async () => {
    const a = new Device(A.id, A.owner);
    const photo = (data: string) =>
      a.op('product.photo', {
        productId: ids.A.productId,
        photo: { photoId: newId(), mime: 'image/webp', data },
      });
    await ok(app, photo(webp(4_000)));
    const second = photo(webp(5_000));
    await ok(app, second);
    const png = Buffer.alloc(300, 1);
    png.write('\x89PNG', 0, 'latin1');
    expect((await apply(app, photo(png.toString('base64')))).errorCode).toBe('VALIDATION');
    expect((await apply(app, photo(webp(61_441)))).errorCode).toBe('VALIDATION');
    const [cur] = await sql<{ photo_id: string; n: number }>(
      admin,
      `SELECT p.photo_id, (SELECT count(*)::int FROM club.product_photo f WHERE f.club_id = p.club_id AND f.product_id = p.id) AS n
         FROM club.product p WHERE p.club_id = $1 AND p.id = $2`,
      [A.id, ids.A.productId],
    );
    expect(cur?.photo_id).toBe((second.payload as { photo: { photoId: string } }).photo.photoId);
    expect(cur?.n).toBe(2);
    await ok(app, a.op('product.photo', { productId: ids.A.productId }));
    const [after] = await sql<{ photo_id: string | null }>(
      admin,
      'SELECT photo_id FROM club.product WHERE club_id = $1 AND id = $2',
      [A.id, ids.A.productId],
    );
    expect(after?.photo_id).toBeNull();
    // Isolation : le club B ne voit aucune photo du club A.
    const seen = await withClub(
      app,
      B.id,
      async (c) =>
        (await c.query('SELECT 1 FROM club.product_photo WHERE product_id = $1', [ids.A.productId]))
          .rowCount,
    );
    expect(seen).toBe(0);
    // Append-only.
    await expect(
      admin.query("UPDATE club.product_photo SET mime = 'image/webp' WHERE club_id = $1", [A.id]),
    ).rejects.toThrow();
  });
});

// D68 · enrichissement : droits par rôle, codes-barres, liaison, mise à jour qui conserve les personnalisations,
// photo proposée par un gérant (acceptée ou refusée), refus des métadonnées, proposition au catalogue central.
describe('D68 · enrichissement du catalogue', () => {
  const P = fx.clubs.prestige;
  let item2 = '';
  beforeAll(async () => {
    const [it] = await sql<{ id: string }>(
      admin,
      `INSERT INTO platform.catalog_item (name, brand, category, stock_unit, volume_ml, format_label, units_out, packaging)
       VALUES ($1, 'Marque test', 'Sodas', 'bottle', 330, 'Bouteille', 1, 'Casier de 24') RETURNING id`,
      [`Soda bibliothèque ${tag}`],
    );
    item2 = it?.id ?? '';
    await sql(admin, 'INSERT INTO platform.catalog_barcode (code, item_id) VALUES ($1, $2)', [
      `6${Date.now().toString().slice(-12)}`,
      item2,
    ]);
  });

  it('le gérant principal adopte ; le gérant ne gère pas le catalogue sans délégation', async () => {
    const m = new Device(P.id, P.managers[0]!);
    const denied = await apply(
      app,
      m.op('catalog.adopt', {
        items: [{ catalogItemId: item2, productId: newId(), formatId: newId() }],
      }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    const gp = new Device(P.id, P.headManager);
    const productId = newId();
    await ok(
      app,
      gp.op('catalog.adopt', { items: [{ catalogItemId: item2, productId, formatId: newId() }] }),
    );
    const [p] = await sql<{ barcode: string | null; catalog_version: number }>(
      admin,
      'SELECT barcode, catalog_version FROM club.product WHERE club_id = $1 AND id = $2',
      [P.id, productId],
    );
    expect(p?.barcode).toMatch(/^6\d{12}$/);
    expect(p?.catalog_version).toBe(1);
  });

  it('code-barres unique par club ; liaison d’un produit local ; mise à jour conservant les personnalisations', async () => {
    const a = new Device(A.id, A.owner);
    const local = newId();
    const save = (productId: string, name: string, barcode?: string) =>
      a.op('product.save', {
        productId,
        name,
        category: 'Sodas',
        stockUnit: 'bottle',
        volumeMl: 330,
        active: true,
        ...(barcode ? { barcode } : {}),
      });
    const code = `4${Date.now().toString().slice(-11)}`;
    await ok(app, save(local, `Soda du coin ${tag}`, code));
    expect((await apply(app, save(newId(), `Autre soda ${tag}`, code))).errorCode).toBe(
      'VALIDATION',
    );
    await ok(app, a.op('catalog.link', { productId: local, catalogItemId: item2 }));
    // Nom personnalisé (différent de la fiche) : il est conservé lors des mises à jour centrales.
    await ok(app, save(local, `Soda du coin ${tag}`));
    await sql(
      admin,
      "UPDATE platform.catalog_item SET category = 'Boissons gazeuses', version = version + 1 WHERE id = $1",
      [item2],
    );
    await ok(app, a.op('catalog.refresh', { productId: local }));
    const [p] = await sql<{
      name: string;
      category: string;
      overrides: string[];
      catalog_version: number;
    }>(
      admin,
      'SELECT name, category, overrides, catalog_version FROM club.product WHERE club_id = $1 AND id = $2',
      [A.id, local],
    );
    expect(p).toMatchObject({ name: `Soda du coin ${tag}`, catalog_version: 2 });
    expect(p?.overrides).toContain('name');
    expect(p?.category).toBe('Boissons gazeuses');
    // Photo propre au club : conservée par une nouvelle mise à jour centrale (illustration changée).
    const photoId = newId();
    await ok(
      app,
      a.op('product.photo', {
        productId: local,
        photo: { photoId, mime: 'image/webp', data: webp(700) },
      }),
    );
    await sql(
      admin,
      'UPDATE platform.catalog_item SET image_id = $2, version = version + 1 WHERE id = $1',
      [item2, imageId],
    );
    await ok(app, a.op('catalog.refresh', { productId: local }));
    const [after] = await sql<{ photo_id: string | null; catalog_version: number }>(
      admin,
      'SELECT photo_id, catalog_version FROM club.product WHERE club_id = $1 AND id = $2',
      [A.id, local],
    );
    expect(after).toEqual({ photo_id: photoId, catalog_version: 3 });
  });

  it('D73 : sous-catégorie adoptée, suivie par la mise à jour centrale, conservée si personnalisée', async () => {
    const a = new Device(A.id, A.owner);
    const [it] = await sql<{ id: string }>(
      admin,
      `INSERT INTO platform.catalog_item (name, category, subcategory, stock_unit, volume_ml, format_label, units_out)
       VALUES ($1, 'Vins', 'Vermouth', 'bottle', 1000, 'Bouteille', 1) RETURNING id`,
      [`Vermouth test ${tag}`],
    );
    const itemId = it?.id ?? '';
    const productId = newId();
    await ok(
      app,
      a.op('catalog.adopt', { items: [{ catalogItemId: itemId, productId, formatId: newId() }] }),
    );
    const read = async () =>
      (
        await sql<{ subcategory: string | null; overrides: string[] }>(
          admin,
          'SELECT subcategory, overrides FROM club.product WHERE club_id = $1 AND id = $2',
          [A.id, productId],
        )
      )[0];
    expect((await read())?.subcategory).toBe('Vermouth');
    // Mise à jour centrale : la sous-catégorie suit.
    await sql(
      admin,
      "UPDATE platform.catalog_item SET subcategory = 'Mousseux', version = version + 1 WHERE id = $1",
      [itemId],
    );
    await ok(app, a.op('catalog.refresh', { productId }));
    expect((await read())?.subcategory).toBe('Mousseux');
    // Personnalisée par le club : conservée ensuite ; absente du produit.save, elle reste inchangée.
    await ok(
      app,
      a.op('product.save', {
        productId,
        name: `Vermouth test ${tag}`,
        category: 'Vins',
        subcategory: 'Apéritif maison',
        stockUnit: 'bottle',
        volumeMl: 1000,
        active: true,
      }),
    );
    await ok(
      app,
      a.op('product.save', {
        productId,
        name: `Vermouth test ${tag}`,
        category: 'Vins',
        stockUnit: 'bottle',
        volumeMl: 1000,
        active: true,
      }),
    );
    await sql(
      admin,
      "UPDATE platform.catalog_item SET subcategory = 'Vermouth', version = version + 1 WHERE id = $1",
      [itemId],
    );
    await ok(app, a.op('catalog.refresh', { productId }));
    const last = await read();
    expect(last?.subcategory).toBe('Apéritif maison');
    expect(last?.overrides).toContain('category');
  });

  it('photo proposée par un gérant : en attente, acceptée ou refusée par le gérant principal', async () => {
    const productId = newId();
    const gp = new Device(P.id, P.headManager);
    await ok(
      app,
      gp.op('product.save', {
        productId,
        name: `Jus photo ${tag}`,
        category: 'Jus',
        stockUnit: 'bottle',
        volumeMl: 500,
        active: true,
      }),
    );
    const m = new Device(P.id, P.managers[0]!);
    const propose = () => {
      const photoId = newId();
      return {
        photoId,
        op: m.op('product.photo', {
          productId,
          photo: { photoId, mime: 'image/webp', data: webp(900) },
        }),
      };
    };
    const first = propose();
    await ok(app, first.op);
    const cur = async () =>
      (
        await sql<{ photo_id: string | null }>(
          admin,
          'SELECT photo_id FROM club.product WHERE club_id = $1 AND id = $2',
          [P.id, productId],
        )
      )[0]?.photo_id;
    expect(await cur()).toBeNull();
    expect(
      (await apply(app, m.op('product.photo', { productId, photo: { photoId: first.photoId } })))
        .errorCode,
    ).toBe('RIGHT_DENIED');
    await ok(app, gp.op('product.photo', { productId, photo: { photoId: first.photoId } }));
    expect(await cur()).toBe(first.photoId);
    const second = propose();
    await ok(app, second.op);
    await ok(
      app,
      gp.op('product.photo_refuse', { photoId: second.photoId, reason: 'Photo floue' }),
    );
    expect(await cur()).toBe(first.photoId);
    expect(
      (await apply(app, gp.op('product.photo', { productId, photo: { photoId: second.photoId } })))
        .errorCode,
    ).toBe('ALREADY_DONE');
  });

  it('refuse une photo porteuse de métadonnées (EXIF)', async () => {
    const a = new Device(A.id, A.owner);
    const body = Buffer.alloc(40, 0);
    body.write('VP8 ', 0, 'ascii');
    body.writeUInt32LE(12, 4);
    body.write('EXIF', 20, 'ascii');
    body.writeUInt32LE(12, 24);
    const b = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), body]);
    b.writeUInt32LE(b.length - 8, 4);
    const r = await apply(
      app,
      a.op('product.photo', {
        productId: ids0(),
        photo: { photoId: newId(), mime: 'image/webp', data: b.toString('base64') },
      }),
    );
    expect(r.errorCode).toBe('VALIDATION');
  });

  it('proposition au catalogue central : identité seule, aucune donnée commerciale ; refusée au serveur', async () => {
    const a = new Device(A.id, A.owner);
    const proposalId = newId();
    await ok(
      app,
      a.op('catalog.propose', {
        proposalId,
        name: `Nouveau jus ${tag}`,
        brand: 'Artisan',
        category: 'Jus',
        stockUnit: 'bottle',
        volumeMl: 330,
        image: webp(800),
      }),
    );
    const cols = await sql<{ column_name: string }>(
      admin,
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'platform' AND table_name = 'catalog_proposal'",
    );
    const names = cols.map((c) => c.column_name);
    for (const banned of ['price', 'cost', 'stock', 'amount_fg', 'cost_fg'])
      expect(names).not.toContain(banned);
    const [row] = await sql<{ club_id: string }>(
      admin,
      'SELECT club_id FROM platform.catalog_proposal WHERE id = $1',
      [proposalId],
    );
    expect(row?.club_id).toBe(A.id);
    const w = new Device(A.id, A.waiters[1]!);
    const r = await apply(
      app,
      w.op('catalog.propose', {
        proposalId: newId(),
        name: 'X',
        category: 'Jus',
        stockUnit: 'bottle',
      }),
    );
    expect(r.errorCode).toBe('RIGHT_DENIED');
  });
});

/** Un produit existant du club A (pour les contrôles de validation). */
let firstA = '';
function ids0(): string {
  return firstA;
}
beforeAll(async () => {
  const [p] = await sql<{ id: string }>(
    admin,
    'SELECT id FROM club.product WHERE club_id = $1 LIMIT 1',
    [A.id],
  );
  firstA = p?.id ?? '';
});
