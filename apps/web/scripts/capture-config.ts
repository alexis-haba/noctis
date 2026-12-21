// Captures des écrans des étapes 1.7 (réglages, création d'établissement) et 1.8 (synthèse de soirée), sur
// ordinateur, tablette et téléphone, avec les données de la vitrine (Prestige Club). Seuls ces écrans sont
// capturés ; les autres vues restent celles de capture-views.ts. Rien n'est publié (D26).
// Prérequis : pnpm api:start, pnpm demo:web. Usage : node apps/web/scripts/capture-config.ts [dossier]
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { totpAt } from '../../api/src/crypto.ts';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium } = await import('playwright-core');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot1/config'));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const BASE = 'https://127.0.0.1:5180';
const PIN = '582914';

interface Account {
  phone: string;
  password: string;
  totpSecret?: string;
}
const { accounts } = JSON.parse(readFileSync(join(ROOT, '.local/demo/comptes.json'), 'utf8')) as {
  accounts: Record<string, Account>;
};
const acc = (k: string): Account => {
  const a = accounts[k];
  if (!a) throw new Error(`compte ${k} absent : lancez pnpm demo:showcase`);
  return a;
};
const SECRETS = Object.values(accounts).map((a) => a.password);
const spki = createHash('sha256')
  .update(
    new X509Certificate(
      readFileSync(join(ROOT, '.local/certs/server.crt'), 'utf8'),
    ).publicKey.export({ type: 'spki', format: 'der' }),
  )
  .digest('base64');
const browser = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${spki}`] });
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof browser.newContext>>['newPage']>>;

const FORMATS = {
  bureau1366: { width: 1366, height: 768 },
  tablette1024: { width: 1024, height: 768 },
  telephone390: { width: 390, height: 844 },
} as const;
type Format = keyof typeof FORMATS;
const shots: { file: string; title: string }[] = [];
const jsErrors: string[] = [];

async function shot(page: Page, id: string, title: string, format: Format) {
  await page.waitForFunction(() => document.querySelectorAll('.nx-toast').length === 0, undefined, {
    timeout: 10_000,
  });
  await page.waitForTimeout(300);
  const text = await page.evaluate(() => document.body.innerText);
  for (const s of SECRETS) if (text.includes(s)) throw new Error(`Secret visible sur ${id}`);
  const file = `C-${id}-${format}.png`;
  await page.screenshot({ path: join(OUT, file), fullPage: true });
  shots.push({ file, title: `${title} · ${format}` });
  console.info(`  ✓ ${file}`);
}
async function at(page: Page, hash: string) {
  await page.waitForFunction((h) => location.hash.startsWith(`#${h}`), hash, { timeout: 25_000 });
}
async function nav(page: Page, hash: string) {
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await at(page, hash.split('?')[0] ?? hash);
}
async function context() {
  const ctx = await browser.newContext({
    locale: 'fr-FR',
    timezoneId: 'Africa/Conakry',
    reducedMotion: 'reduce',
    viewport: FORMATS.bureau1366,
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => jsErrors.push(e.message));
  return { ctx, page };
}
async function signIn(page: Page, a: Account, club: string) {
  await page.goto(`${BASE}/#/connexion`);
  await at(page, '/connexion');
  await page.getByLabel('Téléphone', { exact: true }).fill(a.phone);
  await page.getByLabel('Mot de passe', { exact: true }).fill(a.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForFunction(
    () => /#\/(remplacer-session|pin\/creer|accueil|club)/.test(location.hash),
    undefined,
    { timeout: 25_000 },
  );
  if (page.url().includes('remplacer-session')) {
    await page.getByRole('button', { name: 'Remplacer la session' }).click();
    await page.waitForFunction(() => !location.hash.includes('remplacer-session'), undefined, {
      timeout: 25_000,
    });
  }
  await page.waitForFunction(() => /#\/(pin\/creer|club|accueil)/.test(location.hash), undefined, {
    timeout: 25_000,
  });
  if (page.url().includes('pin/creer')) {
    await page.keyboard.type(PIN);
    await page.getByText('Confirmez votre code PIN').waitFor();
    await page.keyboard.type(PIN);
    await page.waitForFunction(() => /#\/(club|accueil)/.test(location.hash), undefined, {
      timeout: 25_000,
    });
  }
  if (page.url().includes('#/club')) await page.getByText(club).first().click();
  await at(page, '/accueil');
}
async function each(page: Page, id: string, title: string, go: () => Promise<void>) {
  for (const format of Object.keys(FORMATS) as Format[]) {
    await page.setViewportSize(FORMATS[format]);
    await page.keyboard.press('Escape');
    await go();
    await shot(page, id, title, format);
  }
}

// Patronne du Prestige : synthèse (1.8) et réglages (1.7).
{
  const { ctx, page } = await context();
  await signIn(page, acc('multi'), 'Prestige Club');
  await each(page, '01-synthese', 'Patronne : synthèse provisoire de la soirée', async () => {
    await nav(page, '/supervision');
    await page.getByText('Par comptoir').waitFor();
  });
  await each(
    page,
    '02-activite-par-comptoir',
    'Patronne : activité filtrée par comptoir',
    async () => {
      await nav(page, '/supervision');
      await page.getByRole('tab', { name: 'Activité' }).click();
      await page.getByRole('group', { name: 'Comptoir' }).getByRole('button').nth(1).click();
    },
  );
  await each(
    page,
    '03-reglages-comptoirs',
    'Patronne : comptoirs, magasins et frigos',
    async () => {
      await nav(page, '/reglages');
      await page.getByRole('tab', { name: 'Comptoirs et stockage' }).click();
      await page.getByText('Magasins').first().waitFor();
    },
  );
  await each(page, '04-reglages-catalogue', 'Patronne : catalogue des boissons', async () => {
    await nav(page, '/reglages');
    await page.getByRole('tab', { name: 'Catalogue' }).click();
    await page.locator('[data-catalog="formats"]').waitFor();
  });
  await each(
    page,
    '05-nouveau-prix',
    'Patronne : nouveau prix (lignes existantes inchangées)',
    async () => {
      await nav(page, '/reglages');
      await page.getByRole('tab', { name: 'Catalogue' }).click();
      await page
        .getByRole('button', { name: /^Nouveau prix/ })
        .first()
        .click();
      await page.getByText('Les boissons déjà commandées gardent leur prix.').waitFor();
    },
  );
  await page.keyboard.press('Escape');
  await each(page, '06-reglages-equipe', 'Patronne : équipe et invitations', async () => {
    await nav(page, '/reglages');
    await page.getByRole('tab', { name: 'Équipe' }).click();
    await page.locator('[data-team="members"]').waitFor();
  });
  await each(page, '07-inviter', 'Patronne : inviter un employé (maquette 163)', async () => {
    await nav(page, '/reglages');
    await page.getByRole('tab', { name: 'Équipe' }).click();
    await page.getByRole('button', { name: 'Inviter un employé' }).click();
    await page.getByLabel('Nom complet').fill('Aïssatou Camara');
  });
  await page.keyboard.press('Escape');
  await each(
    page,
    '08-procedure-assistee',
    'Patronne : lien de procédure assistée (06f)',
    async () => {
      await nav(page, '/reglages');
      await page.getByRole('tab', { name: 'Équipe' }).click();
      await page.getByRole('button', { name: 'Procédure assistée' }).first().click();
      await page.getByLabel('Motif').fill('Téléphone perdu');
    },
  );
  await page.keyboard.press('Escape');
  await ctx.close();
}

// Super Admin : création d'un établissement (S80), sans validation pour ne rien créer.
{
  const sa = acc('superAdmin');
  const { ctx, page } = await context();
  await page.goto(`${BASE}/#/connexion`);
  await at(page, '/connexion');
  await page.getByLabel('Téléphone', { exact: true }).fill(sa.phone);
  await page.getByLabel('Mot de passe', { exact: true }).fill(sa.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await at(page, '/2fa');
  await page
    .getByLabel('Code de vérification')
    .fill(totpAt(Buffer.from(sa.totpSecret ?? '', 'hex'), Math.floor(Date.now() / 30_000)));
  await at(page, '/plateforme');
  await each(
    page,
    '09-creer-etablissement',
    'Super Admin : créer un établissement (S80)',
    async () => {
      await nav(page, '/plateforme');
      await page.getByLabel('Nom de l’établissement').fill('Le Fleuve (fictif)');
      await page.getByLabel('Nom du patron').fill('Mamadou Bah');
    },
  );
  await ctx.close();
}

await browser.close();
writeFileSync(join(OUT, 'index.json'), JSON.stringify({ shots, jsErrors }, null, 2));
console.info(`${String(shots.length)} captures, ${String(jsErrors.length)} erreur(s) JavaScript`);
if (jsErrors.length) console.info(jsErrors.join('\n'));
