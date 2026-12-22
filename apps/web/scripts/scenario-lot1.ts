// Lot 1 — les 12 scénarios de la première démonstration, joués dans l'application réelle (Chromium),
// sur l'API locale et la base de développement, club Le Baobab :
//   deux serveurs sur leur téléphone, le gérant principal sur grand écran (puis au format téléphone, D47),
//   le patron sur grand écran et au format téléphone.
//
//  1. Le serveur désigné (mission d'ouverture) ouvre la soirée.
//  2. Le gérant principal rejoint la soirée et ouvre sa caisse.
//  3. Le serveur 1 choisit la table VIP T7 et commande 4 Skol (tarif VIP).
//  4. Le gérant reçoit, accepte et remet.
//  5. Le serveur 2 commande sur la même table (table occupée, toujours disponible).
//  6. Deux clients de la table ont chacun leur facture (titulaires différents).
//  7. Un client debout commande directement au gérant (vente directe).
//  8. Le client du serveur 2 règle directement au comptoir.
//  9. Le client du serveur 1 paie son serveur, qui remet l'argent au gérant.
// 10. Le gérant compte la remise : écart, à examiner (rien n'est corrigé).
// 11. Une ligne acceptée est annulée : demande du serveur, validation du gérant qui l'a acceptée.
// 12. Coupure Internet : une commande part par QR (code de secours affiché), puis la synchronisation
//     n'enregistre qu'une commande.
//
// Prérequis : pnpm demo:setup (soirée remise à zéro, mission d'ouverture), pnpm api:start, pnpm demo:web.
// Usage : node apps/web/scripts/scenario-lot1.ts [dossier de sortie]
import { adminUrl, buildFixtures, createPool } from '@noctis/db';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium, devices } = await import('playwright-core');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot1/captures'));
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
const base = { locale: 'fr-FR', timezoneId: 'Africa/Conakry', reducedMotion: 'reduce' as const };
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
const T = 25_000;

async function shot(page: Page, file: string, title: string, fullPage = true) {
  await page.waitForFunction(() => document.querySelectorAll('.nx-toast').length === 0, undefined, {
    timeout: 10_000,
  });
  if (fullPage)
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
  await page.waitForTimeout(400);
  const visible = await page.evaluate(() => document.body.innerText);
  for (const s of SECRETS)
    if (visible.includes(s)) throw new Error(`Secret visible sur ${file} : capture refusée`);
  await page.screenshot({ path: join(OUT, `${file}.png`), fullPage });
  shots.push({ file: `${file}.png`, title });
  console.info(`  ✓ ${file} — ${title}`);
}
async function at(page: Page, hash: string): Promise<void> {
  try {
    await page.waitForFunction((h) => location.hash.startsWith(`#${h}`), hash, { timeout: T });
  } catch (e) {
    const text = (await page.evaluate(() => document.body.innerText)).slice(0, 600);
    throw new Error(`Attendu #${hash}, obtenu ${page.url()}\n${text}`, { cause: e });
  }
}
async function open(page: Page, hash: string) {
  await page.goto(`${BASE}/#${hash}`);
  await at(page, hash);
}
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
async function signIn(page: Page, a: Account) {
  await open(page, '/connexion');
  await page.getByLabel(/^(Numéro de t|T)éléphone$/).fill(a.phone.replace('+224', ''));
  await page.getByLabel('Mot de passe', { exact: true }).fill(a.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForFunction(
    () => /#\/(remplacer-session|pin\/creer|accueil)/.test(location.hash),
    undefined,
    { timeout: T },
  );
  if (page.url().includes('remplacer-session'))
    await page.getByRole('button', { name: 'Remplacer la session' }).click();
  await at(page, '/pin/creer');
  await page.keyboard.type(PIN);
  await page.getByText('Confirmez votre code PIN').waitFor();
  await page.keyboard.type(PIN);
  await page.waitForFunction(() => /#\/(club|accueil)/.test(location.hash), undefined, {
    timeout: T,
  });
  if (page.url().includes('#/club')) await page.getByText('Le Baobab').click();
  await at(page, '/accueil');
}
const dialog = (p: Page) => p.locator('dialog[open]');
const chip = (p: Page, label: string) =>
  p
    .getByRole('group', { name: 'Filtrer les commandes' })
    .getByRole('button')
    .filter({ hasText: new RegExp(`^${label}\\d*$`) });
const row = (p: Page, ...texts: string[]) => {
  let l = p.locator('.nx-orow');
  for (const t of texts) l = l.filter({ hasText: t });
  return l.first();
};
async function addItems(p: Page, name: string, n: number) {
  for (let i = 0; i < n; i++)
    await p
      .getByRole('button', { name: `Ajouter un · ${name}` })
      .first()
      .click();
}
const paramOf = (p: Page, k: string) =>
  new URLSearchParams(p.url().split('?')[1] ?? '').get(k) ?? '';

// ------------------------------------------------------------------ appareils
const phone = { ...base, ...devices['Pixel 7'], deviceScaleFactor: 2 };
const desk = { ...base, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
const cW1 = await browser.newContext(phone);
const cW2 = await browser.newContext(phone);
const cGP = await browser.newContext(desk);
const cBoss = await browser.newContext(desk);
const w1 = await cW1.newPage();
const w2 = await cW2.newPage();
const gp = await cGP.newPage();
const boss = await cBoss.newPage();
const jsErrors: string[] = [];
for (const [n, p] of [
  ['serveur 1', w1],
  ['serveur 2', w2],
  ['gérant', gp],
  ['patron', boss],
] as const)
  p.on('pageerror', (e) => jsErrors.push(`${n} : ${e.message}`));

const db = createPool(adminUrl('dev'), 1);
const one = async <R extends object>(text: string, params: unknown[] = []) =>
  (await db.query<R & Record<string, unknown>>(text, params)).rows[0];
/** Attend qu'une lecture satisfasse la condition (les envois partent en arrière-plan). */
async function until<R>(get: () => Promise<R>, ok: (r: R) => boolean): Promise<R> {
  let r = await get();
  for (let i = 0; i < 40 && !ok(r); i++) {
    await new Promise((res) => setTimeout(res, 500));
    r = await get();
  }
  return r;
}
const club = await one<{ id: string }>("SELECT id FROM platform.club WHERE name = 'Le Baobab'");
const clubId = club?.id ?? '';

try {
  await signIn(w1, acc('serveur'));
  await signIn(w2, acc('serveur2'));
  await signIn(gp, acc('gerant'));
  await signIn(boss, acc('patron'));
  log('Quatre appareils connectés : deux téléphones de serveurs, grand écran du gérant, patron');
  await w1.getByText('Désigné pour cette soirée').first().waitFor({ timeout: T });
  await shot(w1, 'L1-00-serveur-accueil-sans-soiree', 'Serveur désigné : accueil avant la soirée');

  // 1. Ouverture par le serveur désigné.
  await nav(w1, '/soiree/ouvrir');
  await w1.getByText('Désigné pour cette soirée').waitFor({ timeout: T });
  await shot(w1, 'L1-01a-ouvrir-la-soiree', 'Ouvrir la soirée : serveur désigné (maquette 093)');
  await w1.getByRole('button', { name: 'Ouvrir la soirée' }).click();
  await at(w1, '/accueil');
  const night = await (async () => {
    for (let i = 0; i < 40; i++) {
      const n = await one<{ id: string; opening_mode: string }>(
        "SELECT id, opening_mode FROM club.night WHERE club_id = $1 AND status = 'operating'",
        [clubId],
      );
      if (n) return n;
      await w1.waitForTimeout(500);
    }
    throw new Error('Soirée non ouverte');
  })();
  check(night.opening_mode === 'designated_waiter', '1. Soirée ouverte par le serveur désigné');
  await shot(w1, 'L1-01b-serveur-soiree-ouverte', 'Soirée ouverte : accueil du serveur');

  // 2. Le gérant rejoint la soirée et ouvre sa caisse.
  await gp.getByRole('button', { name: /^Ouvrir ma caisse/ }).waitFor({ timeout: T });
  await shot(
    gp,
    'L1-02a-gerant-rejoint-la-soiree',
    'Gérant : la soirée est ouverte, caisse à ouvrir',
  );
  await gp.getByRole('button', { name: /^Ouvrir ma caisse/ }).click();
  await gp.getByRole('button', { name: 'Aller au comptoir' }).waitFor({ timeout: T });
  check(true, '2. Le gérant a rejoint la soirée et ouvert sa caisse');
  await shot(gp, 'L1-02b-gerant-caisse-ouverte', 'Gérant : caisse ouverte');

  // 3. Serveur 1 : table VIP T7, 4 Skol.
  await nav(w1, '/commande');
  await w1.getByRole('button', { name: /^Table T7 VIP, libre/ }).click();
  await shot(w1, 'L1-03a-table-vip-libre', 'Serveur 1 : table VIP T7 libre');
  await w1
    .getByLabel('Nouvelle facture · repère du client (facultatif)')
    .fill('Client en chemise blanche');
  await w1.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click();
  await addItems(w1, 'Skol 65 cl', 4);
  await shot(w1, 'L1-03b-panier-tarif-vip', 'Serveur 1 : 4 Skol au tarif VIP', false);
  await w1.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(w1, '/facture');
  const tabA = paramOf(w1, 'id');
  await w1.getByText('Reçue · en attente du comptoir').first().waitFor({ timeout: T });
  await shot(w1, 'L1-03c-commande-recue', 'Serveur 1 : commande reçue, en attente du comptoir');
  const lineA = await until(
    () =>
      one<{ unit_price_fg: string | number }>(
        'SELECT unit_price_fg FROM club.order_line WHERE club_id = $1 AND tab_id = $2',
        [clubId, tabA],
      ),
    (r) => Number(r?.unit_price_fg) === 20_000,
  );
  check(Number(lineA?.unit_price_fg) === 20_000, '3. Prix VIP figé sur la ligne (Skol 20 000 FG)');

  // 4. Le gérant reçoit, accepte et remet.
  await nav(gp, '/comptoir');
  await row(gp, 'T7 · VIP', 'Nouvelle').click();
  await shot(
    gp,
    'L1-04a-comptoir-nouvelle-commande',
    'Comptoir : nouvelle commande (maquette 096)',
  );
  await gp.getByRole('button', { name: 'Accepter la commande' }).click();
  await gp.getByRole('button', { name: /^Remettre (les )?\d+/ }).waitFor({ timeout: T });
  await shot(gp, 'L1-04b-comptoir-a-remettre', 'Comptoir : commande acceptée, à remettre');
  await gp.getByRole('button', { name: /^Remettre (les )?\d+/ }).click();
  await gp
    .getByRole('button', { name: /^Remettre (les )?\d+/ })
    .waitFor({ state: 'detached', timeout: T });
  await w1.getByText('Remise', { exact: true }).first().waitFor({ timeout: T });
  check(true, '4. Commande acceptée puis remise ; le serveur voit « Remise »');
  await shot(w1, 'L1-04c-serveur-commande-remise', 'Serveur 1 : boissons remises, reste dû');

  // 5. Serveur 2 : même table, sa propre facture.
  await nav(w2, '/commande');
  await w2.getByRole('button', { name: /^Table T7 VIP, occupée/ }).click();
  await w2.getByText('Facture d’un collègue').first().waitFor();
  await shot(w2, 'L1-05a-table-occupee-collegue', 'Serveur 2 : T7 occupée, facture d’un collègue');
  await w2
    .getByLabel('Nouvelle facture · repère du client (facultatif)')
    .fill('Cliente en robe rouge');
  await w2.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click();
  await addItems(w2, 'Red Bull 25 cl', 2);
  await w2.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(w2, '/facture');
  const tabB = paramOf(w2, 'id');
  await w2.getByText('Reçue · en attente du comptoir').first().waitFor({ timeout: T });
  await chip(gp, 'Nouvelles').click();
  await row(gp, 'T7 · VIP', 'Nouvelle').click();
  await gp.getByRole('button', { name: 'Accepter la commande' }).click();
  await gp.getByRole('button', { name: /^Remettre (les )?\d+/ }).click();
  await gp
    .getByRole('button', { name: /^Remettre (les )?\d+/ })
    .waitFor({ state: 'detached', timeout: T });
  await w2.getByText('Remise', { exact: true }).first().waitFor({ timeout: T });
  check(true, '5. Deuxième serveur servi sur la même table');

  // 6. Deux factures distinctes sur T7.
  const tabs = await until(
    () =>
      one<{ n: number; holders: number }>(
        `SELECT count(*)::int AS n, count(DISTINCT holder_member_id)::int AS holders
     FROM club.tab t JOIN club.venue_table d ON d.club_id = t.club_id AND d.id = t.table_id
    WHERE t.club_id = $1 AND t.night_id = $2 AND d.label = 'T7' AND t.status = 'open'`,
        [clubId, night.id],
      ),
    (r) => r?.n === 2,
  );
  check(tabs?.n === 2 && tabs.holders === 2, '6. T7 porte deux factures, de deux titulaires');
  await nav(w1, '/salle');
  await w1.getByRole('button', { name: /^Table T7 VIP, occupée, 2 factures/ }).click();
  await shot(
    w1,
    'L1-06-salle-t7-deux-factures',
    'Salle : T7 occupée, deux factures (maquette 088)',
  );

  // 7. Client debout : vente directe au comptoir.
  await nav(gp, '/comptoir/vente');
  await addItems(gp, 'Eau minérale 50 cl', 2);
  await addItems(gp, 'Coca-Cola 33 cl', 1);
  await shot(gp, 'L1-07a-vente-directe', 'Vente directe : client debout (maquette 099)');
  // Indigo-03 : « Encaisser et remettre » directement depuis le panier permanent (une opération).
  await gp.getByRole('button', { name: /^Encaisser et remettre/ }).click();
  const direct = await until(
    () =>
      one<{ n: number }>(
        "SELECT count(*)::int AS n FROM club.service_order WHERE club_id = $1 AND night_id = $2 AND kind = 'direct'",
        [clubId, night.id],
      ),
    (r) => r?.n === 1,
  );
  check(direct?.n === 1, '7. Vente directe enregistrée (servie et encaissée au comptoir)');

  // 8. Le client du serveur 2 règle au comptoir.
  await nav(gp, '/comptoir?f=done');
  const fxb = buildFixtures().clubs.baobab;
  const waiter2Name = (fxb.members.find((m) => m.id === fxb.waiters[1])?.person.name ?? '').replace(
    /\s*\(fictif\)/,
    '',
  );
  await row(gp, 'T7 · VIP', waiter2Name).click();
  await gp.getByRole('button', { name: 'Le client paie au comptoir' }).click();
  await shot(gp, 'L1-08a-paiement-au-comptoir', 'Comptoir : le client paie directement');
  await dialog(gp)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  await gp
    .getByRole('button', { name: 'Le client paie au comptoir' })
    .waitFor({ state: 'detached', timeout: T });
  const paidB = await until(
    () =>
      one<{ due: string | number }>(
        `SELECT sum((qty - cancelled_qty) * (unit_price_fg - unit_discount_fg) - paid_fg) AS due
     FROM club.order_line WHERE club_id = $1 AND tab_id = $2 AND status IN ('accepted', 'delivered')`,
        [clubId, tabB],
      ),
    (r) => Number(r?.due) === 0,
  );
  check(Number(paidB?.due) === 0, '8. Facture du serveur 2 réglée au comptoir');

  // 9. Le client du serveur 1 paie son serveur ; le serveur remet l'argent.
  await nav(w1, `/facture?id=${tabA}`);
  await w1.getByRole('button', { name: /^Encaisser en espèces/ }).click();
  await dialog(w1)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  await w1.getByText('Encaissement pas encore confirmé').waitFor({ state: 'detached', timeout: T });
  await shot(w1, 'L1-09a-facture-reglee', 'Serveur 1 : facture réglée en espèces');
  await nav(w1, '/argent');
  await w1.getByRole('button', { name: /^Remettre .* au gérant$/ }).click();
  await shot(w1, 'L1-09b-remettre-argent', 'Serveur 1 : remise d’argent au gérant', false);
  await dialog(w1)
    .getByRole('button', { name: /^Déclarer/ })
    .click();
  await w1.getByText('En transit').first().waitFor({ timeout: T });
  await shot(w1, 'L1-09c-argent-en-transit', 'Serveur 1 : argent en transit à son nom');
  check(true, '9. Encaissement par le serveur, remise déclarée (en transit)');

  // 10. Le gérant compte : écart.
  await nav(gp, '/comptoir?f=money');
  await row(gp, 'À compter').click();
  await gp.getByLabel('Montant compté (FG)').fill('75000');
  await gp.getByLabel('Note (facultatif)').fill('Un billet de 5 000 manquant');
  await gp
    .getByText(/^Écart/)
    .first()
    .waitFor();
  await shot(gp, 'L1-10a-reception-avec-ecart', 'Gérant : montant compté, écart signalé');
  await gp.getByRole('button', { name: /^Confirmer la réception/ }).click();
  const tr = await (async () => {
    for (let i = 0; i < 40; i++) {
      const r = await one<{ status: string; variance: string | number }>(
        `SELECT status, amount_received_fg - amount_declared_fg AS variance FROM club.money_transfer
        WHERE club_id = $1 AND night_id = $2 AND kind = 'cash_handover' ORDER BY declared_at DESC LIMIT 1`,
        [clubId, night.id],
      );
      if (r && r.status !== 'declared') return r;
      await gp.waitForTimeout(500);
    }
    throw new Error('Remise non confirmée');
  })();
  check(
    tr.status === 'to_review' && Number(tr.variance) === -5_000,
    '10. Remise reçue avec un écart de -5 000 FG, à examiner',
  );

  // 11. Annulation validée par le gérant concerné.
  await nav(w2, `/commande?tab=${tabB}`);
  await addItems(w2, 'Coca-Cola 33 cl', 1);
  await w2.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(w2, '/facture');
  await w2.getByText('Reçue · en attente du comptoir').first().waitFor({ timeout: T });
  await nav(gp, '/comptoir?f=new');
  await row(gp, 'T7 · VIP', 'Nouvelle').click();
  await gp.getByRole('button', { name: 'Accepter la commande' }).click();
  await gp.getByRole('button', { name: /^Remettre (les )?\d+/ }).waitFor({ timeout: T });
  await w2.getByRole('button', { name: 'Demander l’annulation' }).last().waitFor({ timeout: T });
  await w2.getByRole('button', { name: 'Demander l’annulation' }).last().click();
  await dialog(w2).getByLabel('Motif').fill('Le client a changé d’avis');
  await dialog(w2).getByRole('button', { name: 'Envoyer la demande' }).click();
  await w2.getByText('Annulation demandée').first().waitFor({ timeout: T });
  await shot(w2, 'L1-11a-annulation-demandee', 'Serveur 2 : annulation demandée au gérant');
  await nav(gp, '/comptoir?f=cancel');
  await row(gp, 'Annulation demandée').click();
  await gp.getByRole('button', { name: 'Valider l’annulation' }).waitFor({ timeout: T });
  await shot(gp, 'L1-11b-gerant-valide-annulation', 'Gérant d’origine : valider l’annulation');
  await gp.getByRole('button', { name: 'Valider l’annulation' }).first().click();
  // D58 : conséquences affichées, confirmation dans le dialogue.
  await dialog(gp).getByRole('button', { name: 'Valider l’annulation' }).click();
  await w2.getByText('Annulée', { exact: true }).first().waitFor({ timeout: T });
  const cr = await until(
    () =>
      one<{ status: string; same: boolean }>(
        `SELECT r.status, (r.decided_by = l.decided_by) AS same FROM club.cancel_request r
     JOIN club.order_line l ON l.club_id = r.club_id AND l.id = r.line_id
    WHERE r.club_id = $1 AND r.night_id = $2`,
        [clubId, night.id],
      ),
    (r) => r?.status === 'approved',
  );
  check(
    cr?.status === 'approved' && cr.same,
    '11. Annulation validée par le gérant qui avait accepté',
  );
  await shot(w2, 'L1-11c-ligne-annulee', 'Serveur 2 : ligne annulée');

  // 12. Coupure Internet : commande transmise par QR, puis synchronisée sans doublon.
  await w1.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await setNetwork(cW1, w1, false);
  await setNetwork(cGP, gp, false);
  log('Coupure Internet : serveur 1 et gérant');
  await nav(w1, '/commande');
  await w1.getByRole('button', { name: /^Table T3, libre/ }).click();
  await w1.getByLabel('Nouvelle facture · repère du client (facultatif)').fill('Groupe du fond');
  await w1.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click();
  await addItems(w1, 'Guinness 33 cl', 3);
  await w1.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(w1, '/facture');
  await w1.getByText('Sur ce téléphone').first().waitFor({ timeout: T });
  await shot(w1, 'L1-12a-commande-hors-ligne', 'Hors ligne : commande « Sur ce téléphone »');
  await w1.getByRole('button', { name: 'QR de la commande' }).first().click();
  await at(w1, '/qr/afficher');
  const opId = paramOf(w1, 'id');
  const qrText = (await w1.locator('[data-qr]').first().getAttribute('data-qr')) ?? '';
  const rescue = (await w1.locator('[data-rescue]').first().getAttribute('data-rescue')) ?? '';
  check(qrText.startsWith('NX2:'), '12. QR signé compact (NX2) de la commande affiché');
  check(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(rescue), `Code de secours affiché (${rescue})`);
  await shot(w1, 'L1-12b-qr-et-code-de-secours', 'QR signé et code de secours (D45)');
  await w1.getByRole('button', { name: 'Agrandir en plein écran' }).click();
  await shot(w1, 'L1-12c-qr-plein-ecran', 'QR en plein écran, lisible dans le noir', false);
  await w1.keyboard.press('Escape');
  await nav(gp, '/qr/lire');
  await gp.getByLabel('Contenu (commence par NX2: ou NX1:)').fill(qrText);
  await gp.getByRole('button', { name: 'Vérifier et récupérer' }).click();
  await gp.getByText('Saisie récupérée').first().waitFor({ timeout: T });
  await shot(gp, 'L1-12d-gerant-lit-le-qr', 'Gérant hors ligne : QR vérifié, commande récupérée');
  await setNetwork(cGP, gp, true);
  await nav(gp, '/comptoir?f=new');
  await row(gp, 'T3', 'par QR').waitFor({ timeout: 40_000 });
  await row(gp, 'T3', 'par QR').click();
  await shot(gp, 'L1-12e-comptoir-commande-par-qr', 'Retour du réseau : commande arrivée par QR');
  await setNetwork(cW1, w1, true);
  await nav(w1, '/envois');
  await w1.getByText('Aucun envoi en attente').waitFor({ timeout: 40_000 });
  await shot(w1, 'L1-12f-serveur-synchronise', 'Retour du réseau (serveur) : rien en double');
  const dup = await until(
    () =>
      one<{ n: number; src: string }>(
        `SELECT count(*)::int AS n, min(o.source) AS src FROM club.operation o WHERE o.club_id = $1 AND o.id = $2`,
        [clubId, opId],
      ),
    (r) => r?.n === 1,
  );
  const orders = await until(
    () =>
      one<{ n: number }>(
        `SELECT count(*)::int AS n FROM club.service_order c JOIN club.tab t ON t.club_id = c.club_id AND t.id = c.tab_id
     WHERE c.club_id = $1 AND c.night_id = $2 AND t.customer_label = 'Groupe du fond'`,
        [clubId, night.id],
      ),
    (r) => r?.n === 1,
  );
  check(dup?.n === 1 && dup.src === 'qr', '12. Opération enregistrée une fois, arrivée par QR');
  check(orders?.n === 1, '12. Une seule commande en base après la double transmission');

  // Supervision et salle : patron (grand écran puis téléphone), gérant principal au format téléphone.
  await nav(boss, '/supervision');
  await boss.getByText(/^(Suivi de la soirée|Synthèse de soirée)$/).waitFor({ timeout: T });
  await shot(boss, 'L1-13a-supervision-grand-ecran', 'Patron : supervision (maquette 064)');
  await boss.getByRole('tab', { name: 'Serveurs' }).click();
  await shot(boss, 'L1-13b-supervision-serveurs', 'Patron : argent détenu par serveur');
  await boss.getByRole('tab', { name: 'Remises d’argent' }).click();
  await shot(boss, 'L1-13c-supervision-ecart', 'Patron : remise avec écart, à examiner');
  await nav(boss, '/salle');
  await boss.getByRole('button', { name: /^Table T7 VIP/ }).click();
  await shot(boss, 'L1-14a-salle-grand-ecran', 'Patron : salle, factures de T7');
  await boss.getByRole('button', { name: 'Configurer' }).click();
  await shot(boss, 'L1-14b-configuration-tables', 'Configuration des espaces et tables (D46)');
  await boss.setViewportSize({ width: 412, height: 915 });
  await nav(boss, '/supervision');
  await boss.getByText(/^(Suivi de la soirée|Synthèse de soirée)$/).waitFor({ timeout: T });
  await shot(boss, 'L1-15a-patron-telephone', 'Patron : supervision au format téléphone');
  await gp.setViewportSize({ width: 412, height: 915 });
  await nav(gp, '/comptoir?f=all');
  await shot(gp, 'L1-15b-gerant-comptoir-telephone', 'Gérant principal : comptoir sur téléphone');
  await nav(gp, '/supervision');
  await gp.getByText('Suivi de la soirée').waitFor({ timeout: T });
  await shot(
    gp,
    'L1-15c-gerant-supervision-telephone',
    'Gérant principal : supervision sur téléphone',
  );
} catch (e) {
  // Échec : chaque écran est capturé avec son texte, pour diagnostic.
  for (const [n, p] of [
    ['w1', w1],
    ['w2', w2],
    ['gp', gp],
    ['boss', boss],
  ] as const) {
    await p
      .screenshot({ path: join(OUT, `_echec-${n}.png`), fullPage: true })
      .catch(() => undefined);
    const txt = await p
      .evaluate(() => `${location.hash}\n${document.body.innerText}`)
      .catch(() => '');
    writeFileSync(join(OUT, `_echec-${n}.txt`), txt);
  }
  console.error(jsErrors.join('\n'));
  await db.end();
  await browser.close();
  throw e;
}
check(
  jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(jsErrors.length)}) ${jsErrors.join(' | ')}`,
);
await db.end();
await browser.close();
writeFileSync(
  join(OUT, 'scenario-lot1.json'),
  JSON.stringify({ when: new Date().toISOString(), steps, shots }, null, 2),
);
console.info(`\nLot 1 : 12 scénarios réussis, ${String(shots.length)} captures.`);
