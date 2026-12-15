// Scénario de l'étape 0.12 : DEUX APPAREILS pendant une coupure Internet, application réelle (Chromium),
// API locale et base de développement. Un serveur (téléphone) et un gérant (grand écran), club Le Baobab.
//
//  1. Les deux appareils se connectent (PIN) ; chacun enregistre la clé publique de son téléphone.
//  2. Coupure Internet pour tout le club.
//  3. Le serveur saisit deux mémos : « Sur ce téléphone ».
//  4. Il montre le QR signé du premier ; le gérant le lit hors ligne : signature vérifiée, saisie récupérée.
//     Relecture : « Déjà lue ». QR modifié : refusé.
//  5. Le serveur veut se déconnecter : « Avant de se déconnecter » (maquette 169) ; il revient au service.
//  6. Fermeture forcée de l'application du serveur, réouverture hors ligne, PIN : les saisies sont là.
//  7. Retour du réseau chez le gérant : il transmet le mémo lu par QR.
//  8. Retour du réseau chez le serveur : ses deux mémos partent ; le premier est reconnu (une seule fois).
//  9. Vérifications en base : chaque mémo existe UNE fois ; le premier est marqué « QR », relayé par le gérant.
//
// Prérequis : API démarrée (pnpm api:start), `pnpm demo:setup`, application servie (pnpm demo:web).
// Usage : node apps/web/scripts/scenario.ts [dossier de sortie]
import { adminUrl, createPool } from '@noctis/db';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium, devices } = await import('playwright-core');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/point-D/captures'));
mkdirSync(OUT, { recursive: true });
const BASE = 'https://127.0.0.1:5180';

interface Account {
  accountId: string;
  phone: string;
  password: string;
}
const { accounts } = JSON.parse(readFileSync(join(ROOT, '.local/demo/comptes.json'), 'utf8')) as {
  accounts: Record<string, Account>;
};
const acc = (k: string): Account => {
  const a = accounts[k];
  if (!a) throw new Error(`compte ${k} absent : lancez pnpm demo:setup`);
  return a;
};
const SECRETS = Object.values(accounts).map((a) => a.password);

// Certificat local accepté par son empreinte (SPKI), comme le labo 0.3 : sans erreur de certificat,
// Chromium autorise le service worker (indispensable pour rouvrir l'application sans réseau).
const spki = createHash('sha256')
  .update(
    new X509Certificate(
      readFileSync(join(ROOT, '.local/certs/server.crt'), 'utf8'),
    ).publicKey.export({ type: 'spki', format: 'der' }),
  )
  .digest('base64');
const browser = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${spki}`] });
type Ctx = Awaited<ReturnType<typeof browser.newContext>>;
type Page = Awaited<ReturnType<Ctx['newPage']>>;
const base = {
  locale: 'fr-FR',
  timezoneId: 'Africa/Conakry',
  reducedMotion: 'reduce' as const,
};
const shots: { file: string; title: string }[] = [];
const steps: string[] = [];
const log = (s: string) => {
  steps.push(s);
  console.info(`• ${s}`);
};
function check(ok: boolean, what: string) {
  if (!ok) throw new Error(`Échec : ${what}`);
  log(`✔ ${what}`);
}

async function shot(page: Page, file: string, title: string, fullPage = true) {
  // Les messages éphémères d'une étape précédente ne doivent pas masquer l'écran capturé.
  await page.waitForFunction(() => document.querySelectorAll('.nx-toast').length === 0, undefined, {
    timeout: 8_000,
  });
  await page.waitForTimeout(450);
  const visible = await page.evaluate(() => document.body.innerText);
  for (const s of SECRETS)
    if (visible.includes(s)) throw new Error(`Secret visible sur ${file} : capture refusée`);
  await page.screenshot({ path: join(OUT, `${file}.png`), fullPage });
  shots.push({ file: `${file}.png`, title });
  console.info(`  ✓ ${file} — ${title}`);
}
async function at(page: Page, hash: string): Promise<void> {
  try {
    await page.waitForFunction((h) => location.hash.startsWith(`#${h}`), hash, {
      timeout: 20_000,
    });
  } catch (e) {
    const where = page.url();
    const text = (await page.evaluate(() => document.body.innerText)).slice(0, 600);
    throw new Error(`Attendu #${hash}, obtenu ${where}\n${text}`, { cause: e });
  }
}
async function open(page: Page, hash: string) {
  await page.goto(`${BASE}/#${hash}`);
  await at(page, hash);
}
/** Navigation DANS l'application (sans rechargement : un rechargement verrouille la session). */
async function nav(page: Page, hash: string) {
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await at(page, hash);
}
async function setNetwork(ctx: Ctx, page: Page, online: boolean) {
  await ctx.setOffline(!online);
  await page.evaluate((on) => window.dispatchEvent(new Event(on ? 'online' : 'offline')), online);
}
const PIN = '582914';

/** Connexion complète jusqu'à l'accueil : mot de passe, « Remplacer la session » si demandé, PIN. */
async function signIn(page: Page, a: Account) {
  await open(page, '/connexion');
  await page.getByLabel('Téléphone', { exact: true }).fill(a.phone.replace('+224', ''));
  await page.getByLabel('Mot de passe', { exact: true }).fill(a.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForFunction(
    () => /#\/(remplacer-session|pin\/creer|accueil)/.test(location.hash),
    undefined,
    { timeout: 20_000 },
  );
  if (page.url().includes('remplacer-session'))
    await page.getByRole('button', { name: 'Remplacer la session' }).click();
  await at(page, '/pin/creer');
  await page.keyboard.type(PIN);
  await page.getByText('Confirmez votre code PIN').waitFor();
  await page.keyboard.type(PIN);
  await page.waitForFunction(() => /#\/(club|accueil)/.test(location.hash), undefined, {
    timeout: 20_000,
  });
  // Membre de plusieurs clubs : le scénario se déroule au Baobab.
  if (page.url().includes('#/club')) await page.getByText('Le Baobab').click();
  await at(page, '/accueil');
}

const waiter = acc('serveur');
const manager = acc('gerant');

// Le serveur (téléphone) et le gérant (grand écran).
const ctxA = await browser.newContext({ ...base, ...devices['Pixel 7'], deviceScaleFactor: 2 });
const ctxB = await browser.newContext({
  ...base,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
let pa = await ctxA.newPage();
const pb = await ctxB.newPage();
const jsErrors: string[] = [];
for (const p of [pa, pb]) p.on('pageerror', (e) => jsErrors.push(e.message));

// 1. Connexions (le serveur d'abord : le gérant récupère ensuite la clé publique de son téléphone).
await signIn(pa, waiter);
await nav(pa, '/envois');
await pa.getByText('Aucun envoi en attente').waitFor();
await signIn(pb, manager);
await nav(pb, '/envois');
await pb.getByText('Aucun envoi en attente').waitFor();
log('Serveur et gérant connectés, clés des téléphones enregistrées');
// Le service worker doit être actif pour rouvrir l'application sans réseau.
await pa.evaluate(async () => {
  await navigator.serviceWorker.ready;
});
await pa.reload();
await at(pa, '/deverrouiller');
await pa.getByText('Déverrouiller ma session').waitFor();
await pa.keyboard.type(PIN);
await at(pa, '/accueil');
check(
  await pa.evaluate(() => navigator.serviceWorker.controller !== null),
  'Service worker actif sur le téléphone du serveur (application disponible hors ligne)',
);

// 2. Coupure Internet pour tout le club.
await setNetwork(ctxA, pa, false);
await setNetwork(ctxB, pb, false);
log('Coupure Internet sur les deux appareils');

// 3. Deux mémos saisis hors ligne par le serveur.
const run = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Conakry',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
}).format(new Date());
const memos = [
  `VIP 03 : client en attente de sa bouteille (${run})`,
  `Fût de bière à changer au comptoir principal (${run})`,
];
for (const text of memos) {
  await nav(pa, '/memo');
  await pa.getByLabel('Mémo').fill(text);
  await pa.getByRole('button', { name: 'Enregistrer' }).click();
  await at(pa, '/envois');
}
await pa.getByText('2 saisies à envoyer').waitFor();
await shot(
  pa,
  '13a-serveur-hors-ligne-2-saisies',
  'Serveur hors ligne : 2 saisies sur ce téléphone',
);

// 4. QR signé du premier mémo, lu par le gérant hors ligne.
await pa.getByRole('button', { name: 'Afficher le QR' }).last().click();
await at(pa, '/qr/afficher');
const qrEl = pa.locator('[data-qr]');
await qrEl.waitFor();
const qrText = (await qrEl.getAttribute('data-qr')) ?? '';
check(qrText.startsWith('NX1:'), 'QR signé affiché par le téléphone du serveur');
await shot(pa, '13b-serveur-qr-signe', 'QR signé d’une saisie en attente');

await nav(pb, '/qr/lire');
await pb.getByLabel('Contenu (commence par NX1:)').fill(qrText);
await pb.getByRole('button', { name: 'Vérifier et récupérer' }).click();
await pb.getByText('Saisie récupérée').first().waitFor();
await shot(pb, '13c-gerant-qr-lu-hors-ligne', 'Gérant hors ligne : QR vérifié, saisie récupérée');
await pb.getByRole('button', { name: 'Vérifier et récupérer' }).click();
await pb.getByText('Déjà lue').first().waitFor();
check(true, 'Relecture du même QR : « Déjà lue », stockée une seule fois');
// QR modifié : même signature, contenu changé.
const decoded = JSON.parse(Buffer.from(qrText.slice(4), 'base64url').toString('utf8')) as {
  env: { payload: { body: string } };
};
decoded.env.payload.body = 'Rien à signaler';
const forged = `NX1:${Buffer.from(JSON.stringify(decoded)).toString('base64url')}`;
await pb.getByLabel('Contenu (commence par NX1:)').fill(forged);
await pb.getByRole('button', { name: 'Vérifier et récupérer' }).click();
await pb.getByText('QR refusé').first().waitFor();
await shot(pb, '13d-gerant-qr-modifie-refuse', 'QR modifié : signature invalide, refusé');

// 5. Déconnexion demandée avec des saisies en attente (maquette 169, droite).
await nav(pa, '/compte');
await pa.getByRole('button', { name: 'Se déconnecter' }).click();
await at(pa, '/avant-deconnexion');
await pa.getByText('2 saisies en attente').waitFor();
await shot(pa, '13e-avant-de-se-deconnecter', 'Avant de se déconnecter : 2 saisies en attente');
await pa.getByRole('button', { name: 'Retour au service' }).click();
await at(pa, '/accueil');

// 6. Fermeture forcée puis réouverture SANS réseau, déverrouillage par PIN.
await pa.close();
pa = await ctxA.newPage();
pa.on('pageerror', (e) => jsErrors.push(e.message));
await pa.goto(`${BASE}/#/deverrouiller`);
await at(pa, '/deverrouiller');
await pa.getByText('Déverrouiller ma session').waitFor();
await pa.keyboard.type(PIN);
await at(pa, '/accueil');
await nav(pa, '/envois');
await pa.getByText('2 saisies à envoyer').waitFor();
await shot(
  pa,
  '13f-reouverture-hors-ligne',
  'Fermeture forcée, réouverture hors ligne : rien n’est perdu',
);

// 7. Retour du réseau chez le gérant : il transmet le mémo lu par QR.
await setNetwork(ctxB, pb, true);
await nav(pb, '/memo');
await pb.getByText(memos[0] ?? '').waitFor({ timeout: 30_000 });
await shot(pb, '14a-gerant-transmet-qr', 'Retour du réseau (gérant) : mémo transmis par QR');

// 8. Retour du réseau chez le serveur.
await setNetwork(ctxA, pa, true);
await pa.getByText('Aucun envoi en attente').waitFor({ timeout: 30_000 });
await pa.getByText('2 saisies reçues').waitFor();
await shot(
  pa,
  '14b-serveur-saisies-recues',
  'Retour du réseau (serveur) : 2 saisies reçues, aucune en double',
);
await nav(pb, '/memo');
await pb.getByText(memos[1] ?? '').waitFor({ timeout: 30_000 });
await shot(pb, '14c-gerant-memos-de-la-soiree', 'Grand écran du gérant : les mémos de la soirée');

// 9. Vérifications en base de développement.
const db = createPool(adminUrl('dev'), 1);
const rows = (
  await db.query<{ body: string; source: string; relayed: boolean; n: number }>(
    `SELECT body, min(source) AS source, bool_or(relayed_by IS NOT NULL) AS relayed, count(*)::int AS n
       FROM club.memo WHERE body = ANY($1)
      GROUP BY body`,
    [memos],
  )
).rows;
await db.end();
const first = rows.find((r) => r.body === memos[0]);
const second = rows.find((r) => r.body === memos[1]);
check(first?.n === 1 && second?.n === 1, 'Chaque mémo enregistré une seule fois en base');
check(
  first?.source === 'qr' && first.relayed,
  'Le premier mémo est marqué « QR », relayé par le gérant',
);
check(second?.source === 'app', 'Le second mémo est arrivé directement du téléphone du serveur');
check(jsErrors.length === 0, `Aucune erreur JavaScript (${String(jsErrors.length)})`);

await browser.close();
writeFileSync(
  join(OUT, 'scenario-0.12.json'),
  JSON.stringify({ when: new Date().toISOString(), steps, shots }, null, 2),
);
console.info(
  `\nScénario 0.12 réussi : ${String(shots.length)} captures, ${String(steps.length)} étapes.`,
);
