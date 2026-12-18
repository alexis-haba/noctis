// Captures des écrans du Lot 1 sur cinq résolutions (ordinateur, tablette, téléphone), avec les données de la vitrine
// (pnpm demo:showcase, Prestige Club) et un écran sans données (Le Baobab, soirée non ouverte).
// Prérequis : pnpm demo:showcase, pnpm api:start, pnpm demo:web. Rien n'est publié (D26).
// Usage : node apps/web/scripts/capture-views.ts [dossier de sortie]
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium } = await import('playwright-core');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot1/vues'));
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

const FORMATS = {
  bureau1920: { width: 1920, height: 1080 },
  bureau1366: { width: 1366, height: 768 },
  tablette1024: { width: 1024, height: 768 },
  telephone390: { width: 390, height: 844 },
  telephone320: { width: 320, height: 568 },
} as const;
type Format = keyof typeof FORMATS;
const shots: { file: string; title: string }[] = [];
const jsErrors: string[] = [];
let n = 0;

async function settle(page: Page) {
  await page.waitForFunction(() => document.querySelectorAll('.nx-toast').length === 0, undefined, {
    timeout: 10_000,
  });
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), undefined, {
    timeout: 15_000,
  });
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(500);
}
async function shot(page: Page, id: string, title: string, format: Format) {
  await settle(page);
  const text = await page.evaluate(() => document.body.innerText);
  for (const s of SECRETS) if (text.includes(s)) throw new Error(`Secret visible sur ${id}`);
  const file = `V-${id}-${format}.png`;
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
const PIN = '582914';
async function signIn(page: Page, a: Account, club: string) {
  await page.goto(`${BASE}/#/connexion`);
  await at(page, '/connexion');
  await page.getByLabel('Téléphone', { exact: true }).fill(a.phone);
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

/** Un compte, une session ; chaque écran est capturé dans les trois formats. */
async function role(
  key: string,
  club: string,
  screens: { id: string; title: string; go: (p: Page) => Promise<void> }[],
) {
  const ctx = await browser.newContext({
    locale: 'fr-FR',
    timezoneId: 'Africa/Conakry',
    reducedMotion: 'reduce',
    viewport: FORMATS.bureau1920,
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => jsErrors.push(`${key} : ${e.message}`));
  await signIn(page, acc(key), club);
  for (const s of screens) {
    for (const format of Object.keys(FORMATS) as Format[]) {
      await page.setViewportSize(FORMATS[format]);
      await s.go(page);
      await shot(page, s.id, s.title, format);
    }
  }
  await ctx.close();
}
const num = () => String(++n).padStart(2, '0');

// Connexion : numéro collé avec son indicatif, puis liste des pays.
{
  const ctx = await browser.newContext({ locale: 'fr-FR', viewport: FORMATS.bureau1920 });
  const page = await ctx.newPage();
  const id1 = num();
  const id2 = num();
  for (const format of Object.keys(FORMATS) as Format[]) {
    await page.setViewportSize(FORMATS[format]);
    await page.goto(`${BASE}/#/connexion`);
    await at(page, '/connexion');
    const field = page.getByLabel('Téléphone', { exact: true });
    // Saisie d'un numéro complet avec indicatif, comme un collage ou un remplissage automatique.
    await field.fill('+224 600 00 00 04');
    await shot(
      page,
      `${id1}-connexion-numero-colle`,
      'Connexion : +224 collé, séparé automatiquement',
      format,
    );
    await page.getByRole('button', { name: /^Pays :/ }).click();
    await page.getByLabel('Rechercher un pays, un indicatif ou un code').fill('sén');
    await shot(page, `${id2}-connexion-choix-pays`, 'Connexion : recherche du pays', format);
    await page.keyboard.press('Escape');
  }
  await ctx.close();
}

const ids = Array.from({ length: 20 }, () => num());
const I = (i: number) => ids[i] ?? '99';

await role('multi', 'Prestige Club', [
  { id: `${I(0)}-patron-accueil`, title: 'Patronne : accueil', go: (p) => nav(p, '/accueil') },
  {
    id: `${I(1)}-patron-supervision`,
    title: 'Patronne : supervision de la soirée',
    go: (p) => nav(p, '/supervision'),
  },
  {
    id: `${I(2)}-patron-salle`,
    title: 'Patronne : salle, une table VIP',
    go: async (p) => {
      await nav(p, '/salle');
      await p
        .getByRole('button', { name: /^Table T7 VIP/ })
        .first()
        .click();
    },
  },
]);
await role('prestigeGerant', 'Prestige Club', [
  {
    id: `${I(3)}-gerant-comptoir`,
    title: 'Gérant : comptoir, commandes nouvelles',
    go: (p) => nav(p, '/comptoir?f=new'),
  },
  {
    id: `${I(4)}-gerant-comptoir-toutes`,
    title: 'Gérant : comptoir, toutes les commandes',
    go: (p) => nav(p, '/comptoir?f=all'),
  },
  {
    id: `${I(5)}-gerant-remises-argent`,
    title: 'Gérant : remises d’argent',
    go: (p) => nav(p, '/comptoir?f=money'),
  },
  {
    id: `${I(6)}-gerant-vente-directe`,
    title: 'Gérant : vente directe',
    go: (p) => nav(p, '/comptoir/vente'),
  },
]);
await role('prestigeServeur', 'Prestige Club', [
  { id: `${I(7)}-serveur-accueil`, title: 'Serveur : accueil', go: (p) => nav(p, '/accueil') },
  {
    id: `${I(8)}-serveur-commandes`,
    title: 'Serveur : mes factures',
    go: (p) => nav(p, '/commandes'),
  },
  {
    id: `${I(9)}-serveur-facture`,
    title: 'Serveur : détail d’une facture',
    go: async (p) => {
      await nav(p, '/commandes');
      await p.locator('.nx-orow').first().click();
      await at(p, '/facture');
    },
  },
  { id: `${I(10)}-serveur-argent`, title: 'Serveur : argent', go: (p) => nav(p, '/argent') },
  {
    id: `${I(11)}-serveur-nouvelle-commande`,
    title: 'Serveur : choix de la table',
    go: (p) => nav(p, '/commande'),
  },
]);
await role('serveur2', 'Le Baobab', [
  {
    id: `${I(12)}-vide-accueil`,
    title: 'Écran sans données : accueil sans soirée',
    go: (p) => nav(p, '/accueil'),
  },
  {
    id: `${I(13)}-vide-commandes`,
    title: 'Écran sans données : aucune facture',
    go: (p) => nav(p, '/commandes'),
  },
]);

await browser.close();
writeFileSync(
  join(OUT, 'scenario-vues.json'),
  JSON.stringify({ when: new Date().toISOString(), shots }, null, 2),
);
console.info(
  `\n${String(shots.length)} captures ; erreurs JavaScript : ${String(jsErrors.length)}`,
);
if (jsErrors.length) console.info(jsErrors.join('\n'));
