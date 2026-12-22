// D68 · enrichissement du catalogue, joué dans l'application réelle (Prestige, formule Pro en démonstration) :
//  1. La patronne cherche dans la bibliothèque, sélectionne plusieurs fiches d'un coup, les ajoute et fixe leurs
//     prix dans la foulée ; aucun prix ni stock hérité.
//  2. Doublon : un produit local de même nom est lié à la fiche au lieu d'être recréé.
//  3. Mise à jour centrale : la catégorie suit, le nom personnalisé est conservé.
//  4. Le gérant propose une photo (galerie) : elle reste en attente ; le gérant principal l'accepte.
//  5. Suggestion de photo depuis la bibliothèque, recompressée sur l'appareil.
//  6. Proposition volontaire au catalogue central (identité seule), modérée par le Super Admin.
//  7. Formule Pro : scan du code-barres (caméra simulée), fiche trouvée, ajout après confirmation.
//  8. Super Admin : import Excel avec prévisualisation, doublons et erreurs ; fiches sans photo.
// Images de démonstration générées (aucune image de marque). Prérequis : pnpm demo:setup, API et aperçu web.
// Usage : node apps/web/scripts/scenario-d68.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { createHash } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { totpAt } from '../../api/src/crypto.ts';
import { ROOT, startKit, T, type Kit } from './demo-kit.ts';

type Page = Awaited<ReturnType<Kit['device']>>;
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/catalogue-enrichi'));
const k = await startKit(OUT, 'Prestige');
const { check, shot, nav, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const app = createPool(appUrl('dev'), 2);
const must = async (op: OperationEnvelope) => {
  const r = await applyOperation(app, op);
  if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
  return r;
};
const owner = new Device(fx.id, fx.owner);
const tag = newId().slice(-4).toUpperCase();
const CAT = `Sodas ${tag}`;
const SODAS = ['Cola', 'Orange', 'Citron'].map((x) => `Soda ${x} ${tag}`);
const LIMO = `Limonade ${tag}`;
const JUS = `Jus de gingembre ${tag}`;
const LOCAL = `Jus de tamarin ${tag}`;

/** Image de démonstration (dégradé) produite par le navigateur, au format demandé. */
async function demoImage(p: Page, hue: number, type: 'image/png' | 'image/webp'): Promise<Buffer> {
  const b64 = await p.evaluate(
    async ([h, t]) => {
      const c = new OffscreenCanvas(
        t === 'image/webp' ? 320 : 900,
        t === 'image/webp' ? 320 : 1200,
      );
      const g = c.getContext('2d');
      if (!g) return '';
      const grad = g.createLinearGradient(0, 0, c.width, c.height);
      grad.addColorStop(0, `hsl(${String(h)} 70% 40%)`);
      grad.addColorStop(1, `hsl(${String(h + 40)} 80% 15%)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = `hsl(${String(h)} 60% 75% / 0.5)`;
      g.beginPath();
      g.arc(c.width / 2, c.height / 2, c.width / 3.5, 0, Math.PI * 2);
      g.fill();
      const blob = await c.convertToBlob({ type: t, quality: 0.8 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (const x of bytes) bin += String.fromCharCode(x);
      return btoa(bin);
    },
    [hue, type] as const,
  );
  return Buffer.from(b64, 'base64');
}

/** Classeur Excel minimal (.xlsx, une feuille, chaînes en ligne), écrit sans bibliothèque. */
function xlsx(rows: string[][]): Buffer {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const col = (i: number) => String.fromCharCode(65 + i);
  const sheet =
    '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    rows
      .map(
        (r, y) =>
          `<row r="${String(y + 1)}">${r.map((v, x) => `<c r="${col(x)}${String(y + 1)}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('')}</row>`,
      )
      .join('') +
    '</sheetData></worksheet>';
  const files: [string, string][] = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    ],
    ['xl/worksheets/sheet1.xml', sheet],
  ];
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflateRawSync(raw);
    const n = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(raw), 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw), 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    locals.push(h, n, data);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const staff = await one<{ account_id: string }>(
  'SELECT account_id FROM platform.platform_staff LIMIT 1',
);
async function central(name: string, category: string, imageId: string | null = null) {
  const r = await k.db.query<{ id: string }>(
    `INSERT INTO platform.catalog_item (name, brand, category, stock_unit, volume_ml, format_label, units_out, packaging, image_id)
     VALUES ($1, 'Démo', $2, 'bottle', 330, 'Bouteille', 1, 'Casier de 24', $3) RETURNING id`,
    [name, category, imageId],
  );
  return r.rows[0]?.id ?? '';
}
const productOf = (name: string) =>
  one<{
    id: string;
    name: string;
    category: string;
    catalog_item_id: string | null;
    photo_id: string | null;
  }>(
    'SELECT id, name, category, catalog_item_id, photo_id FROM club.product WHERE club_id = $1 AND name = $2',
    [fx.id, name],
  );
async function openProduct(p: Page, search: string, name: string) {
  // Écran remonté : les écritures faites hors de cet appareil (préparation du scénario) sont relues.
  await nav(p, '/envois');
  await nav(p, '/reglages');
  await p.getByRole('tab', { name: 'Catalogue' }).click();
  await p.getByPlaceholder('Nom du produit').fill(search);
  await p
    .locator('[data-catalog="products"] .nx-orow')
    .filter({ hasText: name })
    .click({ timeout: T });
}

const boss = await k.device('patronne', 'desk');
const gp = await k.device('gerant-principal', 'desk');
const mgr = await k.device('gerant', 'desk');
const admin = await k.device('superadmin', 'desk');
try {
  for (const n of SODAS) await central(n, CAT);
  const limoItem = await central(LIMO, CAT);
  await must(
    owner.op('product.save', {
      productId: newId(),
      name: LIMO,
      category: 'Boissons',
      stockUnit: 'bottle',
      volumeMl: 330,
      active: true,
    }),
  );

  // 1. Recherche, sélection multiple, adoption groupée et prix rapides.
  await k.signIn(boss, k.acc('multi'));
  await nav(boss, '/reglages');
  await boss.getByRole('tab', { name: 'Catalogue' }).click();
  await boss.getByRole('button', { name: 'Bibliothèque NOCTIS' }).click();
  const lb = dialog(boss);
  await lb.locator('[data-library]').waitFor({ timeout: T });
  const starter = await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM platform.catalog_item WHERE active AND brand IS DISTINCT FROM 'Démo'",
  );
  check(
    (starter?.n ?? 0) >= 40,
    `1. Bibliothèque de départ (marché guinéen) : ${String(starter?.n ?? 0)} fiches`,
  );
  await lb.getByLabel('Rechercher').fill(tag);
  await lb.getByRole('checkbox', { name: 'Tout sélectionner (3)' }).check({ timeout: T });
  await lb.getByText('Doublon possible').waitFor({ timeout: T });
  await shot(
    boss,
    'C1-01-selection-multiple',
    'Recherche et sélection multiple ; doublon signalé',
    false,
  );
  await lb.getByRole('button', { name: 'Ajouter 3 produits' }).click();
  const pr = dialog(boss).locator('[data-library-prices]');
  await pr.waitFor({ timeout: T });
  await pr.getByLabel(SODAS[0] ?? '').fill('8000');
  await pr.getByLabel(SODAS[1] ?? '').fill('8000');
  await shot(boss, 'C1-02-prix-rapides', 'Prix fixés juste après la sélection', false);
  await dialog(boss).getByRole('button', { name: 'Enregistrer les prix' }).click();
  const priced = await until(
    () =>
      one<{ n: number; p: number }>(
        `SELECT count(DISTINCT pr.id)::int AS p,
                (SELECT count(*)::int FROM club.product x WHERE x.club_id = $1 AND x.category = $2) AS n
           FROM club.product p JOIN club.sale_format f ON f.club_id = p.club_id AND f.product_id = p.id
           LEFT JOIN club.price pr ON pr.club_id = f.club_id AND pr.sale_format_id = f.id
          WHERE p.club_id = $1 AND p.category = $2`,
        [fx.id, CAT],
      ),
    (r) => r?.n === 3 && r.p === 2,
  );
  check(priced?.n === 3, '1. Trois produits ajoutés en une opération');
  check(
    priced?.p === 2,
    '1. Deux prix fixés par l’établissement ; le troisième reste « Sans prix »',
  );

  // 2. Doublon lié au lieu d'être recréé.
  await boss.getByRole('button', { name: 'Bibliothèque NOCTIS' }).click();
  const lb2 = dialog(boss);
  await lb2.getByLabel('Rechercher').fill(tag);
  await lb2.getByRole('button', { name: 'Lier' }).click({ timeout: T });
  const linked = await until(
    () => productOf(LIMO),
    (r) => r?.catalog_item_id === limoItem,
  );
  check(
    linked?.catalog_item_id === limoItem,
    '2. Produit local lié à la fiche commune, sans doublon',
  );
  const dup = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM club.product WHERE club_id = $1 AND lower(name) = lower($2)',
    [fx.id, LIMO],
  );
  check(dup?.n === 1, '2. Un seul produit « Limonade » dans le catalogue');
  await dialog(boss).getByRole('button', { name: 'Annuler' }).click();

  // 3. Mise à jour centrale ; personnalisation locale conservée.
  const cola = await productOf(SODAS[0] ?? '');
  await must(
    owner.op('product.save', {
      productId: cola?.id ?? '',
      name: `Cola maison ${tag}`,
      category: CAT,
      stockUnit: 'bottle',
      volumeMl: 330,
      active: true,
    }),
  );
  await k.db.query(
    `UPDATE platform.catalog_item SET category = $2, version = version + 1 WHERE id = $1`,
    [cola?.catalog_item_id, `Boissons gazeuses ${tag}`],
  );
  await openProduct(boss, 'Cola maison', `Cola maison ${tag}`);
  await boss.getByRole('button', { name: 'Appliquer la mise à jour' }).waitFor({ timeout: T });
  await shot(
    boss,
    'C3-01-mise-a-jour',
    'Mise à jour de la fiche commune, personnalisation conservée',
  );
  await boss.getByRole('button', { name: 'Appliquer la mise à jour' }).click();
  const refreshed = await until(
    () =>
      one<{ name: string; category: string }>(
        'SELECT name, category FROM club.product WHERE club_id = $1 AND id = $2',
        [fx.id, cola?.id],
      ),
    (r) => r?.category === `Boissons gazeuses ${tag}`,
  );
  check(
    refreshed?.name === `Cola maison ${tag}` && refreshed.category === `Boissons gazeuses ${tag}`,
    '3. Catégorie mise à jour, nom personnalisé conservé',
  );

  // 4. Photo proposée par le gérant, acceptée par le gérant principal.
  await k.signIn(mgr, k.acc('prestigeGerant2'));
  await openProduct(mgr, 'Soda Orange', SODAS[1] ?? '');
  await mgr.getByLabel(`Importer depuis la galerie · ${SODAS[1] ?? ''}`).setInputFiles({
    name: 'orange.png',
    mimeType: 'image/png',
    buffer: await demoImage(mgr, 30, 'image/png'),
  });
  await mgr.getByText('Photo proposée · en attente de validation').first().waitFor({ timeout: T });
  const proposed = await until(
    () =>
      one<{ proposed: boolean; current: string | null }>(
        `SELECT f.proposed, p.photo_id AS current FROM club.product_photo f
           JOIN club.product p ON p.club_id = f.club_id AND p.id = f.product_id
          WHERE f.club_id = $1 AND p.name = $2`,
        [fx.id, SODAS[1]],
      ),
    (r) => r !== undefined,
  );
  check(
    proposed?.proposed === true && proposed.current === null,
    '4. Photo du gérant : proposée, pas encore affichée',
  );
  await shot(mgr, 'C4-01-photo-proposee', 'Gérant : photo proposée, en attente de validation');
  await k.signIn(gp, k.acc('prestigeGerant'));
  await openProduct(gp, 'Soda Orange', SODAS[1] ?? '');
  const box = gp.locator('[data-photo-proposals]');
  await box.waitFor({ timeout: T });
  await shot(gp, 'C4-02-photo-a-valider', 'Gérant principal : photo proposée à valider');
  await box.getByRole('button', { name: 'Accepter' }).click();
  const accepted = await until(
    () => productOf(SODAS[1] ?? ''),
    (r) => r?.photo_id !== null && r?.photo_id !== undefined,
  );
  check(
    (accepted?.photo_id ?? null) !== null,
    '4. Photo acceptée : elle devient la photo du produit',
  );

  // 5. Suggestion de photo depuis la bibliothèque.
  const webp = await demoImage(gp, 140, 'image/webp');
  const img = await k.db.query<{ id: string }>(
    `INSERT INTO platform.catalog_image (mime, bytes, sha256, author_account_id)
     VALUES ('image/webp', $1, $2, $3) RETURNING id`,
    [webp, createHash('sha256').update(webp).digest('hex'), staff?.account_id],
  );
  await central(JUS, 'Jus', img.rows[0]?.id ?? null);
  const jusId = newId();
  await must(
    owner.op('product.save', {
      productId: jusId,
      name: JUS,
      category: 'Jus',
      stockUnit: 'bottle',
      volumeMl: 500,
      active: true,
    }),
  );
  await openProduct(gp, 'gingembre', JUS);
  await gp.getByRole('button', { name: 'Suggestions' }).click();
  const sug = gp.locator('[data-photo-suggestions] .nx-suggest').first();
  await sug.locator('img').waitFor({ timeout: T });
  await shot(gp, 'C5-01-suggestions', 'Suggestions de photos (bibliothèque NOCTIS)');
  await sug.click();
  const fromSuggestion = await until(
    () =>
      one<{ size: number; proposed: boolean }>(
        `SELECT octet_length(f.bytes)::int AS size, f.proposed FROM club.product p
           JOIN club.product_photo f ON f.club_id = p.club_id AND f.id = p.photo_id
          WHERE p.club_id = $1 AND p.id = $2`,
        [fx.id, jusId],
      ),
    (r) => r !== undefined,
  );
  check(
    (fromSuggestion?.size ?? 99_999) <= 61_440 && fromSuggestion?.proposed === false,
    '5. Suggestion choisie, recompressée sur l’appareil et appliquée',
  );

  // 6. Proposition au catalogue central, modérée par le Super Admin.
  await must(
    owner.op('product.save', {
      productId: newId(),
      name: LOCAL,
      category: 'Jus',
      stockUnit: 'bottle',
      volumeMl: 500,
      active: true,
    }),
  );
  await openProduct(boss, 'tamarin', LOCAL);
  await boss.getByRole('button', { name: 'Proposer au catalogue NOCTIS' }).click();
  await dialog(boss).getByLabel('Marque (facultatif)', { exact: true }).fill('Artisanal');
  await shot(boss, 'C6-01-proposition', 'Proposition au catalogue NOCTIS : identité seule', false);
  await dialog(boss).getByRole('button', { name: 'Envoyer la proposition' }).click();
  const prop = await until(
    () =>
      one<{ id: string }>(
        'SELECT id FROM platform.catalog_proposal WHERE club_id = $1 AND name = $2',
        [fx.id, LOCAL],
      ),
    (r) => r !== undefined,
  );
  check(prop !== undefined, '6. Proposition reçue par NOCTIS (aucun prix, stock ni vente)');
  const sa = k.acc('superAdmin') as ReturnType<typeof k.acc> & { totpSecret?: string };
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
  const queue = admin.locator('[data-platform-proposals] li').filter({ hasText: LOCAL });
  await queue.waitFor({ timeout: T });
  await queue.scrollIntoViewIfNeeded();
  await shot(admin, 'C6-02-moderation', 'Super Admin : modération des propositions', false);
  await queue.getByRole('button', { name: 'Accepter' }).click();
  const item = await until(
    () =>
      one<{ name: string; brand: string | null }>(
        `SELECT ci.name, ci.brand FROM platform.catalog_proposal_decision d
           JOIN platform.catalog_item ci ON ci.id = d.item_id WHERE d.proposal_id = $1`,
        [prop?.id],
      ),
    (r) => r !== undefined,
  );
  check(
    item?.name === LOCAL && item.brand === 'Artisanal',
    '6. Acceptée : nouvelle fiche commune créée',
  );

  // 7. Prestige en Pro (démonstration) : scan d'un code-barres, fiche commune trouvée, confirmation humaine.
  //    Caméra et lecteur simulés dans le navigateur ; code à circulation restreinte (aucun produit réel).
  const body = `2${String(Date.now()).slice(-11)}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 ? 3 : 1);
  const code = `${body}${String((10 - (sum % 10)) % 10)}`;
  const SCAN = `Tonic de démonstration ${tag}`;
  const scanItem = await central(SCAN, 'Soft');
  await k.db.query('INSERT INTO platform.catalog_barcode (code, item_id) VALUES ($1, $2)', [
    code,
    scanItem,
  ]);
  await boss.evaluate((c) => {
    const w = window as unknown as Record<string, unknown>;
    w['BarcodeDetector'] = class {
      detect() {
        return Promise.resolve([{ rawValue: c }]);
      }
    };
    navigator.mediaDevices.getUserMedia = () => {
      const cv = document.createElement('canvas');
      cv.width = 320;
      cv.height = 240;
      const g = cv.getContext('2d');
      if (g) {
        g.fillStyle = '#222';
        g.fillRect(0, 0, 320, 240);
      }
      return Promise.resolve(cv.captureStream());
    };
  }, code);
  await nav(boss, '/envois');
  await nav(boss, '/reglages');
  await boss.getByRole('tab', { name: 'Catalogue' }).click();
  await boss.getByRole('button', { name: 'Ajouter une boisson' }).click();
  const nb = dialog(boss);
  await nb.getByRole('button', { name: 'Scanner' }).click({ timeout: T });
  await boss.getByText('Fiche NOCTIS disponible').waitFor({ timeout: T });
  check(
    (await boss.getByLabel('Code-barres (facultatif)').inputValue()) === code,
    '7. Pro : code-barres lu par la caméra, fiche commune trouvée',
  );
  await shot(
    boss,
    'C7-01-scan-code-barres',
    'Scan du code-barres : fiche NOCTIS proposée, à confirmer',
    false,
  );
  const none = await productOf(SCAN);
  check(none === undefined, '7. Rien n’est enregistré sans confirmation');
  await boss.getByRole('button', { name: 'Ajouter depuis la bibliothèque' }).click();
  const scanned = await until(
    () =>
      one<{ barcode: string | null }>(
        'SELECT barcode FROM club.product WHERE club_id = $1 AND catalog_item_id = $2',
        [fx.id, scanItem],
      ),
    (r) => r !== undefined,
  );
  check(scanned?.barcode === code, '7. Confirmé : produit ajouté avec son code-barres');

  // 8. Super Admin : import d'un classeur Excel (prévisualisation, doublon, erreur), puis fiches à compléter.
  const sheetRows = [
    ['nom', 'marque', 'categorie', 'unite', 'contenance (ml)', 'codes-barres', 'pays'],
    [`Ginger import ${tag}`, 'Démo', 'Soft', 'canette', '330', '', 'GN SN'],
    [`Ginger import ${tag}`, 'Démo', 'Soft', 'canette', '330', '', 'GN'],
    ['', 'Démo', 'Soft', 'fût', 'abc', '123', 'GN'],
    [LIMO, 'Démo', CAT, 'bouteille', '330', '', 'GN CI'],
  ];
  await nav(admin, '/plateforme/catalogue');
  await admin.getByRole('button', { name: 'Importer', exact: true }).click();
  const imp = dialog(admin);
  await imp.getByLabel('Fichier à importer').setInputFiles({
    name: 'catalogue.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsx(sheetRows),
  });
  await imp.locator('[data-import-summary]').waitFor({ timeout: T });
  const summary = await imp.locator('[data-import-summary]').innerText();
  check(
    /1 nouvelle/.test(summary) && /1 déjà connue/.test(summary) && /2 erreurs/.test(summary),
    '8. Prévisualisation : 1 nouvelle, 1 déjà connue, 2 erreurs (doublon du fichier, ligne invalide)',
  );
  await shot(
    admin,
    'C8-01-import-previsualisation',
    'Import Excel : prévisualisation et rapport d’erreurs',
    false,
  );
  await imp.getByRole('button', { name: 'Importer 2 fiches' }).click();
  const imported = await until(
    () =>
      one<{ countries: string[] }>('SELECT countries FROM platform.catalog_item WHERE name = $1', [
        `Ginger import ${tag}`,
      ]),
    (r) => r !== undefined,
  );
  check(
    imported?.countries.join() === 'GN,SN',
    '8. Fiche importée, proposée en Guinée et au Sénégal',
  );
  const limo = await one<{ countries: string[]; category: string }>(
    'SELECT countries, category FROM platform.catalog_item WHERE id = $1',
    [limoItem],
  );
  check(
    limo?.countries.join() === 'CI,GN' && limo.category === CAT,
    '8. Fiche existante complétée (pays) sans être écrasée',
  );
  await admin.getByRole('button', { name: /^Sans photo/ }).click();
  await admin.locator('[data-platform-library] li').first().waitFor({ timeout: T });
  await shot(admin, 'C8-02-fiches-sans-photo', 'Fiches à compléter : sans photo', false);
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-d68.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-d68.json', { ok: true });
console.info(`\nD68 · catalogue enrichi : scénario réussi, ${String(k.shots.length)} captures.`);
