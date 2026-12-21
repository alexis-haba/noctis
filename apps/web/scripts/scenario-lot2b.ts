// Lot 2 · corrections prioritaires jouées dans l'application réelle (Prestige Club, Bar 1).
//  1. Changement de table pendant une commande : un serveur quitte T12 (ordinaire), panier rempli, pour
//     une table VIP. Le panier n'est jamais reporté ; retour possible ; abandon explicite ; la commande VIP
//     porte la table VIP et le tarif VIP figé par le serveur central.
//  2. Bouton d'encaissement lisible à 320 px.
//  3. Remise progressive : 12 commandées, 12 disponibles, 6 récupérées → 6 restent réservées, rien de refusé.
//  4. Mode Rush désactivé puis activé (téléphone).
// Prérequis : pnpm demo:setup, API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-lot2b.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/corrections'));
const k = await startKit(OUT, 'Prestige');
const { check, log, shot, nav, dialog, one, until } = k;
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
const gpDev = new Device(fx.id, fx.headManager);
const holder = new Device(fx.id, bar1.holder);
const w = new Device(fx.id, waiter);
const running = await k.db.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [fx.id],
);
for (const n of running.rows) await must(gpDev.op('night.end_service', { nightId: n.id }));
const nightId = newId();
await must(gpDev.op('night.open', { nightId, label: 'Corrections', openingMode: 'manager' }));
await must(
  holder.op('shift.open', {
    shiftId: newId(),
    nightId,
    counterId: bar1.id,
    holderMemberId: bar1.holder,
    kind: 'regular',
  }),
);
const skol = product('skol');
const guinness = product('guinness');
for (const p of [skol, guinness])
  await must(
    holder.op('stock.receive', {
      receiptId: newId(),
      locationId: bar1.shelfId,
      lines: [{ productId: p.id, qty: 30, unitCostFg: p.unitCostFg }],
    }),
  );
const ordinary = need(
  fx.tables.find((t) => !t.vip),
  'table ordinaire',
);
const vip = need(
  fx.tables.find((t) => t.vip),
  'table VIP',
);
log(`Point de départ : soirée ouverte ; ${ordinary.label} (ordinaire) et ${vip.label} (VIP)`);

const w1 = await k.device('serveur1', 'phone');
const gp = await k.device('gerant-bar1', 'desk');
try {
  await k.signIn(w1, k.acc('prestigeServeur'));
  await k.signIn(gp, k.acc('prestigeGerant'));

  // 1. Changement de table avec un panier rempli.
  const ordersBefore = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM club.service_order WHERE club_id = $1 AND night_id = $2',
    [fx.id, nightId],
  );
  await nav(w1, `/commande?table=${ordinary.id}`);
  await w1.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click({ timeout: T });
  await w1.getByRole('button', { name: `Ajouter un · ${skol.name}` }).click({ timeout: T });
  await w1.getByRole('button', { name: `Ajouter un · ${skol.name}` }).click();
  await w1.locator('[data-dest]').waitFor({ timeout: T });
  check(
    (await w1.locator('[data-dest]').innerText()).includes(ordinary.label),
    `1. Destination rappelée avant l'envoi : ${ordinary.label}`,
  );
  await shot(w1, 'C1-01-panier-table-ordinaire', `Panier de 2 Skol pour ${ordinary.label}`, false);
  await nav(w1, `/commande?table=${vip.id}`); // le serveur part vers une table VIP
  await w1.locator('[data-cart-guard]').waitFor({ timeout: T });
  await shot(
    w1,
    'C1-02-garde-panier',
    'Changement de table : le panier n’est jamais reporté, choix explicite',
    false,
  );
  await w1.getByRole('button', { name: 'Revenir à la commande en cours' }).click();
  await w1.locator('[data-dest]').waitFor({ timeout: T });
  check(
    (await w1.locator('[data-dest]').innerText()).includes(ordinary.label),
    `1. Retour : panier intact, toujours pour ${ordinary.label}`,
  );
  await nav(w1, `/commande?table=${vip.id}`);
  await w1.getByRole('button', { name: 'Abandonner ce panier' }).click({ timeout: T });
  await w1.getByRole('button', { name: 'Nouvelle facture sur cette table' }).click({ timeout: T });
  await w1.getByRole('button', { name: `Ajouter un · ${skol.name}` }).click({ timeout: T });
  const dest = await w1.locator('[data-dest]').innerText();
  check(
    dest.includes(vip.label) && dest.includes('tarif VIP') && !dest.includes(ordinary.label),
    `1. Après abandon : destination ${vip.label}, tarif VIP annoncé`,
  );
  check(
    (await w1.locator('.nx-cartbar').innerText()).includes('1 article'),
    '1. Le panier de la table ordinaire n’a pas été reporté (1 article)',
  );
  await shot(w1, 'C1-03-panier-vip', `Nouvelle commande ${vip.label} : tarif VIP`, false);
  await w1.getByRole('button', { name: 'Envoyer au comptoir' }).click();
  const sent = await until(
    () =>
      one<{ table_id: string; unit_price_fg: string }>(
        `SELECT t.table_id, l.unit_price_fg FROM club.order_line l JOIN club.tab t ON t.club_id = l.club_id AND t.id = l.tab_id
          WHERE l.club_id = $1 AND l.night_id = $2 ORDER BY l.id DESC LIMIT 1`,
        [fx.id, nightId],
      ),
    (r) => r !== undefined,
  );
  check(
    sent?.table_id === vip.id && Number(sent.unit_price_fg) === skol.vipPriceFg,
    `1. Commande enregistrée sur ${vip.label} au tarif VIP (${String(skol.vipPriceFg)} FG)`,
  );
  const ordersAfter = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM club.service_order WHERE club_id = $1 AND night_id = $2',
    [fx.id, nightId],
  );
  check(
    (ordersAfter?.n ?? 0) - (ordersBefore?.n ?? 0) === 1,
    '1. Une seule commande : aucune pour la table quittée',
  );

  // 2. Bouton d'encaissement à 320 px (il apparaît une fois la ligne acceptée par le comptoir).
  const vipLine = await one<{ id: string }>(
    `SELECT l.id FROM club.order_line l JOIN club.tab t ON t.club_id = l.club_id AND t.id = l.tab_id
      WHERE l.club_id = $1 AND t.table_id = $2 AND l.night_id = $3`,
    [fx.id, vip.id, nightId],
  );
  await must(
    holder.op('line.serve', {
      items: [
        {
          lineId: need(vipLine?.id, 'ligne VIP'),
          acceptQty: 1,
          deliverQty: 1,
          deliveryId: newId(),
        },
      ],
    }),
  );
  await at320(async () => {
    await w1.getByRole('button', { name: /^Encaisser en espèces/ }).waitFor({ timeout: T });
    const box = await w1.getByRole('button', { name: /^Encaisser en espèces/ }).boundingBox();
    check(
      box !== null && box.width <= 320 && box.height >= 48,
      '2. Bouton d’encaissement entier à 320 px',
    );
    await shot(w1, 'C2-01-encaissement-320', 'Facture à 320 px : bouton d’encaissement lisible');
  });

  // 3. Remise progressive.
  const tabId = newId();
  const lineId = newId();
  await must(
    w.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      tab: { tabId, isNew: true, tableId: ordinary.id },
      lines: [{ lineId, saleFormatId: guinness.formatId, qty: 12 }],
    }),
  );
  const num = await one<{ number: number }>(
    'SELECT o.number FROM club.service_order o JOIN club.order_line l ON l.club_id = o.club_id AND l.order_id = o.id WHERE l.id = $1',
    [lineId],
  );
  await nav(gp, '/comptoir?f=new');
  await gp
    .locator('.nx-orow')
    .filter({ hasText: `#${String(num?.number)}` })
    .click({ timeout: T });
  await gp.getByRole('button', { name: 'Remise progressive' }).click({ timeout: T });
  const fewer = dialog(gp).getByRole('button', { name: /^Retirer un · Remises maintenant/ });
  for (let i = 0; i < 6; i++) await fewer.click();
  await dialog(gp).getByText('6 restent réservées').waitFor({ timeout: T });
  await shot(
    gp,
    'C3-01-remise-progressive',
    '12 disponibles : 6 remises, 6 restent réservées',
    false,
  );
  await dialog(gp).getByRole('button', { name: 'Remettre 6, réserver 6' }).click();
  const l = await until(
    () =>
      one<{ reserved_qty: number; delivered_qty: number; refused_qty: number }>(
        'SELECT reserved_qty, delivered_qty, refused_qty FROM club.order_line WHERE id = $1',
        [lineId],
      ),
    (r) => (r?.delivered_qty ?? 0) === 6,
  );
  check(
    l?.reserved_qty === 6 && l.refused_qty === 0,
    '3. Remise progressive : 6 remises, 6 réservées, 0 refusée',
  );

  // D54 : fin prévue et autorisation hors ligne, présentées séparément.
  await nav(gp, '/soiree/ouvrir');
  await gp.locator('[data-planned-end]').waitFor({ timeout: T });
  check(
    (await gp.locator('[data-planned-end]').innerText()).includes('Fin prévue'),
    'D54 : fin prévue affichée, distincte de l’autorisation hors ligne',
  );
  await shot(
    gp,
    'C5-01-fin-prevue',
    'Soirée : fin prévue et travail hors ligne autorisé (D54)',
    false,
  );

  // D58 : annulation après remise d'une ligne payée (devenir obligatoire, remboursement confirmé).
  const cTab = newId();
  const cLine = newId();
  await must(
    w.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      tab: { tabId: cTab, isNew: true, tableId: ordinary.id },
      lines: [{ lineId: cLine, saleFormatId: skol.formatId, qty: 2 }],
    }),
  );
  await must(
    holder.op('line.serve', {
      items: [{ lineId: cLine, acceptQty: 2, deliverQty: 2, deliveryId: newId() }],
    }),
  );
  const price = need(
    await one<{ p: number }>('SELECT unit_price_fg::int AS p FROM club.order_line WHERE id = $1', [
      cLine,
    ]),
    'prix figé',
  ).p;
  await must(
    holder.op('payment.record', {
      paymentId: newId(),
      tabId: cTab,
      method: 'cash',
      amountFg: 2 * price,
      allocations: [{ lineId: cLine, amountFg: 2 * price }],
    }),
  );
  await must(
    w.op('line.cancel_request', {
      requestId: newId(),
      lineId: cLine,
      qty: 1,
      reason: 'Bouteille renversée par le client',
    }),
  );
  const cNum = await one<{ number: number }>(
    'SELECT o.number FROM club.service_order o JOIN club.order_line l ON l.club_id = o.club_id AND l.order_id = o.id WHERE l.id = $1',
    [cLine],
  );
  await nav(gp, '/comptoir?f=cancel');
  await gp
    .locator('.nx-orow')
    .filter({ hasText: `#${String(cNum?.number)}` })
    .click({ timeout: T });
  await gp.getByRole('button', { name: 'Valider l’annulation' }).first().click({ timeout: T });
  const box = dialog(gp);
  await box.locator('[data-cancel-outcome]').waitFor({ timeout: T });
  const confirm = box.getByRole('button', { name: /^Valider et rembourser/ });
  check(
    await confirm.isDisabled(),
    'D58 : validation bloquée tant que le devenir n’est pas choisi',
  );
  await box.getByRole('button', { name: 'Cassé' }).click();
  await box.locator('[data-impact]').waitFor({ timeout: T });
  check(
    (await box.locator('[data-impact]').innerText()).includes('Perte « casse »'),
    'D58 : conséquences physiques et financières affichées avant la confirmation',
  );
  await shot(
    gp,
    'C6-01-annulation-apres-remise',
    'D58 : devenir du produit et remboursement',
    false,
  );
  await confirm.click();
  const c = await until(
    () =>
      one<{ outcome: string; refund_fg: number }>(
        'SELECT outcome, refund_fg::int AS refund_fg FROM club.line_cancellation WHERE line_id = $1',
        [cLine],
      ),
    (r) => r !== undefined,
  );
  check(
    c?.outcome === 'broken' && c.refund_fg === price,
    `D58 : casse enregistrée, ${String(price)} FG remboursés depuis la caisse`,
  );

  // 4. Mode Rush désactivé puis activé, sur téléphone.
  await gp.setViewportSize({ width: 390, height: 844 });
  await nav(gp, '/comptoir?f=deliver');
  await shot(gp, 'C4-01-rush-desactive-390', 'Comptoir, mode Rush désactivé (téléphone)');
  await gp.getByRole('button', { name: 'Mode Rush' }).click();
  await gp.locator('.nx-qboard').waitFor({ timeout: T });
  await shot(gp, 'C4-02-rush-active-390', 'Comptoir, mode Rush activé (téléphone)');
  await gp.getByRole('button', { name: 'Mode Rush' }).click();
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-lot2b.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-lot2b.json', { ok: true });
console.info(`\nLot 2 · corrections : scénario réussi, ${String(k.shots.length)} captures.`);

async function at320(fn: () => Promise<void>) {
  const size = w1.viewportSize();
  await w1.setViewportSize({ width: 320, height: 640 });
  try {
    await fn();
  } finally {
    if (size) await w1.setViewportSize(size);
  }
}
