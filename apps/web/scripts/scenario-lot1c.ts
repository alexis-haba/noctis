// Lot 1 — finalisation, jouée dans l'application réelle (Chromium), à la suite des 12 scénarios du Baobab
// (pnpm demo:lot1 : soirée ouverte par le serveur désigné, coupure Internet, QR). Complète la soirée :
//  A. Délai de transmission dans les deux sens (serveur → comptoir, comptoir → serveur), 5 mesures, < 3 s.
//  B. Parcours de commande de 3 articles chronométré (automate ; l'essai humain reste à faire).
//  C. Code de secours D45 de bout en bout : déclaration rapprochée, puis nature différente → « À vérifier ».
//  D. Synthèse : chaque vente apparaît une fois (ventes par comptoir = remises en base).
//  E. Réactivation d'un employé (D53) et modification du rôle, au Prestige (100 employés fictifs).
//
// Prérequis : pnpm demo:setup, pnpm demo:team, pnpm api:start, pnpm demo:web, puis pnpm demo:lot1.
// Usage : node apps/web/scripts/scenario-lot1c.ts [dossier de sortie]
import { join, resolve } from 'node:path';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot1/finalisation'));
const k = await startKit(OUT, 'Le Baobab');
const { check, log, shot, nav, at, row, addItems, one, until, paramOf } = k;
const fgText = (v: number) => `${new Intl.NumberFormat('fr-FR').format(v)} FG`.replace(/\s/g, ' ');
const flat = (s: string) => s.replace(/\s/g, ' ');
const ms = (n: number) => `${String(Math.round(n))} ms`;
const metrics: Record<string, unknown> = {};

const club = await one<{ id: string }>("SELECT id FROM platform.club WHERE name = 'Le Baobab'");
const clubId = club?.id ?? '';
const night = await one<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [clubId],
);
if (!night) throw new Error('Aucune soirée ouverte au Baobab : lancez d’abord pnpm demo:lot1');

const w1 = await k.device('w1', 'phone');
const w2 = await k.device('w2', 'phone');
const gp = await k.device('gp', 'desk');
const boss = await k.device('boss', 'desk');
type Page = typeof w1;

/** Ouvre une nouvelle facture sur une table libre et y ajoute des articles. */
async function newTab(p: Page, table: string, items: [string, number][]) {
  await nav(p, '/commande');
  await p.getByRole('button', { name: new RegExp(`^Table ${table}, libre`) }).click();
  await p.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click();
  for (const [name, n] of items) await addItems(p, name, n);
}

try {
  await k.signIn(w1, k.acc('serveur'));
  await k.signIn(w2, k.acc('serveur2'));
  await k.signIn(gp, k.acc('gerant'));
  await k.signIn(boss, k.acc('patron'));
  log('Baobab : deux serveurs, le gérant principal (comptoir) et le patron reconnectés');

  // A. Délai de transmission, en ligne, dans les deux sens. Le départ est l'heure réelle du toucher, relevée
  // dans la page : l'attente de l'automate avant de cliquer n'est pas de la transmission.
  const tapTimes = (p: Page) =>
    p.evaluate(() => {
      const w = window as unknown as { __tap?: Record<string, number> };
      if (w.__tap) return;
      const taps: Record<string, number> = {};
      w.__tap = taps;
      document.addEventListener(
        'click',
        (e) => {
          const t = (e.target as Element | null)?.closest('button')?.textContent.trim() ?? '';
          taps[t] = Date.now();
        },
        true,
      );
    });
  const tapOf = (p: Page, label: string) =>
    p.evaluate(
      (l) => (window as unknown as { __tap: Record<string, number> }).__tap[l] ?? 0,
      label,
    );
  const toCounter: number[] = [];
  const toWaiter: number[] = [];
  await nav(gp, '/comptoir?f=new');
  await tapTimes(w1);
  await tapTimes(gp);
  let tabId = '';
  for (let i = 0; i < 5; i++) {
    if (i === 0) await newTab(w1, 'T1', [['Skol 65 cl', 1]]);
    else {
      await nav(w1, `/commande?tab=${tabId}`);
      await addItems(w1, 'Skol 65 cl', 1);
    }
    await w1.getByRole('button', { name: 'Envoyer au comptoir' }).click();
    await row(gp, 'T1', 'Nouvelle').waitFor({ timeout: T });
    toCounter.push(Date.now() - (await tapOf(w1, 'Envoyer au comptoir')));
    await at(w1, '/facture');
    tabId = paramOf(w1, 'id');
    await row(gp, 'T1', 'Nouvelle').click();
    await gp.getByRole('button', { name: 'Accepter la commande' }).click();
    await w1.getByText('Acceptée · en préparation').first().waitFor({ timeout: T });
    toWaiter.push(Date.now() - (await tapOf(gp, 'Accepter la commande')));
    await gp.getByRole('button', { name: /^Remettre (les )?\d+/ }).click();
    await gp
      .getByRole('button', { name: /^Remettre (les )?\d+/ })
      .waitFor({ state: 'detached', timeout: T });
    await nav(gp, '/comptoir?f=new');
  }
  const max = (a: number[]) => Math.max(...a);
  const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
  metrics['serveurVersComptoirMs'] = toCounter;
  metrics['comptoirVersServeurMs'] = toWaiter;
  check(
    max(toCounter) < 3000,
    `A. Serveur → comptoir : médiane ${ms(median(toCounter))}, maximum ${ms(max(toCounter))} (< 3 s)`,
  );
  check(
    max(toWaiter) < 3000,
    `A. Comptoir → serveur (acceptation) : médiane ${ms(median(toWaiter))}, maximum ${ms(max(toWaiter))} (< 3 s)`,
  );

  // B. Commande de 3 articles chronométrée, de l'écran « Commande » à la réception par le serveur central.
  const t0 = Date.now();
  await newTab(w2, 'T2', [
    ['Skol 65 cl', 1],
    ['Guinness 33 cl', 1],
  ]);
  const third = w2.getByRole('button', { name: /^Ajouter un · / });
  const names = await third.evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') ?? ''));
  const other = names.find((n) => !/Skol 65 cl|Guinness 33 cl/.test(n)) ?? '';
  await w2.getByRole('button', { name: other, exact: true }).click();
  await w2.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(w2, '/facture');
  await w2.getByText('Reçue · en attente du comptoir').first().waitFor({ timeout: T });
  const flow = Date.now() - t0;
  metrics['commande3ArticlesMs'] = flow;
  check(
    flow < 15_000,
    `B. Commande de 3 articles reçue en ${ms(flow)} par l'automate (< 15 s ; essai humain à faire)`,
  );
  await shot(w2, 'F-01-commande-3-articles', 'Commande de 3 articles reçue par le comptoir');

  // C. Code de secours D45 de bout en bout, au Baobab.
  const offlineOrder = async (p: Page, tab: string, item: string) => {
    await nav(p, `/commande?tab=${tab}`);
    await addItems(p, item, 1);
    await p.getByRole('button', { name: 'Envoyer au comptoir' }).click();
    await at(p, '/facture');
    await p.getByText('Sur ce téléphone').first().waitFor({ timeout: T });
    await p.getByRole('button', { name: 'QR de la commande' }).first().click();
    await at(p, '/qr/afficher');
    return (await p.locator('[data-rescue]').first().getAttribute('data-rescue')) ?? '';
  };
  const declare = async (code: string, kind: string) => {
    await nav(gp, '/qr/lire');
    await gp.getByLabel('Code de secours').fill(code.toLowerCase().replace('-', ' '));
    await gp.getByText(`Code valide : ${code}`).waitFor();
    await gp
      .getByRole('group', { name: 'Nature de la saisie' })
      .getByRole('button', { name: kind })
      .click();
    await gp.getByRole('button', { name: 'Déclarer' }).click();
    await gp.getByText('Sur ce téléphone').first().waitFor({ timeout: T });
  };
  const decl = (code: string) =>
    one<{ status: string; review_reason: string | null }>(
      'SELECT status, review_reason FROM club.rescue_declaration WHERE club_id = $1 AND night_id = $2 AND code = $3',
      [clubId, night.id, code],
    );
  const w2Tab = paramOf(w2, 'id');
  await w2.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await k.network(w2, false);
  await k.network(gp, false);
  log('Coupure Internet : serveur 2 et gérant (ni caméra ni réseau)');
  const codeOk = await offlineOrder(w2, w2Tab, 'Skol 65 cl');
  await shot(w2, 'F-02a-code-de-secours', `Serveur 2 hors ligne : code de secours ${codeOk}`);
  await declare(codeOk, 'Commande');
  await shot(gp, 'F-02b-declaration', 'Gérant hors ligne : déclaration par code, aucun effet');
  await k.network(gp, true);
  const pending = await until(
    () => decl(codeOk),
    (r) => r !== undefined,
  );
  check(pending?.status === 'pending', 'C. Déclaration reçue avant la saisie : en attente');
  const before = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM club.order_line WHERE club_id = $1 AND tab_id = $2`,
    [clubId, w2Tab],
  );
  check(before?.n === 3, 'C. La déclaration seule ne crée aucune commande');
  await k.network(w2, true);
  const matched = await until(
    () => decl(codeOk),
    (r) => r?.status === 'matched',
  );
  check(matched?.status === 'matched', 'C. Saisie signée arrivée : déclaration rapprochée');
  await nav(gp, '/qr/lire');
  await gp.locator('[data-rescue-declaration="matched"]').first().waitFor({ timeout: T });
  await shot(gp, 'F-02c-rapprochee', 'Déclaration rapprochée de la saisie signée');
  // Nature différente : jamais corrigée en silence.
  await k.network(w2, false);
  await k.network(gp, false);
  const codeKo = await offlineOrder(w2, w2Tab, 'Guinness 33 cl');
  await declare(codeKo, 'Encaissement');
  await k.network(gp, true);
  await k.network(w2, true);
  const review = await until(
    () => decl(codeKo),
    (r) => r?.status === 'to_review',
  );
  check(
    review?.status === 'to_review',
    `C. Nature différente : « À vérifier » (${String(review?.review_reason)}), rien d'encaissé`,
  );
  await nav(gp, '/qr/lire');
  await gp.locator('[data-rescue-declaration="to_review"]').first().waitFor({ timeout: T });
  await shot(gp, 'F-02d-a-verifier', 'Déclaration discordante : « À vérifier » chez le gérant');

  // D. Synthèse : chaque vente une seule fois.
  const dup = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM (SELECT operation_id FROM club.service_order
      WHERE club_id = $1 AND night_id = $2 GROUP BY operation_id HAVING count(*) > 1) d`,
    [clubId, night.id],
  );
  check(dup?.n === 0, 'D. Aucune commande enregistrée deux fois dans la soirée');
  const sales = (
    await k.db.query<{ name: string; fg: string }>(
      `SELECT c.name, sum(l.delivered_qty * (l.unit_price_fg - l.unit_discount_fg))::text AS fg
         FROM club.order_line l JOIN club.counter c ON c.club_id = l.club_id AND c.id = l.counter_id
        WHERE l.club_id = $1 AND l.night_id = $2 GROUP BY c.name`,
      [clubId, night.id],
    )
  ).rows;
  await nav(boss, '/supervision');
  await boss.getByRole('tab', { name: 'Synthèse' }).click();
  const summary = flat(await boss.locator('[data-summary="counters"]').innerText());
  for (const s of sales)
    check(
      summary.includes(`Ventes ${fgText(Number(s.fg))}`),
      `D. Synthèse : ${s.name}, ventes ${fgText(Number(s.fg))} = boissons remises en base`,
    );
  await shot(boss, 'F-03-synthese', 'Synthèse : chaque vente comptée une fois');
} catch (e) {
  await k.failure();
  await k.close('scenario-lot1c.json', { ok: false, metrics });
  throw e;
}
check(k.jsErrors.length === 0, `Baobab : aucune erreur JavaScript ${k.jsErrors.join(' | ')}`);
await k.close('scenario-lot1c.json', { ok: true, metrics });

// E. Réactivation (D53) et modification du rôle, au Prestige.
const p = await startKit(OUT, 'Prestige Club');
const pc = await p.one<{ id: string }>("SELECT id FROM platform.club WHERE name = 'Prestige Club'");
const target = await p.one<{ name: string; phone: string }>(
  `SELECT m.display_name AS name, a.phone_e164 AS phone FROM club.member m
     JOIN platform.account a ON a.id = m.account_id
    WHERE m.club_id = $1 AND m.status = 'active' AND a.phone_e164 LIKE '+22462910%'
      AND EXISTS (SELECT 1 FROM club.member_role_period r WHERE r.club_id = m.club_id
                  AND r.member_id = m.id AND upper_inf(r.valid) AND r.role = 'waiter')
    ORDER BY m.display_name LIMIT 1`,
  [pc?.id],
);
if (!target) throw new Error('Aucun employé fictif actif : lancez pnpm demo:team');
const name = target.name.replace(/\s*\(fictif\)/, '');
const menu = (pg: Page) => pg.getByRole('button', { name: `Actions pour ${name}` }).first();
const item = (pg: Page, label: string) => pg.getByRole('menuitem', { name: label });
try {
  const desk = await p.device('desk', 'desk');
  await p.signIn(desk, p.acc('multi'));
  await p.nav(desk, `/equipe?q=${encodeURIComponent(name)}`);
  await menu(desk).click();
  await item(desk, 'Modifier le rôle').click();
  const roleDlg = p.dialog(desk);
  p.check(
    (await roleDlg.getByRole('button', { name: 'Serveur', exact: true }).count()) === 0 &&
      (await roleDlg.getByRole('button', { name: 'Enregistrer' }).isDisabled()),
    'E. Modifier le rôle : rôle actuel affiché, non proposé ; rien à enregistrer sans choix',
  );
  await p.shot(desk, 'F-10-modifier-le-role', 'Modifier le rôle : le rôle actuel est exclu');
  await desk.keyboard.press('Escape');
  await menu(desk).click();
  await item(desk, 'Désactiver').click();
  await p.dialog(desk).getByLabel('Motif').fill('Fin de contrat (démonstration)');
  await p.dialog(desk).getByRole('button', { name: 'Désactiver' }).click();
  await p.until(
    () =>
      p.one<{ status: string }>(
        `SELECT m.status FROM club.member m JOIN platform.account a ON a.id = m.account_id
          WHERE m.club_id = $1 AND a.phone_e164 = $2`,
        [pc?.id, target.phone],
      ),
    (r) => r?.status === 'left',
  );
  p.log(`E. ${name} désactivé(e)`);
  await desk.getByRole('button', { name: 'Inviter un employé' }).first().click();
  const inv = p.dialog(desk);
  await inv.getByLabel('Nom complet').fill(name);
  await inv.getByLabel(/^(Numéro de t|T)éléphone$/).fill(target.phone.replace('+224', ''));
  await inv.getByRole('button', { name: 'Créer l’invitation' }).click();
  await inv.getByText('a déjà une fiche désactivée').waitFor({ timeout: T });
  p.check(true, 'E. Inviter un ancien employé : doublon évité, réactivation proposée');
  await p.shot(
    desk,
    'F-11-doublon-evite',
    'Invitation d’un ancien employé : « Réactiver sa fiche »',
  );
  await inv.getByRole('button', { name: 'Réactiver sa fiche' }).click();
  const re = p.dialog(desk);
  await re.getByText('Rôle au retour').waitFor();
  p.check(
    await re.getByRole('button', { name: 'Envoyer l’invitation' }).isDisabled(),
    'E. Réactivation : aucun rôle présélectionné, motif obligatoire',
  );
  await p.shot(desk, 'F-12a-reactivation-vide', 'Réactiver : rôle à choisir, motif obligatoire');
  await re.getByLabel(/^Rôle au retour/).selectOption('manager');
  await re.getByLabel('Motif').fill('Retour pour la saison, comme gérant');
  await p.shot(desk, 'F-12b-reactivation-remplie', 'Réactiver : retour comme gérant, avec motif');
  await re.getByRole('button', { name: 'Envoyer l’invitation' }).click();
  await desk.getByText(`Retour de ${name}`).first().waitFor({ timeout: T });
  const live = await p.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM platform.invitation
      WHERE club_id = $1 AND invitee_phone = $2 AND used_at IS NULL AND revoked_at IS NULL`,
    [pc?.id, target.phone],
  );
  p.check(live?.n === 1, 'E. Une seule invitation de réactivation en cours pour la fiche');
  await desk.keyboard.press('Escape');
  // Téléphone : même fenêtre au format serveur (la session passe sur ce téléphone).
  const phone = await p.device('phone', 'phone');
  await p.signIn(phone, p.acc('multi'));
  await p.nav(phone, `/equipe?q=${encodeURIComponent(name)}`);
  await menu(phone).click();
  await item(phone, 'Réactiver').click();
  await p.dialog(phone).getByText('Rôle au retour').waitFor();
  await p.shot(phone, 'F-13-reactivation-telephone', 'Réactiver, au format téléphone', false);
} catch (e) {
  await p.failure();
  await p.close('scenario-lot1c-prestige.json', { ok: false });
  throw e;
}
p.check(p.jsErrors.length === 0, `Prestige : aucune erreur JavaScript ${p.jsErrors.join(' | ')}`);
await p.close('scenario-lot1c-prestige.json', { ok: true });
console.info('\nFinalisation du Lot 1 : réussie.');
