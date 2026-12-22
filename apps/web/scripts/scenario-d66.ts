// D66 · bibliothèque centrale de produits, jouée dans l'application réelle, de la configuration aux conséquences :
//  1. Le Super Admin crée une fiche avec son illustration (compressée sur l'appareil, WebP ≤ 60 Ko).
//  2. La patronne (Prestige) l'adopte depuis « Bibliothèque NOCTIS » : produit lié, sans prix ni stock hérités.
//  3. Elle fixe son prix et ajoute sa propre photo ; la réception en stock est faite au comptoir.
//  4. Le serveur voit la photo à la prise de commande, y compris hors ligne (cache de l'appareil) ;
//     la commande fige le prix du club, la remise sort le stock.
// La photo utilisée est une image de démonstration générée (aucune image de marque).
// Prérequis : pnpm demo:setup, API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-d66.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { totpAt } from '../../api/src/crypto.ts';
import { PIN, ROOT, startKit, T, type Kit } from './demo-kit.ts';

type Page = Awaited<ReturnType<Kit['device']>>;
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/bibliotheque'));
const k = await startKit(OUT, 'Prestige');
const { check, shot, nav, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const bar1 = need(fx.counters[0], 'Bar 1');
const table = need(
  fx.tables.find((t) => !t.vip),
  'table',
);
const app = createPool(appUrl('dev'), 2);
const must = async (op: OperationEnvelope) => {
  const r = await applyOperation(app, op);
  if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
  return r;
};
const gpDev = new Device(fx.id, fx.headManager);
const holder = new Device(fx.id, bar1.holder);
const owner = new Device(fx.id, fx.owner);
const tag = newId().slice(-4).toUpperCase();
/** L'image est réellement décodée (et non bloquée ou cassée). */
async function decoded(p: Page, scope: string): Promise<boolean> {
  return p.evaluate(async (sel) => {
    const img = document.querySelector<HTMLImageElement>(`${sel} [data-photo="image"] img`);
    if (!img) return false;
    await img.decode().catch(() => undefined);
    return img.naturalWidth > 0;
  }, scope);
}
const NAME = `Jus de bissap ${tag}`;

/** Photo de démonstration (dégradé), produite par le navigateur, puis choisie dans le sélecteur de fichiers. */
async function demoPhoto(p: Page, hue: number): Promise<Buffer> {
  const b64 = await p.evaluate(async (h) => {
    const c = new OffscreenCanvas(900, 1200);
    const g = c.getContext('2d');
    if (!g) return '';
    const grad = g.createLinearGradient(0, 0, 900, 1200);
    grad.addColorStop(0, `hsl(${String(h)} 70% 35%)`);
    grad.addColorStop(1, `hsl(${String(h + 40)} 80% 15%)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 900, 1200);
    g.fillStyle = `hsl(${String(h)} 60% 70% / 0.5)`;
    g.beginPath();
    g.arc(450, 600, 260, 0, Math.PI * 2);
    g.fill();
    const blob = await c.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (const x of bytes) bin += String.fromCharCode(x);
    return btoa(bin);
  }, hue);
  return Buffer.from(b64, 'base64');
}

const running = await k.db.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [fx.id],
);
for (const n of running.rows) await must(gpDev.op('night.end_service', { nightId: n.id }));
const nightId = newId();
await must(gpDev.op('night.open', { nightId, label: 'Bibliothèque', openingMode: 'manager' }));
await must(
  holder.op('shift.open', {
    shiftId: newId(),
    nightId,
    counterId: bar1.id,
    holderMemberId: bar1.holder,
    kind: 'regular',
  }),
);

const sa = k.acc('superAdmin') as ReturnType<typeof k.acc> & { totpSecret?: string };
const admin = await k.device('superadmin', 'desk');
const boss = await k.device('patronne', 'desk');
const w = await k.device('serveur1', 'phone');
try {
  // 1. Super Admin : fiche et illustration.
  await k.open(admin, '/connexion');
  await admin.getByLabel(/^(Numéro de t|T)éléphone$/).fill(sa.phone);
  await admin.getByLabel('Mot de passe', { exact: true }).fill(sa.password);
  await admin.getByRole('button', { name: 'Se connecter' }).click();
  await admin.waitForFunction(() => /#\/(2fa|remplacer-session)/.test(location.hash), undefined, {
    timeout: T,
  });
  if (admin.url().includes('remplacer-session'))
    await admin.getByRole('button', { name: 'Remplacer la session' }).click();
  await k.at(admin, '/2fa');
  await admin
    .getByLabel('Code de vérification')
    .fill(totpAt(Buffer.from(sa.totpSecret ?? '', 'hex'), Math.floor(Date.now() / 30_000)));
  await admin.waitForFunction(
    () => /#\/(plateforme|remplacer-session)/.test(location.hash),
    undefined,
    { timeout: T },
  );
  if (admin.url().includes('remplacer-session'))
    await admin.getByRole('button', { name: 'Remplacer la session' }).click();
  await k.at(admin, '/plateforme');
  // Planche 12 : le catalogue central a sa propre entrée du menu plateforme.
  await admin.evaluate(() => {
    location.hash = '/plateforme/catalogue';
  });
  await k.at(admin, '/plateforme/catalogue');
  const lib = admin.locator('[data-platform-library]');
  await lib.waitFor({ timeout: T });
  await admin.getByRole('button', { name: 'Nouvelle fiche' }).click();
  const box = dialog(admin);
  await box.getByLabel('Nom', { exact: true }).fill(NAME);
  await box.getByLabel('Catégorie').fill('Jus');
  await box.getByLabel('Contenance (ml)').fill('500');
  await box.getByLabel('Illustration de la fiche').setInputFiles({
    name: 'bissap.png',
    mimeType: 'image/png',
    buffer: await demoPhoto(admin, 340),
  });
  await box.locator('[data-photo="image"]').waitFor({ timeout: T });
  await shot(
    admin,
    'L1-01-fiche-super-admin',
    'Super Admin : fiche et illustration compressée',
    false,
  );
  await box.getByRole('button', { name: 'Enregistrer' }).click();
  const item = await until(
    () =>
      one<{ id: string; image_id: string | null; size: number }>(
        `SELECT ci.id, ci.image_id, octet_length(im.bytes)::int AS size
           FROM platform.catalog_item ci LEFT JOIN platform.catalog_image im ON im.id = ci.image_id
          WHERE ci.name = $1`,
        [NAME],
      ),
    (r) => r !== undefined,
  );
  check(
    item?.image_id !== null && (item?.size ?? 99_999) <= 61_440,
    `1. Fiche créée, illustration WebP de ${String(Math.ceil((item?.size ?? 0) / 1024))} Ko (≤ 60 Ko)`,
  );
  await lib.getByText(NAME).waitFor({ timeout: T });
  await shot(admin, 'L1-02-bibliotheque', 'Bibliothèque centrale de produits');

  // 2. Adoption par la patronne.
  await k.signIn(boss, k.acc('multi'));
  await nav(boss, '/reglages');
  await boss.getByRole('tab', { name: 'Catalogue' }).click();
  await boss.getByRole('button', { name: 'Bibliothèque NOCTIS' }).click();
  const lb = dialog(boss);
  await lb.locator('[data-library]').getByText(NAME).waitFor({ timeout: T });
  await lb.getByLabel('Rechercher').fill('bissap');
  await lb.getByRole('checkbox', { name: new RegExp(NAME) }).check();
  await shot(boss, 'L2-01-adoption', 'Patronne : adoption depuis la bibliothèque NOCTIS', false);
  await lb.getByRole('button', { name: 'Ajouter 1 produit' }).click();
  // D68 : étape des prix rapides (facultative) ; le prix est fixé plus bas.
  await dialog(boss).getByRole('button', { name: 'Plus tard' }).click({ timeout: T });
  const prod = await until(
    () =>
      one<{ id: string; format_id: string }>(
        `SELECT p.id, f.id AS format_id FROM club.product p
           JOIN club.sale_format f ON f.club_id = p.club_id AND f.product_id = p.id
          WHERE p.club_id = $1 AND p.catalog_item_id = $2`,
        [fx.id, need(item, 'fiche').id],
      ),
    (r) => r !== undefined,
  );
  check(prod !== undefined, '2. Produit lié à la fiche centrale, format proposé créé');
  const p = need(prod, 'produit');
  const prices = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM club.price WHERE club_id = $1 AND sale_format_id = $2',
    [fx.id, p.format_id],
  );
  check(prices?.n === 0, '2. Aucun prix hérité : à fixer par l’établissement');

  // 3. Prix propre, réception en stock, photo du club.
  await must(
    owner.op('price.set', { priceId: newId(), saleFormatId: p.format_id, priceFg: 10_000 }),
  );
  await must(
    holder.op('stock.receive', {
      receiptId: newId(),
      locationId: bar1.shelfId,
      lines: [{ productId: p.id, qty: 12, unitCostFg: 4_000 }],
    }),
  );
  await nav(boss, '/reglages');
  await boss.getByRole('tab', { name: 'Catalogue' }).click();
  await boss.getByPlaceholder('Nom du produit').fill('bissap');
  await boss
    .locator('[data-catalog="products"] .nx-orow')
    .filter({ hasText: NAME })
    .click({ timeout: T });
  await boss
    .getByLabel(`Importer depuis la galerie · ${NAME}`)
    .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: await demoPhoto(boss, 10) });
  const photo = await until(
    () =>
      one<{ photo_id: string | null; size: number }>(
        `SELECT p.photo_id, octet_length(f.bytes)::int AS size FROM club.product p
           JOIN club.product_photo f ON f.club_id = p.club_id AND f.id = p.photo_id
          WHERE p.club_id = $1 AND p.id = $2`,
        [fx.id, p.id],
      ),
    (r) => r !== undefined,
  );
  check(
    (photo?.size ?? 99_999) <= 61_440,
    `3. Photo de l’établissement enregistrée (${String(Math.ceil((photo?.size ?? 0) / 1024))} Ko)`,
  );
  await boss.locator('[data-product-photo] [data-photo="image"]').waitFor({ timeout: T });
  check(await decoded(boss, '[data-product-photo]'), '3. Photo du club affichée dans le catalogue');
  await shot(boss, 'L3-01-produit-photo', 'Catalogue : photo du club, fiche de la bibliothèque');

  // 4. Prise de commande avec photo, puis hors ligne (cache), prix figé et sortie de stock.
  await k.signIn(w, k.acc('prestigeServeur'));
  await nav(w, `/commande?table=${table.id}`);
  await w.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click({ timeout: T });
  const row = w.locator('.nx-product').filter({ hasText: NAME });
  await row.locator('[data-photo="image"]').waitFor({ timeout: T * 2 });
  check(
    await decoded(w, '.nx-product'),
    '4. Photo affichée à la prise de commande (image décodée)',
  );
  await row.getByRole('button', { name: `Ajouter un · ${NAME}` }).click();
  await row.getByRole('button', { name: `Ajouter un · ${NAME}` }).click();
  await shot(w, 'L4-01-commande-photo', 'Prise de commande : photo du produit');
  await k.network(w, false);
  await w.reload();
  // Application rouverte sans réseau : déverrouillage par le PIN, puis retour à la prise de commande.
  await k.at(w, '/deverrouiller');
  for (const d of PIN) await w.getByRole('button', { name: d, exact: true }).click({ timeout: T });
  await w.waitForFunction(() => !location.hash.includes('deverrouiller'), undefined, {
    timeout: T,
  });
  await nav(w, `/commande?table=${table.id}`);
  await w.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click({ timeout: T });
  await w
    .locator('.nx-product')
    .filter({ hasText: NAME })
    .locator('[data-photo="image"]')
    .waitFor({ timeout: T });
  check(
    await decoded(w, '.nx-product'),
    '4. Hors ligne, après rechargement : photo servie par le cache de l’appareil',
  );
  await shot(w, 'L4-02-commande-hors-ligne', 'Hors ligne : photo gardée sur le téléphone');
  await k.network(w, true);
  await nav(w, `/commande?table=${table.id}`);
  await w.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click({ timeout: T });
  const row2 = w.locator('.nx-product').filter({ hasText: NAME });
  await row2.getByRole('button', { name: `Ajouter un · ${NAME}` }).click({ timeout: T });
  await row2.getByRole('button', { name: `Ajouter un · ${NAME}` }).click();
  await w.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  const line = await until(
    () =>
      one<{ id: string; unit_price_fg: number }>(
        `SELECT id, unit_price_fg::int AS unit_price_fg FROM club.order_line
          WHERE club_id = $1 AND night_id = $2 AND sale_format_id = $3`,
        [fx.id, nightId, p.format_id],
      ),
    (r) => r !== undefined,
  );
  check(
    line?.unit_price_fg === 10_000,
    '4. Commande au prix du club, figé sur la ligne (10 000 FG)',
  );
  await must(
    holder.op('line.serve', {
      items: [{ lineId: need(line, 'ligne').id, acceptQty: 2, deliverQty: 2, deliveryId: newId() }],
    }),
  );
  const free = await one<{ s: number }>(
    `SELECT coalesce(sum(b.balance), 0)::int AS s FROM club.account_balance b
       JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
      WHERE b.club_id = $1 AND a.kind = 'stock_free' AND a.location_id = $2 AND a.product_id = $3`,
    [fx.id, bar1.shelfId, p.id],
  );
  check(free?.s === 10, '4. Remise : 2 bouteilles sorties du stock du comptoir (12 → 10)');
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-d66.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-d66.json', { ok: true });
console.info(`\nD66 · bibliothèque : scénario réussi, ${String(k.shots.length)} captures.`);
