// Refonte Nuit Indigo : captures réelles par rôle (serveur, gérant de comptoir, gérant principal, patron,
// Super Admin) sur ordinateur, tablette et téléphone, avec un établissement en pleine activité
// (pnpm demo:showcase, Prestige Club). Lancé avant puis après la refonte pour la galerie comparative.
// Prérequis : pnpm demo:showcase, API et aperçu web démarrés. Rien n'est publié (D26).
// Usage : node apps/web/scripts/capture-indigo.ts <avant|apres>
import { createHash, X509Certificate } from 'node:crypto';
import { totpAt } from '../../api/src/crypto.ts';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium } = await import('playwright-core');
// « essai [rôle] » : contrôle pendant le développement, hors docs (ex. essai 2 pour le gérant de comptoir).
const PHASE =
  process.argv[2] === 'avant' ? 'avant' : process.argv[2] === 'essai' ? 'essai' : 'apres';
const ONLY = PHASE === 'essai' ? (process.argv[3] ?? '') : '';
const OUT =
  PHASE === 'essai' ? join(ROOT, '.local/indigo-essai') : join(ROOT, 'docs/tests/indigo', PHASE);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const BASE = 'https://127.0.0.1:5180';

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
type Ctx = Awaited<ReturnType<typeof browser.newContext>>;
type Page = Awaited<ReturnType<Ctx['newPage']>>;

const FORMATS = {
  ordinateur: { width: 1440, height: 900 },
  tablette: { width: 1024, height: 768 },
  telephone: { width: 390, height: 844 },
} as const;
type Format = keyof typeof FORMATS;
const shots: { file: string; title: string; role: string; format: string }[] = [];
let currentRole = '';
const jsErrors: string[] = [];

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
  mkdirSync(join(OUT, currentRole), { recursive: true });
  const file = `${currentRole}/${id}-${format}.png`;
  await page.screenshot({ path: join(OUT, file) });
  shots.push({ file, title, role: currentRole, format });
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

async function signInStaff(page: Page, a: Account) {
  await page.goto(`${BASE}/#/connexion`);
  await at(page, '/connexion');
  await page.getByLabel(/^(Numéro de t|T)éléphone$/).fill(a.phone);
  await page.getByLabel('Mot de passe', { exact: true }).fill(a.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForFunction(() => /#\/(2fa|remplacer-session)/.test(location.hash), undefined, {
    timeout: 25_000,
  });
  if (page.url().includes('remplacer-session'))
    await page.getByRole('button', { name: 'Remplacer la session' }).click();
  await at(page, '/2fa');
  await page
    .getByLabel('Code de vérification')
    .fill(totpAt(Buffer.from(a.totpSecret ?? '', 'hex'), Math.floor(Date.now() / 30_000)));
  await page.waitForFunction(
    () => /#\/(plateforme|remplacer-session)/.test(location.hash),
    undefined,
    {
      timeout: 25_000,
    },
  );
  if (page.url().includes('remplacer-session'))
    await page.getByRole('button', { name: 'Remplacer la session' }).click();
  await at(page, '/plateforme');
}

/** Un compte, une session ; chaque écran est capturé dans les trois formats. */
async function role(
  folder: string,
  key: string,
  club: string,
  screens: { id: string; title: string; go: (p: Page) => Promise<void> }[],
) {
  if (!folder.startsWith(ONLY)) return;
  const ctx = await browser.newContext({
    locale: 'fr-FR',
    timezoneId: 'Africa/Conakry',
    reducedMotion: 'reduce',
    viewport: FORMATS.ordinateur,
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => jsErrors.push(`${key} : ${e.message}`));
  currentRole = folder;
  if (key === 'superAdmin') await signInStaff(page, acc(key));
  else await signIn(page, acc(key), club);
  for (const s of screens) {
    for (const format of Object.keys(FORMATS) as Format[]) {
      try {
        await page.setViewportSize(FORMATS[format]);
        await s.go(page);
        await shot(page, s.id, s.title, format);
      } catch (e) {
        console.info(
          `  ✘ ${folder}/${s.id}-${format} : ${(e as Error).message.split('\n')[0] ?? ''}`,
        );
        await page.keyboard.press('Escape').catch(() => undefined);
      }
    }
  }
  await ctx.close();
}
type Go = (p: Page) => Promise<void>;
const open =
  (hash: string): Go =>
  (p) =>
    nav(p, hash);
const firstRow =
  (hash: string, target: string): Go =>
  async (p) => {
    await nav(p, hash);
    await p.locator('.nx-orow').first().click({ timeout: 15_000 });
    await at(p, target);
  };

await role('1-serveur', 'prestigeServeur', 'Prestige Club', [
  { id: '01-accueil', title: 'Serveur · accueil', go: open('/accueil') },
  { id: '02-factures', title: 'Serveur · mes factures', go: open('/commandes') },
  {
    id: '03-facture',
    title: 'Serveur · détail d’une facture',
    go: firstRow('/commandes', '/facture'),
  },
  { id: '04-choix-table', title: 'Serveur · choix de la table', go: open('/commande') },
  {
    id: '04b-commande',
    title: 'Serveur · nouvelle commande (panier)',
    go: async (p) => {
      await nav(p, '/commandes');
      await p.locator('.nx-orow').first().click({ timeout: 15_000 });
      await at(p, '/facture');
      const id = new URL(p.url().replace('#/', '')).searchParams.get('id') ?? '';
      await nav(p, `/commande?tab=${id}`);
      const plus = p.getByRole('button', { name: /^Ajouter un · / });
      await plus.nth(0).click();
      await plus.nth(0).click();
      await plus.nth(1).click();
    },
  },
  { id: '05-argent', title: 'Serveur · argent détenu', go: open('/argent') },
  { id: '06-envois', title: 'Serveur · envois', go: open('/envois') },
]);
await role('2-gerant-comptoir', 'prestigeGerant2', 'Prestige Club', [
  { id: '01-comptoir', title: 'Gérant · mon comptoir', go: open('/comptoir?f=board') },
  { id: '02-a-remettre', title: 'Gérant · à remettre', go: open('/comptoir?f=all') },
  { id: '03-remises-argent', title: 'Gérant · remises d’argent', go: open('/comptoir?f=money') },
  { id: '04-vente-directe', title: 'Gérant · vente directe', go: open('/comptoir/vente') },
  { id: '05-accords', title: 'Gérant · accords', go: open('/accords') },
]);
await role('3-gerant-principal', 'prestigeGerant', 'Prestige Club', [
  { id: '01-comptoir', title: 'Gérant principal · mon comptoir', go: open('/comptoir?f=board') },
  { id: '02-supervision', title: 'Gérant principal · supervision', go: open('/supervision') },
  { id: '03-salle', title: 'Gérant principal · espaces et tables', go: open('/salle') },
  { id: '04-equipe', title: 'Gérant principal · équipe', go: open('/equipe') },
  { id: '05-catalogue', title: 'Gérant principal · catalogue', go: open('/reglages') },
]);
await role('4-patron', 'multi', 'Prestige Club', [
  { id: '01-accueil', title: 'Patron · accueil', go: open('/accueil') },
  { id: '02-supervision', title: 'Patron · synthèse de soirée', go: open('/supervision') },
  { id: '03-salle', title: 'Patron · salle', go: open('/salle') },
  { id: '04-equipe', title: 'Patron · équipe', go: open('/equipe') },
  { id: '05-accords', title: 'Patron · accords', go: open('/accords') },
]);
await role('5-super-admin', 'superAdmin', '', [
  { id: '01-plateforme', title: 'Super Admin · clubs et abonnements', go: open('/plateforme') },
  {
    id: '02-catalogue',
    title: 'Super Admin · catalogue central',
    go: open('/plateforme/catalogue'),
  },
  { id: '04-pays', title: 'Super Admin · configuration par pays', go: open('/plateforme/pays') },
  { id: '03-securite', title: 'Super Admin · sécurité', go: open('/plateforme/securite') },
]);

await browser.close();
writeFileSync(
  join(OUT, 'captures.json'),
  JSON.stringify({ phase: PHASE, when: new Date().toISOString(), shots }, null, 2),
);
console.info(
  `\n${String(shots.length)} captures ; erreurs JavaScript : ${String(jsErrors.length)}`,
);
if (jsErrors.length) console.info(jsErrors.join('\n'));
