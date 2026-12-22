// Vérification réelle dans l'application (Playwright) : collage de numéros internationaux, absence du
// catalogue de composants, droits par rôle, noms longs/montants élevés, hors ligne/synchronisation,
// absence de débordement horizontal. Prérequis : pnpm demo:showcase, pnpm api:start, pnpm demo:web.
// Usage : node apps/web/scripts/verify-ui.ts [dossier de sortie]
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium } = await import('playwright-core');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot1/ui-verification'));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const BASE = 'https://127.0.0.1:5180';

interface Account {
  phone: string;
  password: string;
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
type Ctx = Awaited<ReturnType<typeof browser.newContext>>;
type Page = Awaited<ReturnType<Ctx['newPage']>>;
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ name, ok, detail });
  console.info(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const VIEWPORTS = {
  desk1920: { width: 1920, height: 1080 },
  desk1366: { width: 1366, height: 768 },
  tablet1024: { width: 1024, height: 768 },
  phone390: { width: 390, height: 844 },
  phone320: { width: 320, height: 568 },
} as const;
type Viewport = keyof typeof VIEWPORTS;

const PHONE_CASES = [
  { raw: '+224600000004', dial: '+224', country: 'Guinée', national: '600 00 00 04' },
  { raw: '00224600000004', dial: '+224', country: 'Guinée', national: '600 00 00 04' },
  { raw: '+33612345678', dial: '+33', country: 'France', national: '06 12 34 56 78' },
  { raw: '+221771234567', dial: '+221', country: 'Sénégal', national: '77 123 45 67' },
] as const;

async function at(page: Page, hash: string) {
  await page.waitForFunction((h) => location.hash.startsWith(`#${h}`), hash, { timeout: 25_000 });
}
async function noOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    win: window.innerWidth,
  }));
  check(
    `pas de défilement horizontal parasite — ${label}`,
    dims.doc <= dims.win + 1 && dims.body <= dims.win + 1,
    JSON.stringify(dims),
  );
}
async function secretsVisible(page: Page, label: string) {
  const text = await page.evaluate(() => document.body.innerText);
  check(
    `aucun secret visible — ${label}`,
    !SECRETS.some((s) => text.includes(s)),
    `${String(SECRETS.length)} secrets recherchés`,
  );
}
async function newContext(viewport: (typeof VIEWPORTS)[Viewport]) {
  const ctx = await browser.newContext({
    locale: 'fr-FR',
    timezoneId: 'Africa/Conakry',
    reducedMotion: 'reduce',
    viewport,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  return ctx;
}
async function signIn(page: Page, a: Account, club: string) {
  await page.goto(`${BASE}/#/connexion`);
  await at(page, '/connexion');
  await page.getByLabel(/^(Numéro de t|T)éléphone$/).fill(a.phone);
  await page.getByLabel('Mot de passe', { exact: true }).fill(a.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForFunction(
    () => /#\/(remplacer-session|pin\/creer|accueil)/.test(location.hash),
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
    await page.keyboard.type('582914');
    await page.getByText('Confirmez votre code PIN').waitFor();
    await page.keyboard.type('582914');
    await page.waitForFunction(() => /#\/(club|accueil)/.test(location.hash), undefined, {
      timeout: 25_000,
    });
  }
  if (page.url().includes('#/club')) await page.getByText(club).first().click();
  await at(page, '/accueil');
}

// 1) Copier-coller réel, dans chaque format, sur l'écran de connexion.
for (const [vpName, viewport] of Object.entries(VIEWPORTS) as [
  Viewport,
  (typeof VIEWPORTS)[Viewport],
][]) {
  const ctx = await newContext(viewport);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/#/connexion`);
  await at(page, '/connexion');
  const field = page.getByLabel(/^(Numéro de t|T)éléphone$/);
  for (const c of PHONE_CASES) {
    await field.click();
    await page.keyboard.press('Control+A');
    await page.evaluate((text) => navigator.clipboard.writeText(text), c.raw);
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(120);
    const value = await field.inputValue();
    const prefix = await page.getByRole('button', { name: /^Pays :/ }).getAttribute('aria-label');
    check(
      `collage ${c.raw} — ${vpName}`,
      value === c.national &&
        prefix?.includes(c.country) === true &&
        prefix.includes(c.dial) &&
        !value.includes(c.dial),
      `champ="${value}", préfixe="${prefix ?? ''}"`,
    );
    if (vpName === 'phone390' && c.raw === '+224600000004')
      await page.screenshot({ path: join(OUT, 'verif-coller-224-390.png'), fullPage: true });
  }
  // 2) Le catalogue de composants n'existe dans aucun espace, même par accès direct.
  await page.evaluate(() => {
    location.hash = '#/catalogue';
  });
  await page.waitForTimeout(400);
  const body = await page.evaluate(() => document.body.innerText);
  check(
    `catalogue absent même par URL directe — ${vpName}`,
    !body.includes('Composants NOCTIS') && !page.url().includes('catalogue'),
    page.url(),
  );
  await ctx.close();
}

// 3) Droits par rôle : la navigation affichée suit la matrice (D47), sans activeur invisible.
const ROLE_NAV: Record<string, { must: string[]; mustNot: string[]; club: string }> = {
  multi: {
    must: ['Accueil', 'Supervision', 'Salle'],
    mustNot: ['Comptoir'],
    club: 'Prestige Club',
  },
  prestigeGerant: {
    must: ['Accueil', 'Comptoir', 'Supervision', 'Salle'],
    mustNot: ['Composants'],
    club: 'Prestige Club',
  },
  prestigeServeur: {
    must: ['Accueil', 'Commandes', 'Argent'],
    mustNot: ['Comptoir', 'Supervision', 'Composants'],
    club: 'Prestige Club',
  },
};
for (const [key, expected] of Object.entries(ROLE_NAV)) {
  const ctx = await newContext(VIEWPORTS.desk1920);
  const page = await ctx.newPage();
  await signIn(page, acc(key), expected.club);
  const links = await page.locator('.nx-sidebar a').allTextContents();
  const navText = links.join(' ');
  check(
    `navigation ${key} — liens autorisés`,
    expected.must.every((label) => navText.includes(label)),
    navText.trim(),
  );
  check(
    `navigation ${key} — liens interdits absents`,
    expected.mustNot.every((label) => !navText.includes(label)),
    navText.trim(),
  );
  await secretsVisible(page, key);

  // 4) Noms longs, montants de plusieurs millions, forte affluence (vitrine Prestige).
  await page.evaluate(() => {
    location.hash = '#/supervision';
  });
  await at(page, '/supervision');
  await page.waitForTimeout(700);
  await noOverflow(page, `${key} supervision 1920`);
  const supervision = await page.evaluate(() => document.body.innerText);
  if (expected.must.includes('Supervision'))
    check(
      `montants visibles en entier — ${key}`,
      /FG/.test(supervision) && !supervision.includes('…'),
      supervision.slice(0, 180).replace(/\s+/g, ' '),
    );
  else
    check(
      `accès refusé à la supervision — ${key}`,
      supervision.includes('Accès refusé') && supervision.includes('« Supervision »'),
      supervision.slice(0, 140).replace(/\s+/g, ' '),
    );
  await page.screenshot({ path: join(OUT, `verif-supervision-${key}-1920.png`), fullPage: true });
  await ctx.close();
}

// 5) Hors ligne puis retour du réseau : une consigne reste sur le téléphone puis part.
{
  const ctx = await newContext(VIEWPORTS.phone390);
  const page = await ctx.newPage();
  await signIn(page, acc('prestigeServeur3'), 'Prestige Club');
  await ctx.setOffline(true);
  await page.evaluate(() => {
    location.hash = '#/memo';
  });
  await at(page, '/memo');
  // Le bandeau « Hors ligne » décale la page : on attend qu'il soit affiché avant d'agir.
  await page.getByText('Vos saisies restent sur ce téléphone').first().waitFor();
  await page.getByLabel('Consigne', { exact: true }).fill('Vérification hors ligne pass B');
  await page.getByRole('button', { name: 'Enregistrer la consigne' }).click();
  try {
    await page.getByText('Vérification hors ligne pass B').first().waitFor({ timeout: 8_000 });
  } catch {
    /* le contrôle ci-dessous précise l'état réel */
  }
  // La capture force un rendu : Chromium sans fenêtre peut différer l'affichage pendant la coupure.
  await page.screenshot({ path: join(OUT, 'verif-hors-ligne-390.png'), fullPage: true });
  const offlineText = await page.evaluate(() => document.body.innerText);
  check(
    'consigne hors ligne conservée sur le téléphone',
    offlineText.includes('Vérification hors ligne pass B') &&
      /Hors ligne|Sur ce téléphone/.test(offlineText),
    offlineText.replace(/\s+/g, ' ').slice(-260),
  );
  await ctx.setOffline(false);
  await page.waitForTimeout(2500);
  const onlineText = await page.evaluate(() => document.body.innerText);
  check(
    'consigne envoyée au retour du réseau',
    /Reçue|Envoyée|Aucun envoi en attente/.test(onlineText),
    onlineText.slice(0, 200).replace(/\s+/g, ' '),
  );
  await page.screenshot({ path: join(OUT, 'verif-reconnexion-390.png'), fullPage: true });
  await ctx.close();
}

// 6) États de chargement/erreur : la coque affiche un bandeau hors ligne et n'affiche pas de secret.
{
  const ctx = await newContext(VIEWPORTS.desk1366);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/#/connexion`);
  await at(page, '/connexion');
  await ctx.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.waitForTimeout(300);
  const text = await page.evaluate(() => document.body.innerText);
  check('état hors ligne explicite', text.includes('Hors ligne'), text.slice(0, 140));
  await page.screenshot({ path: join(OUT, 'verif-etat-hors-ligne-connexion.png'), fullPage: true });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
writeFileSync(
  join(OUT, 'verification.json'),
  JSON.stringify({ when: new Date().toISOString(), results, failed: failed.length }, null, 2),
);
console.info(`\n${String(results.length)} contrôles, ${String(failed.length)} échec(s).`);
if (failed.length) process.exitCode = 1;
