// Lot 1 — deuxième démonstration : Prestige Club (formule Standard), trois comptoirs et plusieurs serveurs,
// jouée dans l'application réelle (Chromium), sur l'API locale et la base de développement.
//   Gérant principal (Bar 1) sur grand écran, gérant du Bar 2 sur grand écran, gérant du Bar 3 sur
//   tablette, trois serveurs sur leur téléphone, la patronne sur grand écran.
//
// Scénarios du Lot 1 :
//  1. Ouverture de la soirée et des trois caisses.
//  2. Une même table desservie par plusieurs gérants ; une facture avec des boissons de deux comptoirs.
//  3. Plusieurs serveurs sur une même facture, avec l'accord du titulaire (D50) ; refus → facture distincte.
//  4. Encaissements séparés en Standard : chaque comptoir n'encaisse que ses boissons (D6).
//  5. Paiement partiel.
//  6. Deux commandes identiques réellement distinctes (S75).
//  7. Rupture de stock pendant une commande.
//  8. Annulation après acceptation et avant remise (la réservation est libérée).
//  9. Déconnexion d'un serveur avec de l'argent à remettre.
// 10. Commande hors ligne d'un produit dont le stock vient d'être épuisé.
// 11. QR compact (un seul QR) et déclaration par code de secours rapprochée (D45, D51).
// Hors Lot 1 (non joués, voir le rapport) : changement de table d'un client (S18, Lot 2) ;
// encaissement centralisé de plusieurs comptoirs (S63, formule Pro, Lot 7.1).
//
// Prérequis : pnpm demo:setup, pnpm api:start, pnpm demo:web.
// Usage : node apps/web/scripts/scenario-lot1b.ts [dossier de sortie]
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot1/demo2'));
const k = await startKit(OUT, 'Prestige');
const { check, log, shot, nav, at, row, dialog, chip, addItems, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const plain = (id: string) =>
  (fx.members.find((m) => m.id === id)?.person.name ?? '').replace(/\s*\(fictif\)/, '');
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const bar1 = need(fx.counters[0], 'Bar 1');
const bar2 = need(fx.counters[1], 'Bar 2');
const W1 = plain(need(fx.waiters[1], 'serveur 1'));
const W2 = plain(need(fx.waiters[2], 'serveur 2'));
const W3 = plain(need(fx.waiters[3], 'serveur 3'));
const product = (key: string) =>
  need(
    fx.products.find((p) => p.key === key),
    key,
  );

// ------------------------------------------------------------------ point de départ (moteur d'opérations)
// La soirée en cours (vitrine) passe en fin de service ; les comptoirs sont réapprovisionnés en Hennessy
// (Bar 1 : 2 bouteilles exactement, pour la rupture) et en Moët (Bar 2 : au moins 1), par le gérant de chaque comptoir.
{
  const app = createPool(appUrl('dev'), 2);
  const must = async (op: OperationEnvelope) => {
    const r = await applyOperation(app, op);
    if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
  };
  const gp = new Device(fx.id, fx.headManager);
  const running = await k.db.query<{ id: string }>(
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
    [fx.id],
  );
  for (const n of running.rows) await must(gp.op('night.end_service', { nightId: n.id }));
  const free = async (shelf: string, productId: string) =>
    Number(
      (
        await one<{ s: string }>(
          `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.ledger_account a
             JOIN club.account_balance b ON b.club_id = a.club_id AND b.account_id = a.id
            WHERE a.club_id = $1 AND a.kind = 'stock_free' AND a.location_id = $2 AND a.product_id = $3`,
          [fx.id, shelf, productId],
        )
      )?.s ?? 0,
    );
  // Entrée simple (S57) par le gérant affecté au comptoir.
  const topUp = async (shelf: string, key: string, want: number) => {
    const holder = need(
      fx.counters.find((c) => c.shelfId === shelf),
      shelf,
    ).holder;
    const p = product(key);
    const have = await free(shelf, p.id);
    if (have < want)
      await must(
        new Device(fx.id, holder).op('stock.receive', {
          receiptId: newId(),
          locationId: shelf,
          lines: [{ productId: p.id, qty: want - have, unitCostFg: p.unitCostFg }],
        }),
      );
    return Math.max(have, want);
  };
  const h1 = await topUp(bar1.shelfId, 'hennessy', 2);
  await topUp(bar2.shelfId, 'hennessy', 4);
  await topUp(bar2.shelfId, 'moet', 1);
  for (const c of fx.counters)
    for (const key of ['skol', 'guinness', 'redbull', 'coca']) await topUp(c.shelfId, key, 24);
  await app.end();
  log(
    `Point de départ : soirée précédente terminée, stock vérifié (Hennessy au Bar 1 : ${String(h1)})`,
  );
}

// ------------------------------------------------------------------ appareils
const gp = await k.device('gerant-bar1', 'desk');
const g2 = await k.device('gerant-bar2', 'desk');
const g3 = await k.device('gerant-bar3', 'tablet');
const w1 = await k.device('serveur1', 'phone');
const w2 = await k.device('serveur2', 'phone');
const w3 = await k.device('serveur3', 'phone');
const boss = await k.device('patronne', 'desk');
const nightOf = () =>
  one<{ id: string }>("SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'", [
    fx.id,
  ]);
const tabByLabel = (label: string) =>
  one<{ id: string; number: number }>(
    `SELECT t.id, t.number FROM club.tab t JOIN club.night n ON n.club_id = t.club_id AND n.id = t.night_id
      WHERE t.club_id = $1 AND n.status = 'operating' AND t.customer_label = $2`,
    [fx.id, label],
  );
/** Accepte puis remet la première commande nouvelle qui contient ces textes. */
async function acceptAndServe(p: typeof gp, ...texts: string[]) {
  await nav(p, '/comptoir?f=new');
  await row(p, ...texts).waitFor({ timeout: T });
  await row(p, ...texts).click();
  await p.getByRole('button', { name: 'Accepter la commande' }).click();
  await p.getByRole('button', { name: /^Remettre (les )?\d+/ }).waitFor({ timeout: T });
  await p.getByRole('button', { name: /^Remettre (les )?\d+/ }).click();
  await p
    .getByRole('button', { name: /^Remettre (les )?\d+/ })
    .waitFor({ state: 'detached', timeout: T });
}
/** Prise de commande : table et facture déjà choisies ; comptoir, boissons, envoi. */
async function order(p: typeof w1, counter: string, items: [string, number][]) {
  // L'écran des boissons doit être affiché avant de savoir s'il propose le choix du comptoir.
  await p.getByRole('group', { name: 'Catégories' }).waitFor({ timeout: T });
  const group = p.getByRole('group', { name: 'Comptoir' });
  if (await group.count()) await chip(p, 'Comptoir', counter).click();
  for (const [name, n] of items) await addItems(p, name, n);
  await p.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(p, '/facture');
}

try {
  await k.signIn(gp, k.acc('prestigeGerant'));
  await k.signIn(g2, k.acc('prestigeGerant2'));
  await k.signIn(g3, k.acc('prestigeGerant3'));
  await k.signIn(w1, k.acc('prestigeServeur'));
  await k.signIn(w2, k.acc('prestigeServeur2'));
  await k.signIn(w3, k.acc('prestigeServeur3'));
  await k.signIn(boss, k.acc('multi'));
  log(
    'Sept appareils connectés : 3 gérants (2 grands écrans, 1 tablette), 3 serveurs, la patronne',
  );

  // 1. Ouverture de la soirée et des trois caisses.
  await nav(gp, '/soiree/ouvrir');
  await gp.getByRole('button', { name: 'Ouvrir la soirée' }).click();
  await at(gp, '/accueil');
  const night = await until(nightOf, (n) => n !== undefined);
  check(night !== undefined, '1. Soirée ouverte par le gérant principal');
  const nightId = night?.id ?? '';
  await gp.getByRole('button', { name: 'Ouvrir ma caisse · Bar 1' }).click();
  await gp.getByRole('button', { name: 'Aller au comptoir' }).waitFor({ timeout: T });
  await g2.getByRole('button', { name: 'Ouvrir ma caisse · Bar 2' }).click({ timeout: T });
  await g2.getByRole('button', { name: 'Aller au comptoir' }).waitFor({ timeout: T });
  await g3.getByRole('button', { name: 'Ouvrir ma caisse · Bar 3' }).click({ timeout: T });
  await g3.getByRole('button', { name: 'Aller au comptoir' }).waitFor({ timeout: T });
  const shifts = await until(
    () =>
      one<{ n: number }>(
        'SELECT count(*)::int AS n FROM club.shift WHERE club_id = $1 AND night_id = $2 AND closed_at IS NULL',
        [fx.id, nightId],
      ),
    (r) => r?.n === 3,
  );
  check(shifts?.n === 3, '1. Trois caisses ouvertes (Bar 1, Bar 2, Bar 3), trois gérants');
  await shot(g3, 'L1B-01-gerant-bar3-tablette', 'Gérant du Bar 3 sur tablette : caisse ouverte');

  // 2. Même table, plusieurs gérants ; facture avec des boissons de deux comptoirs.
  await nav(w1, '/commande');
  await w1.getByRole('button', { name: /^Table T12, libre/ }).click();
  await w1
    .getByLabel('Nouvelle facture · repère du client (facultatif)')
    .fill('Anniversaire Mariama');
  await w1.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click();
  await w1.getByRole('group', { name: 'Comptoir' }).waitFor({ timeout: T });
  await chip(w1, 'Comptoir', 'Bar 1').click();
  await addItems(w1, 'Skol 65 cl', 4);
  await shot(
    w1,
    'L1B-02a-choix-du-comptoir',
    'Serveur : trois caisses ouvertes, choix du comptoir',
    false,
  );
  await w1.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(w1, '/facture');
  const tabA = k.paramOf(w1, 'id');
  await w1.getByText('Reçue · en attente du comptoir').first().waitFor({ timeout: T });
  await w1.getByRole('button', { name: 'Ajouter une commande' }).click();
  await order(w1, 'Bar 2', [['Guinness 33 cl', 3]]);
  await acceptAndServe(gp, 'T12');
  await shot(gp, 'L1B-02b-bar1-sa-part', 'Bar 1 : seule sa commande de T12 apparaît (Skol)');
  await acceptAndServe(g2, 'T12');
  await shot(g2, 'L1B-02c-bar2-sa-part', 'Bar 2 : sa commande de T12 (Guinness), autre gérant');
  const split = await until(
    () =>
      one<{ counters: number; deciders: number }>(
        `SELECT count(DISTINCT counter_id)::int AS counters, count(DISTINCT decided_by)::int AS deciders
           FROM club.order_line WHERE club_id = $1 AND tab_id = $2 AND status = 'delivered'`,
        [fx.id, tabA],
      ),
    (r) => r?.counters === 2,
  );
  check(
    split?.counters === 2 && split.deciders === 2,
    '2. Une facture, deux comptoirs, deux gérants (chacun sa part)',
  );

  // 3. Plusieurs serveurs sur la même facture, avec l'accord du titulaire.
  await nav(w2, '/commande');
  await w2.getByRole('button', { name: /^Table T12, occupée/ }).click();
  await w2.getByRole('button', { name: `Demander à ${W1} d’ajouter sur sa facture` }).click();
  await w2.getByText(`${W1} doit répondre`).first().waitFor({ timeout: T });
  await shot(w2, 'L1B-03a-demande-envoyee', 'Serveur 2 : demande d’ajout envoyée au titulaire');
  await nav(w1, '/accueil');
  await w1.getByText('Demandes d’ajout à vos factures').waitFor({ timeout: T });
  await shot(w1, 'L1B-03b-titulaire-recoit-la-demande', 'Titulaire : accord explicite demandé');
  await w1.getByRole('button', { name: 'Accepter' }).click();
  await w2
    .getByRole('button', { name: /^Ajouter à la facture n° \d+ de / })
    .waitFor({ timeout: T });
  await shot(w2, 'L1B-03c-accord-recu', 'Serveur 2 : accord reçu, ajout possible');
  await w2.getByRole('button', { name: /^Ajouter à la facture n° \d+ de / }).click();
  await order(w2, 'Bar 3', [['Red Bull 25 cl', 2]]);
  await acceptAndServe(g3, 'T12');
  // Troisième serveur : refus motivé, facture distincte.
  await nav(w3, '/commande');
  await w3.getByRole('button', { name: /^Table T12, occupée/ }).click();
  await w3.getByRole('button', { name: `Demander à ${W1} d’ajouter sur sa facture` }).click();
  await nav(w1, '/accueil');
  await w1.getByRole('button', { name: 'Refuser' }).click({ timeout: T });
  await dialog(w1).getByLabel('Motif').fill('Autre groupe, facture séparée');
  await dialog(w1).getByRole('button', { name: 'Refuser' }).click();
  await w3.getByText('Refusé par').first().waitFor({ timeout: T });
  await shot(
    w3,
    'L1B-03d-refus-facture-distincte',
    'Serveur 3 : refus motivé, il ouvre sa facture',
  );
  await w3.getByLabel('Nouvelle facture · repère du client (facultatif)').fill('Ami de passage');
  await w3.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click();
  await order(w3, 'Bar 1', [['Coca-Cola 33 cl', 1]]);
  await acceptAndServe(gp, 'T12', W3);
  await nav(w1, `/facture?id=${tabA}`);
  await w1.getByText(`Par ${W2}`).first().waitFor({ timeout: T });
  await shot(
    w1,
    'L1B-03e-facture-trois-comptoirs',
    'Facture partagée : 3 comptoirs, 2 serveurs tracés',
  );
  const shares = await until(
    () =>
      one<{ acc: number; dec: number; w2orders: number }>(
        `SELECT count(*) FILTER (WHERE s.status = 'accepted')::int AS acc,
                count(*) FILTER (WHERE s.status = 'declined')::int AS dec,
                (SELECT count(*)::int FROM club.service_order o WHERE o.club_id = $1 AND o.tab_id = $2
                    AND o.waiter_member_id = $3) AS w2orders
           FROM club.tab_share s WHERE s.club_id = $1 AND s.tab_id = $2`,
        [fx.id, tabA, fx.waiters[2]],
      ),
    (r) => r?.acc === 1 && r.dec === 1,
  );
  check(
    shares?.acc === 1 && shares.dec === 1 && shares.w2orders === 1,
    '3. Accord du titulaire pour un serveur, refus motivé pour l’autre ; chaque commande garde son serveur',
  );
  const t12 = await until(
    () =>
      one<{ n: number }>(
        `SELECT count(*)::int AS n FROM club.tab t JOIN club.venue_table v ON v.club_id = t.club_id AND v.id = t.table_id
          WHERE t.club_id = $1 AND t.night_id = $2 AND v.label = 'T12' AND t.status = 'open'`,
        [fx.id, nightId],
      ),
    (r) => r?.n === 2,
  );
  check(t12?.n === 2, '3. T12 porte deux factures (la facture partagée et la facture distincte)');

  // 4. Encaissements séparés (Standard) : le Bar 1 n'encaisse que ses Skol.
  await nav(gp, '/comptoir?f=all');
  await row(gp, 'T12', W1).click();
  await gp.locator('[data-others-due]').waitFor({ timeout: T });
  await shot(
    gp,
    'L1B-04a-bar1-encaisse-sa-part',
    'Bar 1 : encaisse sa part ; le reste aux Bars 2 et 3',
  );
  await gp.getByRole('button', { name: /^Le client paie au comptoir/ }).click();
  await dialog(gp)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  const paid1 = await until(
    () =>
      one<{ own: string; billed: string; others: string }>(
        `SELECT coalesce(sum(paid_fg) FILTER (WHERE counter_id = $3), 0) AS own,
                coalesce(sum(qty * unit_price_fg) FILTER (WHERE counter_id = $3), 0) AS billed,
                coalesce(sum(paid_fg) FILTER (WHERE counter_id <> $3), 0) AS others
           FROM club.order_line WHERE club_id = $1 AND tab_id = $2`,
        [fx.id, tabA, bar1.id],
      ),
    (r) => Number(r?.own) > 0,
  );
  check(
    Number(paid1?.own) === Number(paid1?.billed) && Number(paid1?.others) === 0,
    '4. Le Bar 1 a encaissé ses seules boissons ; les autres comptoirs restent dus (D6)',
  );

  // 5. Paiement partiel auprès du serveur titulaire.
  await nav(w1, `/facture?id=${tabA}`);
  await w1.getByRole('button', { name: /^Encaisser en espèces/ }).click();
  await dialog(w1).getByLabel('Montant réglé (FG)').fill('30000');
  await shot(w1, 'L1B-05a-paiement-partiel', 'Serveur : paiement partiel de 30 000 FG', false);
  await dialog(w1)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  await w1.getByText('Encaissement pas encore confirmé').waitFor({ state: 'detached', timeout: T });
  const due = await until(
    () =>
      one<{ due: string; paid: string }>(
        `SELECT sum((qty - cancelled_qty) * (unit_price_fg - unit_discount_fg) - paid_fg) AS due, sum(paid_fg) AS paid
           FROM club.order_line WHERE club_id = $1 AND tab_id = $2 AND status IN ('accepted', 'delivered')`,
        [fx.id, tabA],
      ),
    (r) => Number(r?.paid) === Number(paid1?.own) + 30_000,
  );
  check(Number(due?.due) > 0, `5. Paiement partiel enregistré, reste dû ${String(due?.due)} FG`);
  await shot(w1, 'L1B-05b-reste-du', 'Facture : réglée en partie, reste dû');

  // 6. Deux commandes identiques réellement distinctes (S75).
  await k.network(w1, false);
  await nav(w1, `/commande?tab=${tabA}`);
  await order(w1, 'Bar 1', [['Skol 65 cl', 1]]);
  await nav(w1, `/commande?tab=${tabA}`);
  if (await w1.getByRole('group', { name: 'Comptoir' }).count())
    await chip(w1, 'Comptoir', 'Bar 1').click();
  await addItems(w1, 'Skol 65 cl', 1);
  await w1.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await dialog(w1).getByText('Commande identique en attente').waitFor({ timeout: T });
  await shot(
    w1,
    'L1B-06a-commande-identique',
    'Commande identique en attente : confirmation explicite',
    false,
  );
  await dialog(w1).getByRole('button', { name: 'Envoyer une deuxième commande' }).click();
  await at(w1, '/facture');
  await k.network(w1, true);
  const twins = await until(
    () =>
      one<{ n: number; ids: number }>(
        `SELECT count(*)::int AS n, count(DISTINCT o.id)::int AS ids FROM club.service_order o
           JOIN club.order_line l ON l.club_id = o.club_id AND l.order_id = o.id
          WHERE o.club_id = $1 AND o.tab_id = $2 AND o.captured_offline AND l.qty = 1`,
        [fx.id, tabA],
      ),
    (r) => r?.n === 2,
  );
  check(
    twins?.n === 2 && twins.ids === 2,
    '6. Deux commandes identiques, deux identifiants distincts',
  );

  // 7. Rupture de stock pendant une commande.
  await nav(w2, '/commande');
  await w2.getByRole('button', { name: /^Table T14 VIP, libre/ }).click();
  await w2.getByLabel('Nouvelle facture · repère du client (facultatif)').fill('Table des cadres');
  await w2.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click();
  await order(w2, 'Bar 1', [['Hennessy VS 70 cl', 2]]);
  const tabCadres = k.paramOf(w2, 'id');
  const ownW3 = await until(
    () => tabByLabel('Ami de passage'),
    (r) => r !== undefined,
  );
  await nav(w3, `/commande?tab=${ownW3?.id ?? ''}`);
  await order(w3, 'Bar 1', [['Hennessy VS 70 cl', 1]]);
  await acceptAndServeNo(gp, 'T14');
  await nav(gp, '/comptoir?f=new');
  await row(gp, 'T12', W3).click();
  await gp.getByText('Stock insuffisant à ce comptoir').waitFor({ timeout: T });
  await shot(gp, 'L1B-07a-rupture-au-comptoir', 'Bar 1 : stock réservé par la commande précédente');
  await gp.getByRole('button', { name: 'Refuser', exact: true }).click();
  await dialog(gp).getByRole('button', { name: 'Refuser et prévenir le serveur' }).click();
  await w3
    .getByText(/Motif : Plus de Hennessy/)
    .first()
    .waitFor({ timeout: T });
  await shot(w3, 'L1B-07b-serveur-refus-rupture', 'Serveur 3 : refus motivé (rupture au Bar 1)');
  await nav(w3, `/commande?tab=${ownW3?.id ?? ''}`);
  await chip(w3, 'Comptoir', 'Bar 1').click();
  await w3.getByText('rupture au comptoir').first().waitFor({ timeout: T });
  await shot(w3, 'L1B-07c-rupture-visible', 'Serveur 3 : rupture visible au Bar 1', false);
  await order(w3, 'Bar 2', [['Hennessy VS 70 cl', 1]]);
  await acceptAndServe(g2, 'T12', W3);
  const refused = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status = 'refused'
        AND refuse_reason LIKE 'Plus de Hennessy%'`,
    [fx.id, nightId],
  );
  check(
    refused?.n === 1,
    '7. Rupture : la commande est refusée avec un motif, puis servie au Bar 2',
  );

  // 8. Annulation après acceptation et avant remise : la réservation est libérée.
  await nav(w2, `/facture?id=${tabCadres}`);
  await w2.getByRole('button', { name: 'Demander l’annulation' }).first().click({ timeout: T });
  await dialog(w2).getByRole('group', { name: 'Quantité à annuler' }).waitFor();
  await dialog(w2)
    .getByRole('button', { name: /^Retirer un/ })
    .click();
  await dialog(w2).getByLabel('Motif').fill('Le client préfère du Moët');
  await dialog(w2).getByRole('button', { name: 'Envoyer la demande' }).click();
  await nav(gp, '/comptoir?f=cancel');
  await row(gp, 'Annulation demandée').click({ timeout: T });
  await shot(
    gp,
    'L1B-08a-annulation-avant-remise',
    'Bar 1 : annulation d’une ligne acceptée, non remise',
  );
  await gp.getByRole('button', { name: 'Valider l’annulation' }).first().click();
  // D58 : conséquences affichées, confirmation dans le dialogue.
  await dialog(gp).getByRole('button', { name: 'Valider l’annulation' }).click();
  const freed = await until(
    () =>
      one<{ reserved: number; cancelled: number }>(
        `SELECT reserved_qty AS reserved, cancelled_qty AS cancelled FROM club.order_line
          WHERE club_id = $1 AND tab_id = $2`,
        [fx.id, tabCadres],
      ),
    (r) => r?.cancelled === 1,
  );
  check(
    freed?.cancelled === 1 && freed.reserved === 1,
    '8. Annulation avant remise : 1 bouteille libérée, 1 toujours réservée',
  );

  // 9. Déconnexion d'un serveur avec de l'argent à remettre.
  await nav(w1, '/compte');
  await w1.getByRole('button', { name: 'Se déconnecter' }).click();
  await at(w1, '/avant-deconnexion');
  await w1.getByText('à remettre').first().waitFor({ timeout: T });
  await shot(
    w1,
    'L1B-09a-deconnexion-argent-a-remettre',
    'Avant de se déconnecter : argent à remettre',
  );
  await w1.getByRole('button', { name: 'Remettre l’argent au gérant' }).click();
  await at(w1, '/argent');
  await w1.getByRole('button', { name: /^Remettre .* au gérant$/ }).click();
  await dialog(w1)
    .getByRole('button', { name: /^Déclarer/ })
    .click();
  await w1.getByText('En transit').first().waitFor({ timeout: T });
  await nav(w1, '/avant-deconnexion');
  await w1.getByText('en transit').first().waitFor({ timeout: T });
  await shot(
    w1,
    'L1B-09b-deconnexion-argent-en-transit',
    'Après la remise : argent en transit à son nom',
  );
  check(true, '9. La déconnexion avertit de l’argent détenu puis en transit ; rien n’est perdu');
  await nav(w1, '/accueil');

  // 10. Commande hors ligne d'un produit dont le stock vient d'être épuisé.
  const moetFree = Number(
    (
      await one<{ s: string }>(
        `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.ledger_account a
           JOIN club.account_balance b ON b.club_id = a.club_id AND b.account_id = a.id
          WHERE a.club_id = $1 AND a.kind = 'stock_free' AND a.location_id = $2 AND a.product_id = $3`,
        [fx.id, bar2.shelfId, product('moet').id],
      )
    )?.s ?? 0,
  );
  await nav(w3, `/commande?tab=${ownW3?.id ?? ''}`);
  await chip(w3, 'Comptoir', 'Bar 2').click();
  await k.network(w3, false);
  await nav(w2, `/commande?tab=${tabCadres}`);
  await order(w2, 'Bar 2', [['Moët Impérial 75 cl', moetFree]]);
  await acceptAndServeNo(g2, 'T14');
  await addItems(w3, 'Moët Impérial 75 cl', 1);
  await shot(
    w3,
    'L1B-10a-hors-ligne-stock-perime',
    'Serveur 3 hors ligne : stock d’avant l’épuisement',
    false,
  );
  await w3.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  await at(w3, '/facture');
  await w3.getByText('Sur ce téléphone').first().waitFor({ timeout: T });
  await k.network(w3, true);
  await nav(g2, '/comptoir?f=new');
  await row(g2, 'T12', W3).waitFor({ timeout: 40_000 });
  await row(g2, 'T12', W3).click();
  await g2.getByText('Stock insuffisant à ce comptoir').waitFor({ timeout: T });
  await shot(
    g2,
    'L1B-10b-commande-hors-ligne-epuisee',
    'Bar 2 : commande hors ligne, Moët épuisé entre-temps',
  );
  await g2.getByRole('button', { name: 'Refuser', exact: true }).click();
  await dialog(g2).getByRole('button', { name: 'Refuser et prévenir le serveur' }).click();
  await w3
    .getByText(/Motif : Plus de Moët/)
    .first()
    .waitFor({ timeout: T });
  await shot(w3, 'L1B-10c-serveur-informe', 'Serveur 3 : informé du refus, avec le motif');
  const offline = await until(
    () =>
      one<{ status: string; offline: boolean }>(
        `SELECT l.status, o.captured_offline AS offline FROM club.order_line l
           JOIN club.service_order o ON o.club_id = l.club_id AND o.id = l.order_id
          WHERE l.club_id = $1 AND l.night_id = $2 AND l.product_id = $3 AND o.waiter_member_id = $4`,
        [fx.id, nightId, product('moet').id, fx.waiters[3]],
      ),
    (r) => r?.status === 'refused',
  );
  check(
    offline?.status === 'refused' && offline.offline,
    '10. Commande hors ligne reçue, refusée avec motif (stock épuisé) : aucune sortie de stock',
  );

  // 11. QR compact (un seul QR) et déclaration par code de secours.
  await k.network(w1, false);
  await k.network(gp, false);
  await nav(w1, `/commande?tab=${tabA}`);
  await order(w1, 'Bar 1', [
    ['Skol 65 cl', 2],
    ['Coca-Cola 33 cl', 2],
    ['Red Bull 25 cl', 1],
  ]);
  await w1.getByRole('button', { name: 'QR de la commande' }).first().click();
  await at(w1, '/qr/afficher');
  const qrText = (await w1.locator('[data-qr]').first().getAttribute('data-qr')) ?? '';
  const part = (await w1.locator('[data-part]').first().getAttribute('data-part')) ?? '';
  const code = (await w1.locator('[data-rescue]').first().getAttribute('data-rescue')) ?? '';
  check(
    qrText.startsWith('NX2:') && part === qrText,
    `11. Commande de 3 lignes : un seul QR compact (${String(qrText.length)} caractères)`,
  );
  await shot(w1, 'L1B-11a-qr-unique', 'Un seul QR signé (NX2) et son code de secours');
  await nav(gp, '/qr/lire');
  await gp.getByLabel('Code de secours').fill(code.toLowerCase().replace('-', ' '));
  await gp.getByText(`Code valide : ${code}`).waitFor();
  await gp
    .getByRole('group', { name: 'Nature de la saisie' })
    .getByRole('button', { name: 'Commande' })
    .click();
  await gp.getByRole('button', { name: 'Déclarer' }).click();
  await gp.getByText('Sur ce téléphone').first().waitFor({ timeout: T });
  await shot(
    gp,
    'L1B-11b-declaration-par-code',
    'Gérant hors ligne : déclaration par code (aucun effet)',
  );
  await k.network(gp, true);
  const declared = await until(
    () =>
      one<{ status: string }>(
        'SELECT status FROM club.rescue_declaration WHERE club_id = $1 AND night_id = $2 AND code = $3',
        [fx.id, nightId, code],
      ),
    (r) => r !== undefined,
  );
  check(
    declared?.status === 'pending',
    '11. Déclaration reçue avant la saisie : en attente, rien d’encaissé',
  );
  await k.network(w1, true);
  const matched = await until(
    () =>
      one<{ status: string }>(
        'SELECT status FROM club.rescue_declaration WHERE club_id = $1 AND night_id = $2 AND code = $3',
        [fx.id, nightId, code],
      ),
    (r) => r?.status === 'matched',
  );
  check(matched?.status === 'matched', '11. Saisie signée arrivée : déclaration rapprochée');
  await nav(gp, '/qr/lire');
  await gp.locator('[data-rescue-declaration="matched"]').first().waitFor({ timeout: T });
  await shot(gp, 'L1B-11c-declaration-rapprochee', 'Déclaration rapprochée de la saisie signée');

  // Patronne : supervision des trois comptoirs.
  await nav(boss, '/supervision');
  await boss.getByText(/^(Suivi de la soirée|Synthèse de soirée)$/).waitFor({ timeout: T });
  await shot(
    boss,
    'L1B-12a-supervision-trois-comptoirs',
    'Patronne : supervision, trois comptoirs',
  );
  await boss.getByRole('tab', { name: 'Serveurs' }).click();
  await shot(boss, 'L1B-12b-supervision-serveurs', 'Patronne : ventes et argent par serveur');
  await nav(boss, '/salle');
  await boss.getByRole('button', { name: /^Table T12/ }).click();
  await shot(boss, 'L1B-12c-salle-t12', 'Patronne : T12, deux factures dont une partagée');
} catch (e) {
  await k.failure();
  await k.close('scenario-lot1b.json', { ok: false });
  throw e;
}
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-lot1b.json', {
  ok: true,
  outOfScope: [
    'Changement de table d’un client avec une facture ouverte : S18, Lot 2',
    'Encaissement centralisé de plusieurs comptoirs : S63, formule Pro, Lot 7.1',
  ],
});
console.info(
  `\nLot 1 — deuxième démonstration : 11 scénarios réussis, ${String(k.shots.length)} captures.`,
);

/** Accepte une commande sans la remettre (stock réservé, pas encore sorti). */
async function acceptAndServeNo(p: typeof gp, ...texts: string[]) {
  await nav(p, '/comptoir?f=new');
  await row(p, ...texts).waitFor({ timeout: T });
  await row(p, ...texts).click();
  await p.getByRole('button', { name: 'Accepter la commande' }).click();
  await p.getByRole('button', { name: /^Remettre (les )?\d+/ }).waitFor({ timeout: T });
}
