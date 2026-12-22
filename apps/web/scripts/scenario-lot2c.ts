// Lot 2 · corrections (2) jouées dans l'application réelle (Prestige Club) :
//  1. Remise progressive : 12 commandées, 6 remises → la carte affiche commandées · remises · restantes ;
//     le bouton annonce exactement « Remettre les 6 restantes ».
//  2. Stock insuffisant (12 pour 8) : un geste « Remettre les 8 disponibles », raccourcis du dialogue,
//     saisie directe des quantités ; le manque est refusé avec un motif.
//  3. Téléphone : captures du VIEWPORT réel (haut, milieu, bas) ; aucune action masquée par la navigation basse.
//  4. Mode Rush avec 50 commandes actives, plusieurs serveurs et deux comptoirs : onglets à compteur sur
//     téléphone, colonnes simultanées sur grand écran.
// Prérequis : pnpm demo:setup, API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-lot2c.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/corrections-2'));
const k = await startKit(OUT, 'Prestige');
const { check, log, shot, nav, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const bar1 = need(fx.counters[0], 'Bar 1');
const bar2 = need(fx.counters[1], 'Bar 2');
const product = (key: string) =>
  need(
    fx.products.find((p) => p.key === key),
    key,
  );
const app = createPool(appUrl('dev'), 4);
const must = async (op: OperationEnvelope) => {
  const r = await applyOperation(app, op);
  if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
  return r;
};
const gpDev = new Device(fx.id, fx.headManager);
const holder1 = new Device(fx.id, bar1.holder);
const holder2 = new Device(fx.id, bar2.holder);
const waiters = fx.waiters.slice(0, 6).map((id) => new Device(fx.id, id));
const w = need(waiters[1], 'serveur');
const running = await k.db.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [fx.id],
);
for (const n of running.rows) await must(gpDev.op('night.end_service', { nightId: n.id }));
const nightId = newId();
await must(gpDev.op('night.open', { nightId, label: 'Affluence', openingMode: 'manager' }));
for (const [d, c] of [
  [holder1, bar1],
  [holder2, bar2],
] as const)
  await must(
    d.op('shift.open', {
      shiftId: newId(),
      nightId,
      counterId: c.id,
      holderMemberId: c.holder,
      kind: 'regular',
    }),
  );
const guinness = product('guinness');
const skol = product('skol');
const freeOf = async (shelfId: string, productId: string) =>
  Number(
    (
      await one<{ s: string }>(
        `SELECT coalesce(sum(b.balance), 0) AS s FROM club.account_balance b
           JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
          WHERE a.club_id = $1 AND a.kind = 'stock_free' AND a.location_id = $2 AND a.product_id = $3`,
        [fx.id, shelfId, productId],
      )
    )?.s ?? 0,
  );
const receive = (d: Device, shelfId: string, p: { id: string; unitCostFg: number }, qty: number) =>
  must(
    d.op('stock.receive', {
      receiptId: newId(),
      locationId: shelfId,
      lines: [{ productId: p.id, qty, unitCostFg: p.unitCostFg }],
    }),
  );
await receive(holder1, bar1.shelfId, guinness, 200);
await receive(holder2, bar2.shelfId, guinness, 100);
// Skol au Bar 1 : exactement 8 disponibles (recette de la rupture 12 pour 8).
{
  const free = await freeOf(bar1.shelfId, skol.id);
  if (free < 8) await receive(holder1, bar1.shelfId, skol, 8 - free);
  if (free > 8) {
    const lineId = newId();
    await must(
      w.op('order.create', {
        orderId: newId(),
        nightId,
        counterId: bar1.id,
        tab: { tabId: newId(), isNew: true, tableId: need(fx.tables[0], 'table').id },
        lines: [{ lineId, saleFormatId: skol.formatId, qty: free - 8 }],
      }),
    );
    await must(
      holder1.op('line.serve', {
        items: [{ lineId, acceptQty: free - 8, deliverQty: free - 8, deliveryId: newId() }],
      }),
    );
  }
}
const order = async (
  dev: Device,
  counterId: string,
  formatId: string,
  qty: number,
  tableIndex: number,
) => {
  const lineId = newId();
  const orderId = newId();
  const tabId = newId();
  await must(
    dev.op('order.create', {
      orderId,
      nightId,
      counterId,
      tab: { tabId, isNew: true, tableId: need(fx.tables[tableIndex % fx.tables.length], 't').id },
      lines: [{ lineId, saleFormatId: formatId, qty }],
    }),
  );
  return { lineId, orderId, tabId };
};

const gp = await k.device('gerant-bar1', 'phone');
const w1 = await k.device('serveur1', 'phone');
const PHONE = { width: 390, height: 844 };
await gp.setViewportSize(PHONE);
await w1.setViewportSize({ width: 320, height: 640 });

/** Aucune action masquée : au bas de la page, la dernière action se trouve au-dessus de la navigation basse. */
async function lastActionClear(page: typeof gp, what: string) {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    const nav = document.querySelector('.nx-bottomnav');
    const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
    const buttons = [...document.querySelectorAll('main button, .nx-page button')].filter(
      (b) => (b as HTMLElement).offsetParent !== null,
    );
    const last = buttons.at(-1)?.getBoundingClientRect();
    return { navTop, lastBottom: last?.bottom ?? 0, vh: window.innerHeight };
  });
  check(
    r.lastBottom <= r.navTop + 0.5,
    `${what} : dernière action visible au-dessus de la navigation (${String(Math.round(r.lastBottom))} ≤ ${String(Math.round(r.navTop))})`,
  );
}
/** Trois captures du viewport réel : haut, milieu, bas. */
async function scrollShots(page: typeof gp, base: string, title: string) {
  const h = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  for (const [pos, label] of [
    [0, 'haut'],
    [Math.round(h / 2), 'milieu'],
    [h, 'bas'],
  ] as const) {
    await page.evaluate((y) => {
      window.scrollTo(0, y);
    }, pos);
    await shot(page, `${base}-${label}`, `${title} · ${label} de page (viewport réel)`, false);
  }
}

try {
  await k.signIn(gp, k.acc('prestigeGerant'));
  await k.signIn(w1, k.acc('prestigeServeur'));

  // 1. Remise progressive : 12 commandées, 6 remises.
  const prog = await order(w, bar1.id, guinness.formatId, 12, 1);
  await must(
    holder1.op('line.serve', {
      items: [{ lineId: prog.lineId, acceptQty: 12, deliverQty: 6, deliveryId: newId() }],
    }),
  );
  await nav(gp, `/comptoir?f=deliver&id=${prog.orderId}`);
  const facts = gp.locator('.nx-line [data-qty-facts]').first();
  await facts.waitFor({ timeout: T });
  const ft = await facts.innerText();
  check(
    ft.includes('12') && ft.includes('6 remises') && ft.includes('6 restantes'),
    `1. Quantités détaillées : « ${ft.replace(/\s+/g, ' ')} »`,
  );
  const btn = gp.getByRole('button', { name: 'Remettre les 6 restantes' });
  await btn.waitFor({ timeout: T });
  check(true, '1. Le bouton annonce exactement la quantité remise : « Remettre les 6 restantes »');
  await btn.scrollIntoViewIfNeeded();
  await shot(
    gp,
    'D1-01-remise-progressive-390',
    'Remise progressive : 6 remises, 6 restantes',
    false,
  );
  await btn.click();
  const l1 = await until(
    () =>
      one<{ delivered_qty: number; reserved_qty: number }>(
        'SELECT delivered_qty, reserved_qty FROM club.order_line WHERE id = $1',
        [prog.lineId],
      ),
    (r) => r?.delivered_qty === 12,
  );
  check(l1?.reserved_qty === 0, '1. Remise du reste : 12 remises, plus rien de réservé');

  // 2. Stock insuffisant : 12 Skol pour 8 disponibles.
  const short = await order(w, bar1.id, skol.formatId, 12, 2);
  await nav(gp, `/comptoir?f=new&id=${short.orderId}`);
  const one8 = gp.getByRole('button', { name: /^Remettre les 8 disponibles/ });
  await one8.waitFor({ timeout: T });
  await one8.scrollIntoViewIfNeeded();
  await shot(
    gp,
    'D2-01-rupture-un-geste',
    'Rupture : « Remettre les 8 disponibles » en un geste',
    false,
  );
  await gp.getByRole('button', { name: /^Choisir les quantités/ }).click();
  const box = dialog(gp);
  await box.getByRole('button', { name: 'Réserver le disponible (8)' }).click();
  await box.getByRole('button', { name: 'Accepter et réserver 8' }).waitFor({ timeout: T });
  check(true, '2. Raccourci « Réserver le disponible » : 8 acceptées, 0 remise');
  const input = box.getByRole('textbox', { name: /^Saisir · Quantité acceptée/ });
  await input.fill('5');
  await box.getByRole('button', { name: 'Accepter et réserver 5' }).waitFor({ timeout: T });
  check(true, '2. Saisie directe de la quantité (5) sans appuis répétés');
  await box.getByRole('button', { name: 'Remettre le disponible (8)' }).click();
  await shot(gp, 'D2-02-rupture-raccourcis', 'Rupture : raccourcis et saisie directe', false);
  await box.getByRole('button', { name: 'Annuler' }).click();
  await one8.click();
  const l2 = await until(
    () =>
      one<{ delivered_qty: number; refused_qty: number; refuse_reason: string | null }>(
        'SELECT delivered_qty, refused_qty, refuse_reason FROM club.order_line WHERE id = $1',
        [short.lineId],
      ),
    (r) => r?.delivered_qty === 8,
  );
  check(
    l2?.refused_qty === 4 && (l2.refuse_reason ?? '').startsWith('Stock insuffisant au'),
    `2. 8 remises, 4 refusées avec motif (« ${l2?.refuse_reason ?? ''} »)`,
  );

  // 3. Téléphone : viewport réel, la navigation basse ne masque aucune action.
  const late = await order(w, bar1.id, guinness.formatId, 3, 3);
  await nav(gp, `/comptoir?f=new&id=${late.orderId}`);
  await gp.getByRole('button', { name: /^Accepter et remettre 3/ }).waitFor({ timeout: T });
  await scrollShots(gp, 'D3-comptoir-390', 'Comptoir (390 px)');
  await lastActionClear(gp, '3. Comptoir 390 px');
  await must(
    holder1.op('line.serve', {
      items: [{ lineId: late.lineId, acceptQty: 3, deliverQty: 3, deliveryId: newId() }],
    }),
  );
  // Commande du serveur connecté (prestigeServeur = serveur n° 2 des fixtures).
  const mine = await order(w, bar1.id, guinness.formatId, 2, 4);
  await must(
    holder1.op('line.serve', {
      items: [{ lineId: mine.lineId, acceptQty: 2, deliverQty: 2, deliveryId: newId() }],
    }),
  );
  // Les saisies du comptoir faites ici en base ne réveillent pas le téléphone : on rouvre la facture.
  const pay = w1.getByRole('button', { name: /^Encaisser en espèces/ });
  for (let i = 0; i < 6 && !(await pay.isVisible()); i++) {
    await nav(w1, '/commandes');
    await w1.waitForTimeout(1500);
    await nav(w1, `/facture?id=${mine.tabId}`);
    await w1.waitForTimeout(1000);
  }
  await pay.waitFor({ timeout: T });
  await scrollShots(w1, 'D3-facture-320', 'Facture (320 px)');
  await lastActionClear(w1, '3. Facture 320 px');

  // 4. Mode Rush : 50 commandes actives, six serveurs, deux comptoirs.
  log('4. Saisie de 50 commandes (40 au Bar 1, 10 au Bar 2) par six serveurs');
  const rush: { lineId: string }[] = [];
  for (let i = 0; i < 50; i++) {
    const dev = need(waiters[i % waiters.length], 'serveur');
    rush.push(await order(dev, i < 40 ? bar1.id : bar2.id, guinness.formatId, 1 + (i % 3), i));
  }
  // Un tiers des commandes du Bar 1 déjà acceptées : elles attendent la remise.
  for (const r of rush.slice(0, 14))
    await must(holder1.op('line.decide', { decisions: [{ lineId: r.lineId, accept: true }] }));
  await nav(gp, '/comptoir?f=new');
  const t0 = Date.now();
  await gp.getByRole('switch', { name: 'Mode Rush' }).click();
  await gp.locator('[data-rush-tabs]').waitFor({ timeout: T });
  const ms = Date.now() - t0;
  let counts: string[] = [];
  const nb = (label: string) =>
    Number(/(\d+)/.exec(counts.find((c) => c.startsWith(label)) ?? '')?.[1] ?? 0);
  // Saisies faites ici directement en base : on rouvre l'écran jusqu'à recevoir l'état à jour.
  for (let i = 0; i < 10; i++) {
    counts = await gp.locator('[data-rush-tabs] .nx-chips button').allInnerTexts();
    if (nb('Nouvelles') === 26 && nb('À remettre') === 14) break;
    await nav(gp, '/accueil');
    await gp.waitForTimeout(1500);
    await nav(gp, '/comptoir?f=new');
    await gp.locator('[data-rush-tabs]').waitFor({ timeout: T });
  }
  check(
    nb('Nouvelles') === 26 && nb('À remettre') === 14,
    `4. Téléphone : onglets à compteur (Nouvelles ${String(nb('Nouvelles'))}, À remettre ${String(nb('À remettre'))}), affichage en ${String(ms)} ms ; Bar 2 non mélangé`,
  );
  await shot(
    gp,
    'D4-01-rush-telephone-nouvelles',
    'Rush sur téléphone : onglet Nouvelles (26)',
    false,
  );
  await gp.locator('[data-rush-tabs] .nx-chips button', { hasText: 'À remettre' }).click();
  await shot(
    gp,
    'D4-02-rush-telephone-a-remettre',
    'Rush sur téléphone : onglet À remettre (14)',
    false,
  );
  await lastActionClear(gp, '4. Rush téléphone');
  await gp.setViewportSize({ width: 1440, height: 900 });
  await gp.locator('.nx-qboard:not(.nx-qboard--tabs)').waitFor({ timeout: T });
  const cols = await gp.locator('.nx-qcol:not([data-col="watch"])').count();
  check(cols === 3, '4. Grand écran : trois colonnes simultanées');
  await shot(gp, 'D4-03-rush-grand-ecran', 'Rush sur grand écran : 50 commandes actives', false);
  await gp.getByRole('switch', { name: 'Mode Rush' }).click();

  // 5. Vente directe (Indigo-03) : recherche, panier permanent, montant reçu, monnaie, un seul geste.
  const directBefore = await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM club.service_order WHERE night_id = $1 AND kind = 'direct'",
    [nightId],
  );
  await nav(gp, '/comptoir/vente');
  await gp.getByRole('textbox', { name: 'Rechercher une boisson' }).fill('guin');
  const add = gp
    .locator('.nx-pgrid')
    .getByRole('button', { name: `Ajouter un · ${guinness.name}` });
  await add.click();
  await add.click();
  await gp.getByRole('textbox', { name: 'Rechercher une boisson' }).fill('');
  const quick = gp.locator('[data-cart] .nx-dcart__quick button');
  await quick.nth(1).click();
  const change = await gp.locator('[data-cart] [data-change]').innerText();
  check(/\d/.test(change), `5. Monnaie à rendre affichée (« ${change.replace(/\s+/g, ' ')} »)`);
  await shot(
    gp,
    'D5-01-vente-directe-grand-ecran',
    'Vente directe : grille, panier permanent, monnaie',
    false,
  );
  await gp
    .locator('[data-cart]')
    .getByRole('button', { name: /^Encaisser et remettre/ })
    .click();
  const directAfter = await until(
    () =>
      one<{ n: number }>(
        "SELECT count(*)::int AS n FROM club.service_order WHERE night_id = $1 AND kind = 'direct'",
        [nightId],
      ),
    (r) => (r?.n ?? 0) === (directBefore?.n ?? 0) + 1,
  );
  check(
    (directAfter?.n ?? 0) === (directBefore?.n ?? 0) + 1,
    '5. « Encaisser et remettre » : une seule vente directe enregistrée',
  );
  await gp.setViewportSize(PHONE);
  await nav(gp, '/comptoir/vente');
  await gp
    .getByRole('button', { name: `Ajouter un · ${guinness.name}` })
    .first()
    .click();
  await shot(
    gp,
    'D5-02-vente-directe-telephone',
    'Vente directe sur téléphone : panier permanent',
    false,
  );
  await lastActionClear(gp, '5. Vente directe téléphone');
  await gp.locator('[data-cartbar]').getByRole('button', { name: 'Encaisser' }).click();
  await gp.locator('.nx-dsale__sheet [data-cart]').waitFor({ timeout: T });
  await shot(
    gp,
    'D5-03-vente-directe-panier',
    'Vente directe sur téléphone : panier et encaissement',
    false,
  );
  await gp.getByRole('button', { name: 'Fermer' }).click();
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-lot2c.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-lot2c.json', { ok: true });
console.info(`\nLot 2 · corrections (2) : scénario réussi, ${String(k.shots.length)} captures.`);
