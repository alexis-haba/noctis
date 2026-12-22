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
// « audit [rôle] » : huit largeurs, montants portés à plusieurs milliards, défauts relevés automatiquement.
// « apres2 » : galerie des corrections (deuxième passe).
const ARG = process.argv[2] ?? 'apres';
const PHASE = ['avant', 'essai', 'audit', 'apres2'].includes(ARG) ? ARG : 'apres';
const ONLY = PHASE === 'essai' || PHASE === 'audit' ? (process.argv[3] ?? '') : '';
const OUT =
  PHASE === 'essai'
    ? join(ROOT, '.local/indigo-essai')
    : PHASE === 'audit'
      ? join(ROOT, 'docs/tests/indigo/audit')
      : join(ROOT, 'docs/tests/indigo', PHASE);
const AUDIT_WIDTHS = [320, 390, 430, 768, 1024, 1366, 1440, 1920];
const problems: { screen: string; width: number; issues: string[] }[] = [];

/** Montants gonflés (9 876 543 210 FG) puis relevé : débordement de page, texte tronqué, action hors écran. */
async function audit(page: Page, screen: string, width: number) {
  await settle(page);
  const issues = await page.evaluate(() => {
    const big = '9\u202f876\u202f543\u202f210\u00a0FG'; // format réel : espaces insécables
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const t of nodes)
      if (/\d[\d\s\u202f\u00a0]*\s?FG/.test(t.data))
        t.data = t.data.replace(/-?\d[\d\s\u202f\u00a0]*\s?FG/g, big);
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1)
      out.push(
        `page plus large que l'écran (${String(document.documentElement.scrollWidth)} > ${String(vw)})`,
      );
    const label = (e: Element) =>
      `${e.tagName.toLowerCase()}.${[...e.classList].slice(0, 2).join('.')} « ${e.textContent.trim().slice(0, 40)} » dans ${e.parentElement?.className.split(' ')[0] ?? ''}`;
    const seen = new Set<string>();
    for (const e of document.querySelectorAll<HTMLElement>(
      'button, a, .nx-num, .nx-stat__value, .nx-badge, .nx-chips button, h1, h2, h3, th, td',
    )) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const st = getComputedStyle(e);
      if (st.visibility === 'hidden') continue;
      // Débordement horizontal d'un défileur volontaire (rangées d'onglets) : toléré.
      const scroller = e.closest('.nx-chips, .nx-table-wrap, [data-scroll]');
      let msg = '';
      if (!scroller && (r.right > vw + 1 || r.left < -1)) msg = 'hors écran';
      else if (
        e.scrollWidth > e.clientWidth + 1 &&
        st.overflow !== 'visible' &&
        st.textOverflow === 'ellipsis'
      )
        msg = 'texte coupé (points de suspension)';
      else if (e.scrollWidth > e.clientWidth + 2 && !scroller && st.overflowX === 'hidden')
        msg = 'texte rogné';
      if (msg) {
        const k = `${msg} ${label(e)}`;
        if (!seen.has(k)) {
          seen.add(k);
          out.push(k);
        }
      }
    }
    return out.slice(0, 12);
  });
  if (issues.length) {
    problems.push({ screen, width, issues });
    mkdirSync(join(OUT, currentRole), { recursive: true });
    await page.screenshot({ path: join(OUT, currentRole, `${screen}-${String(width)}.png`) });
    console.info(`  ⚠ ${currentRole}/${screen} @${String(width)} : ${issues.join(' | ')}`);
  }
}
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
  if (PHASE === 'audit') {
    for (const s of screens)
      for (const w of AUDIT_WIDTHS) {
        try {
          await page.setViewportSize({ width: w, height: w < 800 ? 844 : 900 });
          await s.go(page);
          await audit(page, s.id, w);
        } catch (e) {
          console.info(
            `  ✘ ${folder}/${s.id}@${String(w)} : ${(e as Error).message.split('\n')[0] ?? ''}`,
          );
          await page.keyboard.press('Escape').catch(() => undefined);
        }
      }
    await ctx.close();
    return;
  }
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
  { id: '06-stock', title: 'Gérant · stock du comptoir (planche 08)', go: open('/comptoir/stock') },
]);
await role('3-gerant-principal', 'prestigeGerant', 'Prestige Club', [
  { id: '01-comptoir', title: 'Gérant principal · mon comptoir', go: open('/comptoir?f=board') },
  { id: '02-supervision', title: 'Gérant principal · supervision', go: open('/supervision') },
  { id: '03-salle', title: 'Gérant principal · espaces et tables', go: open('/salle') },
  { id: '04-equipe', title: 'Gérant principal · équipe', go: open('/equipe') },
  { id: '05-catalogue', title: 'Gérant principal · catalogue', go: open('/reglages') },
  {
    id: '06-stock',
    title: 'Gérant principal · stock du comptoir (planche 08)',
    go: open('/comptoir/stock'),
  },
  {
    id: '07-releve',
    title: 'Gérant principal · relève (planche 09)',
    go: open('/comptoir/releve'),
  },
  { id: '08-cloture', title: 'Gérant principal · clôture (planche 10)', go: open('/cloture') },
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
  {
    id: '05-sous-categories',
    title: 'Super Admin · sous-catégories (D73)',
    go: async (p) => {
      await nav(p, '/plateforme/catalogue');
      await p
        .locator('.nx-catlist li')
        .filter({ hasText: 'Vins' })
        .getByRole('button', { name: /^Sous-catégories/ })
        .first()
        .click({ timeout: 15_000 });
    },
  },
]);

await browser.close();
if (PHASE === 'audit') {
  writeFileSync(join(OUT, 'audit.json'), `${JSON.stringify(problems, null, 2)}\n`);
  console.info(`\nAudit : ${String(problems.length)} écran(s) × largeur avec défaut.`);
}
writeFileSync(
  join(OUT, 'captures.json'),
  JSON.stringify({ phase: PHASE, when: new Date().toISOString(), shots }, null, 2),
);
console.info(
  `\n${String(shots.length)} captures ; erreurs JavaScript : ${String(jsErrors.length)}`,
);
if (jsErrors.length) console.info(jsErrors.join('\n'));
