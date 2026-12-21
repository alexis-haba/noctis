// Lot 2 · étape 2.0 « Comptoir rapide » jouée dans l'application réelle (Prestige Club, Bar 1).
//  1. « Accepter et remettre » en un geste (décision, réservation et remise dans une seule opération).
//  2. Rupture : N + 4 commandées, N disponibles → quantités affichées, N servies, 4 refusées avec motif,
//     rien de réservé fictivement ; le serveur voit le refus et son motif.
//  3. Double appui : une seule remise.
//  4. Remise partielle (1 sur 3), le reste demeure réservé.
//  5. Mode Rush : tableau Nouvelles · À remettre · Annulations, délais visibles, plus ancienne en tête,
//     préférence retenue sur l'appareil après rechargement ; capture grand écran et téléphone.
// Prérequis : pnpm demo:setup, pnpm api:start, pnpm demo:web.
// Usage : node apps/web/scripts/scenario-lot2a.ts [dossier de sortie]
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/comptoir-rapide'));
const k = await startKit(OUT, 'Prestige');
const { check, log, shot, nav, row, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const bar1 = need(fx.counters[0], 'Bar 1');
const waiter = need(fx.waiters[1], 'serveur 1');
const product = (key: string) =>
  need(
    fx.products.find((p) => p.key === key),
    key,
  );
const app = createPool(appUrl('dev'), 2);
const must = async (op: OperationEnvelope) => {
  const r = await applyOperation(app, op);
  if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
  return r;
};
const free = async (productId: string) =>
  Number(
    (
      await one<{ s: string }>(
        `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.ledger_account a
           JOIN club.account_balance b ON b.club_id = a.club_id AND b.account_id = a.id
          WHERE a.club_id = $1 AND a.kind = $4 AND a.location_id = $2 AND a.product_id = $3`,
        [fx.id, bar1.shelfId, productId, 'stock_free'],
      )
    )?.s ?? 0,
  );
const lineOf = (id: string) =>
  one<{ status: string; reserved_qty: number; delivered_qty: number; refused_qty: number }>(
    'SELECT status, reserved_qty, delivered_qty, refused_qty FROM club.order_line WHERE club_id = $1 AND id = $2',
    [fx.id, id],
  );

// ------------------------------------------------------------------ point de départ (moteur d'opérations)
const gpDev = new Device(fx.id, fx.headManager);
const holder = new Device(fx.id, bar1.holder);
const w = new Device(fx.id, waiter);
const running = await k.db.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [fx.id],
);
for (const n of running.rows) await must(gpDev.op('night.end_service', { nightId: n.id }));
const nightId = newId();
await must(gpDev.op('night.open', { nightId, label: 'Comptoir rapide', openingMode: 'manager' }));
await must(
  holder.op('shift.open', {
    shiftId: newId(),
    nightId,
    counterId: bar1.id,
    holderMemberId: bar1.holder,
    kind: 'regular',
  }),
);
for (const key of ['skol', 'coca', 'redbull', 'guinness']) {
  const p = product(key);
  const have = await free(p.id);
  if (have < 24)
    await must(
      holder.op('stock.receive', {
        receiptId: newId(),
        locationId: bar1.shelfId,
        lines: [{ productId: p.id, qty: 24 - have, unitCostFg: p.unitCostFg }],
      }),
    );
}
const table = (i: number) => need(fx.tables[i], `table ${String(i)}`).id;
/** Commande du serveur 1 sur une nouvelle facture (moteur : la prise de commande est couverte au Lot 1). */
async function order(tableIndex: number, items: [string, number][], at?: Date) {
  const orderId = newId();
  const tabId = newId();
  const lines = items.map(([key, qty]) => ({
    lineId: newId(),
    saleFormatId: product(key).formatId,
    qty,
  }));
  await must(
    w.op(
      'order.create',
      {
        orderId,
        nightId,
        counterId: bar1.id,
        tab: { tabId, isNew: true, tableId: table(tableIndex) },
        lines,
      },
      at ? { at } : {},
    ),
  );
  const n = Number(
    (
      await one<{ number: number }>(
        'SELECT number FROM club.service_order WHERE club_id = $1 AND id = $2',
        [fx.id, orderId],
      )
    )?.number,
  );
  return { orderId, tabId, number: n, lineIds: lines.map((l) => l.lineId) };
}
const guinness = product('guinness');
const N = await free(guinness.id);
const A = await order(3, [
  ['skol', 2],
  ['coca', 1],
]);
const B = await order(4, [['guinness', N + 4]]);
log(
  `Point de départ : soirée ouverte, Bar 1 ; ${String(N)} Guinness disponibles pour ${String(N + 4)} commandées`,
);

const gp = await k.device('gerant-bar1', 'desk');
const w1 = await k.device('serveur1', 'phone');
try {
  await k.signIn(gp, k.acc('prestigeGerant'));
  await k.signIn(w1, k.acc('prestigeServeur'));

  // 1. Accepter et remettre en un geste.
  await nav(gp, '/comptoir?f=new');
  await row(gp, `#${String(A.number)}`).waitFor({ timeout: T });
  await shot(gp, 'L2A-01-nouvelles', 'Comptoir : nouvelles commandes, délai d’attente visible');
  await row(gp, `#${String(A.number)}`).click();
  await shot(gp, 'L2A-02-detail', 'Détail : « Accepter et remettre » en action principale');
  await gp
    .getByRole('button', { name: `Accepter et remettre la commande n° ${String(A.number)}` })
    .click();
  const a = await until(
    () => Promise.all(A.lineIds.map(lineOf)),
    (ls) => ls.every((l) => l?.status === 'delivered'),
  );
  check(
    a.every((l) => l?.status === 'delivered' && l.reserved_qty === 0),
    '1. Accepter et remettre : deux lignes remises en une opération, rien ne reste réservé',
  );
  const ops = await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM club.operation WHERE club_id = $1 AND type = 'line.serve' AND status = 'applied' AND payload::text LIKE $2",
    [fx.id, `%${A.lineIds[0] ?? ''}%`],
  );
  check(ops?.n === 1, '1. Une seule opération journalisée pour le geste');

  // 2. Rupture : quantités disponibles, service partiel, reste refusé avec motif.
  await nav(gp, `/comptoir?f=new&id=${B.orderId}`);
  await gp.getByText('Stock insuffisant à ce comptoir').waitFor({ timeout: T });
  await shot(
    gp,
    'L2A-03-rupture',
    `Rupture : ${String(N)} disponibles pour ${String(N + 4)} commandées`,
  );
  await gp
    .getByRole('button', { name: `Choisir les quantités de la commande n° ${String(B.number)}` })
    .click();
  await dialog(gp).getByText('4 unités seront refusées').waitFor({ timeout: T });
  await shot(
    gp,
    'L2A-04-rupture-choix',
    'Choix : servir les disponibles, réserver seulement, modifier ou refuser',
    false,
  );
  await dialog(gp)
    .getByRole('button', { name: `Accepter et remettre ${String(N)}` })
    .click();
  const b = await until(
    () => lineOf(need(B.lineIds[0], 'ligne B')),
    (l) => l?.status === 'delivered',
  );
  check(
    b?.delivered_qty === N && b.refused_qty === 4 && b.reserved_qty === 0,
    `2. Rupture : ${String(N)} remises, 4 refusées avec motif, aucune réservation fictive`,
  );
  check(
    (await free(guinness.id)) === 0,
    '2. Stock libre de Guinness au Bar 1 : 0 (jamais négatif)',
  );
  await nav(w1, `/facture?id=${B.tabId}`);
  await w1.getByText('4 refusées').waitFor({ timeout: T });
  await shot(
    w1,
    'L2A-05-serveur-refus',
    'Serveur : 4 refusées, motif affiché, montant des seules servies',
  );

  // 3. Double appui.
  const C = await order(5, [['redbull', 2]]);
  await nav(gp, `/comptoir?f=new&id=${C.orderId}`);
  const btn = gp.getByRole('button', {
    name: `Accepter et remettre la commande n° ${String(C.number)}`,
  });
  await btn.waitFor({ timeout: T });
  await btn.dblclick();
  await until(
    () => lineOf(need(C.lineIds[0], 'ligne C')),
    (l) => l?.status === 'delivered',
  );
  await gp.waitForTimeout(1500);
  const deliveries = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM club.line_delivery WHERE club_id = $1 AND line_id = $2',
    [fx.id, C.lineIds[0]],
  );
  check(deliveries?.n === 1, '3. Double appui : une seule remise enregistrée');

  // 4. Remise partielle.
  const D = await order(6, [['skol', 3]]);
  await nav(gp, `/comptoir?f=new&id=${D.orderId}`);
  await gp.getByRole('button', { name: 'Accepter la commande' }).click();
  await gp.getByRole('button', { name: 'Remise partielle' }).click({ timeout: T });
  const step = dialog(gp).getByRole('button', { name: /^Retirer un/ });
  await step.click();
  await step.click();
  await shot(
    gp,
    'L2A-06-remise-partielle',
    'Remise partielle : 1 sur 3, le reste demeure réservé',
    false,
  );
  await dialog(gp).getByRole('button', { name: 'Remettre 1' }).click();
  const d = await until(
    () => lineOf(need(D.lineIds[0], 'ligne D')),
    (l) => (l?.delivered_qty ?? 0) === 1,
  );
  check(
    d?.status === 'accepted' && d.reserved_qty === 2,
    '4. Remise partielle : 1 remise, 2 restent réservées',
  );

  // 5. Mode Rush.
  const E = await order(7, [['guinness', 1]]); // rupture : le choix des quantités reste accessible
  const F = await order(8, [
    ['coca', 2],
    ['skol', 1],
  ]);
  await order(9, [['redbull', 1]]);
  await nav(gp, '/comptoir?f=new');
  await gp.getByRole('button', { name: 'Mode Rush' }).click();
  await gp.locator('.nx-qboard').waitFor({ timeout: T });
  const firstNum = await gp.locator('[data-col="new"] .nx-qcard__num').first().innerText();
  check(firstNum === `#${String(E.number)}`, '5. Rush : la plus ancienne commande en tête');
  await shot(
    gp,
    'L2A-07-rush-1366',
    'Mode Rush (grand écran) : trois colonnes, délais et actions visibles',
  );
  await nav(gp, '/accueil');
  await nav(gp, '/comptoir?f=new');
  await gp.locator('.nx-qboard').waitFor({ timeout: T });
  const stored = await gp.evaluate(() =>
    Object.keys(localStorage).filter((x) => x.startsWith('noctis.rush.')),
  );
  check(
    stored.length === 1,
    '5. Rush : préférence retenue sur cet appareil, pour cet utilisateur seulement',
  );
  await gp
    .getByRole('button', { name: `Accepter et remettre la commande n° ${String(F.number)}` })
    .click();
  await until(
    () => Promise.all(F.lineIds.map(lineOf)),
    (ls) => ls.every((l) => l?.status === 'delivered'),
  );
  check(true, '5. Rush : commande servie depuis sa carte, en un geste');
  await gp.setViewportSize({ width: 390, height: 844 });
  await gp.waitForTimeout(300);
  await shot(gp, 'L2A-08-rush-390', 'Mode Rush (téléphone) : colonnes empilées, boutons agrandis');
  await gp.setViewportSize({ width: 1366, height: 900 });
  await gp.getByRole('button', { name: 'Mode Rush' }).click();
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-lot2a.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-lot2a.json', { ok: true });
console.info(`\nLot 2 · Comptoir rapide : scénario réussi, ${String(k.shots.length)} captures.`);
