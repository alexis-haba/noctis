// Étape 0.3 — essai automatisé de bout en bout de la preuve hors ligne (Chromium réel, HTTPS local).
// Scénario : chargement → serveur injoignable → saisies → arrêt BRUTAL du navigateur → réouverture
// sans réseau → données présentes → retour du serveur → envoi → réponse coupée → renvois → conflit.
// Usage : pnpm test:e2e (après pnpm build). Sortie : rapport console + .local/reports/0.3-e2e.json
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const LAB = resolve(HERE, '..');
const ROOT = resolve(LAB, '../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium } = await import('playwright-core');

const PORT = 5191; // port de test distinct du port d'usage (5190)
const URL_ = `https://localhost:${PORT}/`;
const work = mkdtempSync(join(tmpdir(), 'noctis-e2e-'));
const dataFile = join(work, 'ops.json');
const profile = join(work, 'profile');
const steps: { step: string; ok: boolean; detail: string; ms: number }[] = [];
let t0 = performance.now();

function check(step: string, ok: boolean, detail = '') {
  const ms = Math.round(performance.now() - t0);
  steps.push({ step, ok, detail, ms });
  console.info(`${ok ? '✓' : '✗'} ${step}${detail ? ` — ${detail}` : ''} (${ms} ms)`);
  t0 = performance.now();
  if (!ok) throw new Error(`Échec : ${step}`);
}

// --- Serveur du labo ---------------------------------------------------------------------------
let server: ChildProcess | null = null;
async function startServer() {
  server = spawn(
    process.execPath,
    ['server/serve.ts', '--port', String(PORT), '--data', dataFile, '--allow-reset'],
    {
      cwd: LAB,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  await new Promise<void>((ok, ko) => {
    const timer = setTimeout(() => ko(new Error('serveur non démarré')), 20000);
    server?.stdout?.on('data', (d: Buffer) => {
      if (d.toString().includes('prêt')) {
        clearTimeout(timer);
        ok();
      }
    });
  });
}
function stopServer() {
  if (server?.pid)
    spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  server = null;
}
type Summary = { count: number; duplicatesRefused: number; conflictsRefused: number };
/** Lecture du résumé serveur, en vérifiant le certificat avec l'autorité de développement NOCTIS. */
function summary(): Promise<Summary> {
  return new Promise((ok, ko) => {
    httpsGet(
      `${URL_}api/summary`,
      { ca: readFileSync(join(ROOT, '.local/certs/noctis-dev-ca.crt')) },
      (res) => {
        let body = '';
        res.on('data', (c: Buffer) => (body += c.toString()));
        res.on('end', () => ok(JSON.parse(body) as Summary));
      },
    ).on('error', ko);
  });
}

// --- Navigateur Chromium lancé « à la main » pour pouvoir le tuer brutalement ------------------
// Le certificat du serveur est accepté par son empreinte de clé (SPKI), sans toucher au magasin de Windows.
const certPem = readFileSync(join(ROOT, '.local/certs/server.crt'), 'utf8');
const spki = createHash('sha256')
  .update(new X509Certificate(certPem).publicKey.export({ type: 'spki', format: 'der' }))
  .digest('base64');

let browserProc: ChildProcess | null = null;
async function launchBrowser() {
  const port = 9300 + Math.floor(Math.random() * 500);
  browserProc = spawn(
    chromium.executablePath(),
    [
      '--headless=new',
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${port}`,
      `--ignore-certificate-errors-spki-list=${spki}`,
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  for (let i = 0; i < 100; i++) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const ctx = browser.contexts()[0];
      if (!ctx) throw new Error('pas de contexte');
      return { browser, page: ctx.pages()[0] ?? (await ctx.newPage()) };
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error('Chromium injoignable');
}
function killBrowserBrutally() {
  if (browserProc?.pid)
    spawnSync('taskkill', ['/PID', String(browserProc.pid), '/T', '/F'], { stdio: 'ignore' });
  browserProc = null;
}

const states = (page: Page) =>
  page.$$eval('#ops li', (lis) => lis.map((li) => (li as HTMLElement).dataset['state'] ?? '?'));
async function waitStates(page: Page, predicate: (s: string[]) => boolean, timeout = 15000) {
  const end = Date.now() + timeout;
  let s: string[] = [];
  while (Date.now() < end) {
    s = await states(page);
    if (predicate(s)) return s;
    await page.waitForTimeout(200);
  }
  return s;
}

// --- Scénario ----------------------------------------------------------------------------------
try {
  if (!existsSync(join(LAB, 'dist/index.html')))
    throw new Error('Lancer pnpm build avant pnpm test:e2e');
  await startServer();
  check('Serveur HTTPS local démarré', true, URL_);

  let { page } = await launchBrowser();
  await page.goto(URL_);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  check('PWA chargée, service worker actif et contrôlant la page', controlled);
  const persisted = await page.evaluate(async () => navigator.storage.persist());
  check(
    'Stockage persistant demandé',
    true,
    persisted ? 'accordé' : 'non accordé (normal en mode sans interface)',
  );

  stopServer();
  await page.reload();
  const title = await page.title();
  check('Serveur coupé : la PWA se recharge depuis le cache', title.includes('NOCTIS'), title);

  for (let i = 0; i < 3; i++) await page.click('#add');
  let s = await waitStates(page, (x) => x.length === 3);
  await page.waitForTimeout(500); // laisser échouer la tentative d'envoi automatique
  s = await states(page);
  check(
    '3 opérations saisies sans serveur, gardées sur le téléphone',
    s.length === 3 && s.every((x) => x === 'local' || x === 'sent'),
    s.join(', '),
  );

  killBrowserBrutally();
  check('Navigateur tué brutalement (taskkill /F)', true);

  ({ page } = await launchBrowser());
  await page.goto(URL_);
  s = await waitStates(page, (x) => x.length === 3);
  check(
    'Réouverture sans serveur : les 3 opérations sont toujours là',
    s.length === 3,
    s.join(', '),
  );

  await startServer();
  await page.click('#sync');
  s = await waitStates(page, (x) => x.length === 3 && x.every((y) => y === 'received'));
  let sum = await summary();
  check(
    'Retour du serveur : envoi, 3 opérations reçues, 3 sur le serveur',
    s.every((y) => y === 'received') && sum.count === 3,
    `serveur : ${sum.count}`,
  );

  await page.click('#lost');
  s = await waitStates(page, (x) => x.length === 4 && x[0] === 'sent');
  sum = await summary();
  check(
    'Réponse coupée après validation : opération « Envoyée », déjà enregistrée par le serveur',
    s[0] === 'sent' && sum.count === 4,
    `serveur : ${sum.count}`,
  );

  await page.click('#sync');
  s = await waitStates(page, (x) => x.every((y) => y === 'received'));
  sum = await summary();
  check(
    'Nouvel envoi après réponse coupée : reçue, aucun second effet',
    s.every((y) => y === 'received') && sum.count === 4,
    `serveur : ${sum.count}, doublons refusés : ${sum.duplicatesRefused}`,
  );

  const before = sum.duplicatesRefused;
  await page.click('#dup');
  await page.waitForFunction(() =>
    document.getElementById('trial')?.textContent?.includes('envoi 3'),
  );
  sum = await summary();
  check(
    'Même opération envoyée 3 fois en parallèle : aucun effet supplémentaire',
    sum.count === 4 && sum.duplicatesRefused === before + 3,
    `serveur : ${sum.count}`,
  );

  await page.click('#conflict');
  await page.waitForFunction(() =>
    document.getElementById('trial')?.textContent?.includes('conflict'),
  );
  sum = await summary();
  check(
    'Même identifiant avec un montant modifié : refusé',
    sum.count === 4 && sum.conflictsRefused === 1,
    `conflits : ${sum.conflictsRefused}`,
  );

  const caps = await page.$$eval('#caps tr', (trs) =>
    Object.fromEntries(
      trs.map((tr) => [
        tr.querySelector('th')?.textContent ?? '',
        tr.querySelector('td')?.textContent ?? '',
      ]),
    ),
  );
  check('Capacités relevées', Object.keys(caps).length > 10);
  mkdirSync(join(ROOT, '.local/reports'), { recursive: true });
  writeFileSync(
    join(ROOT, '.local/reports/0.3-e2e.json'),
    JSON.stringify({ date: new Date().toISOString(), steps, caps }, null, 2),
  );
  console.info(`\nRÉUSSITE : ${steps.length} étapes. Rapport : .local/reports/0.3-e2e.json`);
} catch (e) {
  console.error(`\nÉCHEC : ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  killBrowserBrutally();
  stopServer();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {
    /* profil encore verrouillé par Windows : nettoyé par le système */
  }
}
