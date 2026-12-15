// Captures RÉELLES des écrans de l'étape 0.11 : Chromium parcourt l'application servie localement
// (https://127.0.0.1:5180, API locale sur la base de développement). Aucune maquette n'est retouchée.
// Prérequis : API démarrée, `pnpm --filter @noctis/web demo:setup`, serveur `node server/serve.ts`.
// Usage : node apps/web/scripts/capture.ts [dossier de sortie]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { totpAt } from '../../api/src/crypto.ts';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium, devices } = await import('playwright-core');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/point-D/captures'));
mkdirSync(OUT, { recursive: true });
const BASE = 'https://127.0.0.1:5180';
const CA = readFileSync(join(ROOT, '.local/certs/noctis-dev-ca.crt'));
interface Account {
  accountId: string;
  phone: string;
  password: string;
  totpSecret?: string;
}
const { accounts } = JSON.parse(readFileSync(join(ROOT, '.local/demo/comptes.json'), 'utf8')) as {
  accounts: Record<string, Account>;
};
const acc = (k: string): Account => {
  const a = accounts[k];
  if (!a) throw new Error(`compte ${k} absent : lancez demo:setup`);
  return a;
};
const national = (a: Account) => a.phone.replace('+224', '');

/** Appel direct de l'API (préparation des données : invitation). */
function apiCall<T>(path: string, body: unknown, token?: string): Promise<T> {
  return new Promise((ok, ko) => {
    const data = JSON.stringify(body);
    const r = request(
      {
        hostname: '127.0.0.1',
        port: 3180,
        path,
        method: 'POST',
        ca: CA,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(data),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let s = '';
        res.on('data', (c: Buffer) => (s += c.toString()));
        res.on('end', () => {
          const j = JSON.parse(s || '{}') as T;
          if ((res.statusCode ?? 500) >= 300)
            ko(new Error(`${path} ${String(res.statusCode)} ${s}`));
          else ok(j);
        });
      },
    );
    r.on('error', ko);
    r.end(data);
  });
}

const browser = await chromium.launch();
const shots: { file: string; title: string }[] = [];
type Ctx = Awaited<ReturnType<typeof browser.newContext>>;
type Page = Awaited<ReturnType<Ctx['newPage']>>;

async function context(kind: 'mobile' | 'desktop' | 'small'): Promise<Ctx> {
  const base = {
    ignoreHTTPSErrors: true,
    locale: 'fr-FR',
    timezoneId: 'Africa/Conakry',
    reducedMotion: 'reduce' as const,
  };
  if (kind === 'desktop')
    return browser.newContext({
      ...base,
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
  if (kind === 'small')
    return browser.newContext({
      ...base,
      viewport: { width: 320, height: 640 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
  return browser.newContext({ ...base, ...devices['Pixel 7'], deviceScaleFactor: 2 });
}
async function shot(page: Page, file: string, title: string, fullPage = false) {
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(OUT, `${file}.png`), fullPage });
  shots.push({ file: `${file}.png`, title });
  console.info(`  ✓ ${file} — ${title}`);
}
const at = (page: Page, hash: string) =>
  page.waitForFunction((h) => location.hash.startsWith(`#${h}`), hash, { timeout: 15_000 });
async function open(page: Page, hash: string) {
  await page.goto(`${BASE}/#${hash}`);
  await page.waitForLoadState('networkidle');
  await at(page, hash);
}
async function fillLogin(page: Page, a: Account, opts: { borrowed?: boolean } = {}) {
  await page.getByLabel('Téléphone', { exact: true }).fill(national(a));
  await page.getByLabel('Mot de passe', { exact: true }).fill(a.password);
  if (opts.borrowed) await page.getByRole('checkbox').check();
}

// 1-2. Connexion : ordinateur et téléphone
{
  const c = await context('desktop');
  const p = await c.newPage();
  await open(p, '/connexion');
  await shot(p, '01-connexion-ordinateur', 'Connexion sur ordinateur');
  await p.getByRole('button', { name: 'Se connecter' }).click();
  await shot(p, '01b-connexion-ordinateur-erreurs', 'Connexion : erreurs dans le formulaire');
  await c.close();
}
{
  const c = await context('mobile');
  const p = await c.newPage();
  await open(p, '/connexion');
  await shot(p, '02-connexion-mobile', 'Connexion sur mobile', true);
  await p.getByLabel('Téléphone', { exact: true }).fill(national(acc('serveur')));
  await p.getByLabel('Mot de passe', { exact: true }).fill('mauvais-mot-de-passe-123');
  await p.getByRole('button', { name: 'Se connecter' }).click();
  await p.getByText('Numéro ou mot de passe incorrect').waitFor();
  await shot(p, '02b-connexion-mobile-refus', 'Connexion : identifiants refusés', true);
  await c.close();
}
{
  const c = await context('small');
  const p = await c.newPage();
  await open(p, '/connexion');
  await shot(p, '02c-connexion-petit-telephone', 'Connexion sur petit téléphone (320 px)', true);
  await c.close();
}

// 3-5. Activation par invitation → création et confirmation du PIN → déverrouillage
const patron = acc('patron');
const ownerLogin = await apiCall<{ accessToken: string }>('/auth/login', {
  phone: patron.phone,
  password: patron.password,
  deviceId: crypto.randomUUID().replace(/^(.{14})./, '$17'),
});
const clubs = JSON.parse(
  await new Promise<string>((ok, ko) => {
    const r = request(
      {
        hostname: '127.0.0.1',
        port: 3180,
        path: '/me',
        ca: CA,
        headers: { authorization: `Bearer ${ownerLogin.accessToken}` },
      },
      (res) => {
        let s = '';
        res.on('data', (x: Buffer) => (s += x.toString()));
        res.on('end', () => {
          ok(s);
        });
      },
    );
    r.on('error', ko);
    r.end();
  }),
) as { clubs: { clubId: string; clubName: string }[] };
const baobab = clubs.clubs[0];
if (!baobab) throw new Error('club du patron introuvable');
await apiCall('/session/club', { clubId: baobab.clubId }, ownerLogin.accessToken);
const inv = await apiCall<{ token: string }>(
  '/club/invitations',
  { role: 'waiter', displayName: 'Kadiatou Sow (fictif)' },
  ownerLogin.accessToken,
);
const newPhone = `62${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const newPassword = `Lune-sur-Kaloum-${String(Date.now()).slice(-6)}`;
const PIN = '482915';

const m = await context('mobile');
const mp = await m.newPage();
{
  await open(mp, '/activer');
  await shot(mp, '03a-activation-code', 'Activation : saisie du code d’invitation', true);
  await open(mp, `/activer?code=${inv.token}`);
  await mp.getByText('Mon invitation').waitFor();
  await shot(mp, '03-activation-invitation', 'Activation par invitation', true);
  await mp.getByLabel('Numéro de téléphone').fill(newPhone);
  await mp.getByLabel('Mot de passe', { exact: true }).fill('court');
  await mp.getByLabel('Confirmer le mot de passe').fill('autre');
  await mp.getByRole('button', { name: 'Activer et me connecter' }).click();
  await shot(mp, '03b-activation-erreurs', 'Activation : erreurs dans le formulaire', true);
  await mp.getByLabel('Mot de passe', { exact: true }).fill(newPassword);
  await mp.getByLabel('Confirmer le mot de passe').fill(newPassword);
  await shot(
    mp,
    '03c-activation-prete',
    'Activation : mot de passe de 15 caractères et plus',
    true,
  );
  await mp.getByRole('button', { name: 'Activer et me connecter' }).click();
  await at(mp, '/pin/creer');
  await mp.keyboard.type('482');
  await shot(mp, '04a-pin-creation', 'Création du PIN (étape 1)', true);
  await mp.keyboard.type('915');
  await mp.getByText('Confirmez votre code PIN').waitFor();
  await mp.keyboard.type('48');
  await shot(mp, '04b-pin-confirmation', 'Confirmation du PIN (étape 2)', true);
  await mp.keyboard.type('0000');
  await mp.getByText('Les deux codes ne correspondent pas').waitFor();
  await shot(mp, '04c-pin-confirmation-differente', 'PIN : confirmation différente', true);
  await mp.keyboard.type(PIN);
  await mp.getByText('Confirmez votre code PIN').waitFor();
  await mp.keyboard.type(PIN);
  await mp.getByText('Code PIN enregistré').first().waitFor();
  await shot(mp, '04d-pin-enregistre', 'PIN enregistré', true);
  await at(mp, '/accueil');
  await shot(mp, '04e-accueil-mobile', 'Accueil (téléphone)');

  // Déverrouillage : nouvel onglet de la même application (session de l'onglet fermée)
  const p2 = await m.newPage();
  await mp.close();
  await open(p2, '/deverrouiller');
  await p2.keyboard.type('48');
  await shot(p2, '05-deverrouillage-pin', 'Déverrouillage par PIN', true);
  await p2.keyboard.type('1111');
  await p2.getByText(/PIN incorrect/).waitFor();
  await shot(
    p2,
    '05b-deverrouillage-erreur',
    'Déverrouillage : PIN incorrect, essais restants',
    true,
  );
  await p2.keyboard.type(PIN);
  await at(p2, '/accueil');

  // Connexion hors ligne : même téléphone, réseau coupé
  const p3 = await m.newPage();
  await p2.close();
  await open(p3, '/connexion');
  await m.setOffline(true);
  await p3.evaluate(() => window.dispatchEvent(new Event('offline')));
  await p3.getByText('La connexion avec mot de passe exige Internet.').waitFor();
  await shot(p3, '09-connexion-hors-ligne', 'Connexion hors ligne', true);
  await p3.getByRole('button', { name: 'Déverrouiller avec mon PIN' }).click();
  await at(p3, '/deverrouiller');
  await shot(p3, '09b-deverrouillage-hors-ligne', 'Déverrouillage par PIN hors ligne', true);
  await p3.keyboard.type(PIN);
  await at(p3, '/accueil');
  await shot(p3, '09c-accueil-hors-ligne', 'Session ouverte hors ligne');
  await m.setOffline(false);
}
await m.close();

// 6. Mot de passe oublié
{
  const c = await context('mobile');
  const p = await c.newPage();
  await open(p, '/mot-de-passe-oublie');
  await p.getByLabel('Numéro de téléphone').fill('622000000');
  await shot(p, '06-mot-de-passe-oublie', 'Mot de passe oublié', true);
  await p.getByRole('button', { name: 'Recevoir un code' }).click();
  await p.getByText('Envoi impossible pour le moment').waitFor();
  await shot(
    p,
    '06b-mot-de-passe-oublie-reponse',
    'Mot de passe oublié : réponse actuelle (SMS non branché, D38)',
    true,
  );
  await c.close();
}

// 7-8. Téléphone emprunté et session remplacée
{
  const s2 = acc('serveur2');
  const own = await context('mobile');
  const ownPage = await own.newPage();
  await open(ownPage, '/connexion');
  await fillLogin(ownPage, s2);
  await ownPage.getByRole('button', { name: 'Se connecter' }).click();
  await at(ownPage, '/pin/creer');

  const borrowed = await context('mobile');
  const bp = await borrowed.newPage();
  await open(bp, '/connexion');
  await fillLogin(bp, s2, { borrowed: true });
  await shot(bp, '07a-telephone-emprunte-connexion', 'Téléphone emprunté : case cochée', true);
  await bp.getByRole('button', { name: 'Se connecter' }).click();
  await at(bp, '/telephone-emprunte');
  await shot(bp, '07-telephone-emprunte', 'Téléphone emprunté', true);
  await bp.getByRole('button', { name: 'Continuer' }).click();
  await at(bp, '/accueil');
  await shot(bp, '07b-telephone-emprunte-accueil', 'Téléphone emprunté : accueil');

  // Le téléphone personnel constate la fermeture de sa session.
  await ownPage.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await at(ownPage, '/session-remplacee');
  await shot(ownPage, '08-session-remplacee', 'Session remplacée', true);
  await own.close();
  await borrowed.close();
}

// 10. Double authentification du Super Admin (ordinateur)
{
  const sa = acc('superAdmin');
  const c = await context('desktop');
  const p = await c.newPage();
  await open(p, '/connexion');
  await fillLogin(p, sa);
  await p.getByRole('button', { name: 'Se connecter' }).click();
  await at(p, '/2fa');
  await p.getByLabel('Code de vérification').fill('48');
  await shot(p, '10-double-authentification', 'Double authentification du Super Admin');
  const secret = Buffer.from(sa.totpSecret ?? '', 'hex');
  await p.getByLabel('Code de vérification').fill(totpAt(secret, Math.floor(Date.now() / 30_000)));
  await at(p, '/plateforme');
  await p.getByText('Paramètres de sécurité en vigueur').waitFor();
  await shot(p, '10b-plateforme', 'Espace plateforme après 2FA');
  await open(p, '/compte');
  await p.getByText('Session actuelle').first().waitFor();
  await shot(p, '11-sessions-ordinateur', 'Gestion des sessions (ordinateur)');
  await p.getByRole('tab', { name: 'Appareils' }).click();
  await shot(p, '11b-appareils-ordinateur', 'Appareils liés (ordinateur)');
  await c.close();

  const nc = await context('desktop');
  const np = await nc.newPage();
  await open(np, '/connexion');
  await fillLogin(np, acc('superAdminNew'));
  await np.getByRole('button', { name: 'Se connecter' }).click();
  await at(np, '/2fa/configurer');
  await np.locator('.nx-qr svg').waitFor();
  await shot(np, '10c-configuration-2fa', 'Première connexion du Super Admin : configuration 2FA');
  await nc.close();
}

// Catalogue des composants
{
  const c = await context('desktop');
  const p = await c.newPage();
  await open(p, '/catalogue');
  await shot(p, '12-catalogue-composants', 'Catalogue des composants', true);
  await c.close();
}

await browser.close();
writeFileSync(join(OUT, 'index.json'), JSON.stringify(shots, null, 2));
console.info(`${String(shots.length)} captures dans ${OUT}`);
