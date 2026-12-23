// Lot 2 · finalisation (planches Indigo 04 à 10 et scénarios métier restants), dans l'application réelle
// (Prestige Club, Bar 1 au gérant principal, Bar 2 à un gérant, le troisième gérant reprend le Bar 2) :
//  04 remise progressive (tableau du frigo), puis annulation partielle du reste réservé ;
//  05 encaissement au comptoir d'une facture partagée entre deux comptoirs (chacun encaisse ses boissons) ;
//  08 réception au comptoir d'un prélèvement au magasin ;
//  09 relève de gérant pendant une coupure, avec écart, argent détenu par un serveur et saisie tardive ;
//  10 contrôles de clôture puis fin du service ;
//  S13 reprise des factures d'un serveur, S18 changement de table, changement de zone de prix,
//  table VIP à plusieurs groupes, deux gérants sur un même groupe, ouverture par un serveur désigné.
// Prérequis : pnpm demo:setup, API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-lot2d.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { beginRun } from './demo-recover.ts';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/finalisation'));
const k = await startKit(OUT, 'Prestige');
const { check, log, shot, nav, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const bar1 = need(fx.counters[0], 'Bar 1');
const bar2 = need(fx.counters[1], 'Bar 2');
const bar3 = need(fx.counters[2], 'Bar 3');
const product = (key: string) =>
  need(
    fx.products.find((p) => p.key === key),
    key,
  );
const app = createPool(appUrl('dev'), 4);
const tryOp = (op: OperationEnvelope) => applyOperation(app, op);
const must = async (op: OperationEnvelope) => {
  const r = await tryOp(op);
  if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
  return r;
};
const n = (v: unknown) => Number(v ?? 0);
const gpDev = new Device(fx.id, fx.headManager);
const holder2 = new Device(fx.id, bar2.holder);
const incomingId = bar3.holder; // troisième gérant : ne tient aucun comptoir ce soir
const ownerDev = new Device(fx.id, fx.owner);
const keeper = new Device(fx.id, fx.storekeeper);
const wId = need(fx.waiters[1], 'serveur connecté'); // prestigeServeur
const w = new Device(fx.id, wId);
const w2Id = need(fx.waiters[3], 'serveur 4');
const w2 = new Device(fx.id, w2Id);
const w3 = new Device(fx.id, need(fx.waiters[4], 'serveur 5'));
const table = (i: number) => need(fx.tables[i % fx.tables.length], 'table');
const vipTable = need(
  fx.tables.find((t) => t.vip),
  'table VIP',
);
const guinness = product('guinness');
const skol = product('skol');

// Arrêt brutal d'une exécution précédente : ses soirées sont d'abord menées à la clôture définitive.
const run = await beginRun('lot2d', fx.id);
const running = await k.db.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [fx.id],
);
for (const r of running.rows) await must(gpDev.op('night.end_service', { nightId: r.id }));
const bal = async (kind: string, where: string, params: unknown[]) =>
  n(
    (
      await one<{ s: string }>(
        `SELECT coalesce(sum(b.balance), 0) AS s FROM club.account_balance b
           JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
          WHERE a.club_id = $1 AND a.kind = $2 AND ${where}`,
        [fx.id, kind, ...params],
      )
    )?.s,
  );

// Ouverture par un serveur désigné (S32) : refusée à un serveur ordinaire, la caisse provisoire est la sienne.
{
  const plain = await tryOp(
    w3.op('night.open', { nightId: newId(), label: 'Essai', openingMode: 'designated_waiter' }),
  );
  check(plain.status !== 'applied', 'S32 · Un serveur sans mission d’ouverture ne peut pas ouvrir');
}
const nightId = newId();
run.track(nightId);
await must(gpDev.op('night.open', { nightId, label: 'Fin de service', openingMode: 'manager' }));
const shift1 = newId();
const shift2 = newId();
await must(
  gpDev.op('shift.open', {
    shiftId: shift1,
    nightId,
    counterId: bar1.id,
    holderMemberId: bar1.holder,
    kind: 'regular',
  }),
);
await must(
  holder2.op('shift.open', {
    shiftId: shift2,
    nightId,
    counterId: bar2.id,
    holderMemberId: bar2.holder,
    kind: 'regular',
  }),
);
const receive = (d: Device, shelfId: string, p: { id: string; unitCostFg: number }, qty: number) =>
  must(
    d.op('stock.receive', {
      receiptId: newId(),
      locationId: shelfId,
      lines: [{ productId: p.id, qty, unitCostFg: p.unitCostFg }],
    }),
  );
await receive(gpDev, bar1.shelfId, guinness, 60);
await receive(holder2, bar2.shelfId, guinness, 60);
await receive(holder2, bar2.shelfId, skol, 40);
const order = async (
  dev: Device,
  counterId: string,
  formatId: string,
  qty: number,
  tab: { tabId: string; isNew: boolean; tableId?: string },
) => {
  const lineId = newId();
  const orderId = newId();
  await must(
    dev.op('order.create', {
      orderId,
      nightId,
      counterId,
      tab: tab.isNew ? { tabId: tab.tabId, isNew: true, tableId: tab.tableId } : tab,
      lines: [{ lineId, saleFormatId: formatId, qty }],
    }),
  );
  return { lineId, orderId, tabId: tab.tabId };
};
const lineRow = (id: string) =>
  one<{
    status: string;
    qty: number;
    delivered_qty: number;
    reserved_qty: number;
    cancelled_qty: number;
    unit_price_fg: string;
    counter_id: string;
  }>(
    'SELECT status, qty, delivered_qty, reserved_qty, cancelled_qty, unit_price_fg, counter_id FROM club.order_line WHERE club_id = $1 AND id = $2',
    [fx.id, id],
  );
// Même périmètre que l'écran : rayons et frigos du comptoir.
const fridge = async (counterId: string, productId: string) => {
  const where =
    "a.product_id = $4 AND a.location_id IN (SELECT id FROM club.stock_location WHERE club_id = a.club_id AND counter_id = $3 AND active AND kind IN ('counter_shelf', 'fridge'))";
  return {
    free: await bal('stock_free', where, [counterId, productId]),
    reserved: await bal('stock_reserved', where, [counterId, productId]),
  };
};

const g2 = await k.device('gerant-bar2', 'phone');
const g3 = await k.device('gerant-entrant', 'phone');
const gp = await k.device('gerant-principal', 'desk');
const w1 = await k.device('serveur', 'phone');

try {
  await k.signIn(g2, k.acc('prestigeGerant2'));
  await k.signIn(g3, k.acc('prestigeGerant3'));
  await k.signIn(gp, k.acc('prestigeGerant'));
  await k.signIn(w1, k.acc('prestigeServeur'));

  // ---------------------------------------------------------------- planche 04 : remise progressive
  const prog = await order(w, bar2.id, guinness.formatId, 6, {
    tabId: newId(),
    isNew: true,
    tableId: table(1).id,
  });
  await must(holder2.op('line.decide', { decisions: [{ lineId: prog.lineId, accept: true }] }));
  await must(
    holder2.op('line.deliver', {
      deliveries: [{ deliveryId: newId(), lineId: prog.lineId, qty: 2 }],
    }),
  );
  const f0 = await fridge(bar2.id, guinness.id);
  await nav(g2, `/comptoir?f=deliver&id=${prog.orderId}`);
  // Vue à jour : la commande affiche déjà ses 2 remises (écritures faites hors de cet écran).
  await g2
    .locator('[data-qty-facts]')
    .filter({ hasText: '2 remises' })
    .first()
    .waitFor({ timeout: T });
  await g2.getByRole('button', { name: 'Remise partielle' }).first().click();
  const pBox = dialog(g2);
  await pBox.locator('[data-fridge]').waitFor({ timeout: T });
  // La vue rattrape le registre (réveil des appareils) : on attend les niveaux exacts.
  await g2.waitForFunction(
    (want) =>
      (document.querySelector('dialog[open] [data-fridge]')?.textContent ?? '')
        .replace(/\s+/g, ' ')
        .includes(want),
    `Avant${String(f0.free + f0.reserved)}${String(f0.reserved)}${String(f0.free)}`,
    { timeout: T },
  );
  const fText = (await pBox.locator('[data-fridge]').innerText()).replace(/\s+/g, ' ');
  check(
    fText.includes(String(f0.free + f0.reserved)) && fText.includes(String(f0.reserved)),
    `04 · Tableau du frigo avant/après (physique ${String(f0.free + f0.reserved)}, réservé ${String(f0.reserved)}) : « ${fText} »`,
  );
  await shot(
    g2,
    'P04-01-remise-partielle',
    'Planche 04 · Remise partielle et tableau du frigo',
    false,
  );
  const field = pBox.getByRole('textbox', { name: /^Saisir · Quantité remise/ }).first();
  if ((await field.count()) > 0) await field.fill('2');
  await pBox.getByRole('button', { name: /^Remettre \d/ }).click();
  const l4 = await until(
    () => lineRow(prog.lineId),
    (r) => n(r?.delivered_qty) === 4,
  );
  const f1 = await fridge(bar2.id, guinness.id);
  check(
    n(l4?.reserved_qty) === 2 && f1.reserved === f0.reserved - 2 && f1.free === f0.free,
    '04 · 4 remises sur 6 : 2 sorties du réservé, le libre ne bouge pas, 2 restent réservées',
  );
  // Annulation partielle du reste réservé (S19) : le stock réservé revient au libre, rien n'est facturé.
  await must(
    holder2.op('line.cancel', {
      cancellationId: newId(),
      lineId: prog.lineId,
      qty: 1,
      reason: 'Client parti',
    }),
  );
  const l4b = await lineRow(prog.lineId);
  const f2 = await fridge(bar2.id, guinness.id);
  check(
    n(l4b?.cancelled_qty) === 1 && n(l4b?.reserved_qty) === 1 && f2.free === f1.free + 1,
    '04 · Annulation d’1 unité réservée : retour au stock libre, 1 encore à remettre',
  );

  // ---------------------------------------------------------------- planche 05 : encaissement
  const shared = newId();
  const s1 = await order(w, bar1.id, guinness.formatId, 2, {
    tabId: shared,
    isNew: true,
    tableId: table(2).id,
  });
  const s2 = await order(w, bar2.id, skol.formatId, 3, { tabId: shared, isNew: false });
  for (const [d, l] of [
    [gpDev, s1],
    [holder2, s2],
  ] as const)
    await must(
      d.op('line.serve', {
        items: [
          {
            lineId: l.lineId,
            acceptQty: d === gpDev ? 2 : 3,
            deliverQty: d === gpDev ? 2 : 3,
            deliveryId: newId(),
          },
        ],
      }),
    );
  // Deux gérants sur un même groupe : chacun ne remet que les boissons de son comptoir.
  const cross = await order(w, bar2.id, skol.formatId, 1, { tabId: shared, isNew: false });
  const denied = await tryOp(
    gpDev.op('line.serve', {
      items: [{ lineId: cross.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
    }),
  );
  check(
    denied.status !== 'applied',
    `Deux gérants, un groupe · le Bar 1 ne remet pas une ligne du Bar 2 (${denied.errorCode ?? ''})`,
  );
  await must(
    holder2.op('line.serve', {
      items: [{ lineId: cross.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
    }),
  );
  const drawer2Before = await bal('drawer', 'a.shift_id = $3', [shift2]);
  await nav(g2, `/comptoir?f=done&id=${s2.orderId}`);
  // La vue du comptoir doit avoir reçu la dernière remise (4 Skol) avant d'ouvrir l'encaissement.
  await g2.waitForFunction(
    (due) => document.body.innerText.replace(/\D/g, '').includes(due),
    String(4 * skol.priceFg),
    { timeout: T },
  );
  await g2
    .getByRole('button', { name: /Le client paie au comptoir/ })
    .first()
    .click();
  const payBox = dialog(g2);
  await payBox.locator('[data-pay-split]').waitFor({ timeout: T });
  const split = (await payBox.locator('[data-pay-split]').innerText()).replace(/\s+/g, ' ');
  check(
    split.includes(bar1.name) && split.includes(bar2.name),
    `05 · Encaissement par comptoir : « ${split.slice(0, 140)} »`,
  );
  await shot(
    g2,
    'P05-01-encaissement',
    'Planche 05 · Encaissement : chaque comptoir ses boissons',
    false,
  );
  await payBox.getByRole('button', { name: /^Encaisser / }).click();
  const skolDue = 4 * skol.priceFg;
  const drawer2After = await until(
    () => bal('drawer', 'a.shift_id = $3', [shift2]),
    (v) => v === drawer2Before + skolDue,
  );
  check(
    drawer2After === drawer2Before + skolDue,
    `05 · La caisse du Bar 2 reçoit ${String(skolDue)} FG (ses boissons) ; la part du Bar 1 reste due (avant ${String(drawer2Before)}, après ${String(drawer2After)})`,
  );
  const sharedDue = await one<{ s: string }>(
    `SELECT coalesce(sum(b.balance), 0) AS s FROM club.account_balance b
       JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
      WHERE a.club_id = $1 AND a.kind = 'tab_receivable' AND a.dim_key LIKE '%' || $2 || '%'`,
    [fx.id, shared],
  );
  check(n(sharedDue?.s) === 2 * guinness.priceFg, '05 · Reste dû : la part du Bar 1 seulement');

  // ---------------------------------------------------------------- planche 08 : stock du comptoir
  const transferId = newId();
  const storeroom = need(fx.storerooms[0], 'magasin');
  await must(
    keeper.op('stock.transfer.send', {
      transferId,
      productId: guinness.id,
      fromLocationId: storeroom,
      toLocationId: bar2.shelfId,
      qty: 24,
    }),
  );
  const before8 = await fridge(bar2.id, guinness.id);
  await nav(g2, '/comptoir/stock');
  await g2.locator('[data-counter-stock]').waitFor({ timeout: T });
  await g2.getByRole('button', { name: guinness.name }).first().click();
  const inc = g2.locator(`[data-incoming="${transferId}"]`);
  await inc.waitFor({ timeout: T });
  await shot(
    g2,
    'P08-01-stock-comptoir',
    'Planche 08 · Stock du comptoir et réception du magasin',
    true,
  );
  await inc.getByRole('button', { name: /^Confirmer la réception/ }).click();
  const st = await until(
    () =>
      one<{ status: string }>(
        'SELECT status FROM club.stock_transfer WHERE club_id = $1 AND id = $2',
        [fx.id, transferId],
      ),
    (r) => r?.status === 'received',
  );
  const after8 = await fridge(bar2.id, guinness.id);
  check(
    st?.status === 'received' && after8.free === before8.free + 24,
    '08 · Réception confirmée par un autre que l’expéditeur : +24 au libre du Bar 2',
  );

  // ---------------------------------------------------------------- argent chez un serveur, avant la relève
  const wTab = await order(w, bar2.id, guinness.formatId, 1, {
    tabId: newId(),
    isNew: true,
    tableId: table(3).id,
  });
  await must(
    holder2.op('line.serve', {
      items: [{ lineId: wTab.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
    }),
  );
  await must(
    w.op('payment.record', {
      paymentId: newId(),
      tabId: wTab.tabId,
      method: 'cash',
      amountFg: guinness.priceFg,
      allocations: [{ lineId: wTab.lineId, amountFg: guinness.priceFg }],
    }),
  );
  const heldBefore = await bal('waiter_cash', 'a.member_id = $3 AND a.night_id = $4', [
    wId,
    nightId,
  ]);
  // Saisie tardive préparée : un encaissement du sortant fait hors ligne avant la relève, reçu après.
  const late = await order(w, bar2.id, guinness.formatId, 1, {
    tabId: newId(),
    isNew: true,
    tableId: table(4).id,
  });
  await must(
    holder2.op('line.serve', {
      items: [{ lineId: late.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
    }),
  );
  await new Promise((r) => setTimeout(r, 30));
  const latePay = holder2.op(
    'payment.record',
    {
      paymentId: newId(),
      tabId: late.tabId,
      method: 'cash',
      amountFg: guinness.priceFg,
      allocations: [{ lineId: late.lineId, amountFg: guinness.priceFg }],
    },
    { at: new Date(), offline: true },
  );
  await new Promise((r) => setTimeout(r, 30));

  // ---------------------------------------------------------------- planche 09 : relève pendant une coupure
  const expected = await bal('drawer', 'a.shift_id = $3', [shift2]);
  const counted = expected - 5_000;
  await nav(g2, '/comptoir/releve');
  await g2.locator('[data-handover]').waitFor({ timeout: T });
  await g2.getByLabel('Gérant qui reprend').selectOption(incomingId);
  await g2.getByLabel(/^Comptage de /).fill(String(counted));
  await shot(
    g2,
    'P09-01-releve',
    'Planche 09 · Relève : sortant, entrant, comptage à l’aveugle',
    true,
  );
  await k.network(g2, false);
  await g2.getByRole('button', { name: 'Confirmer la relève' }).first().click();
  await dialog(g2).getByRole('button', { name: 'Confirmer la relève' }).click();
  await g2.waitForTimeout(800);
  const offlineRow = await one<{ c: string }>(
    'SELECT count(*) AS c FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
    [fx.id, shift2],
  );
  check(
    n(offlineRow?.c) === 0,
    '09 · Coupure : la relève reste sur le téléphone, rien n’est encore reçu',
  );
  await shot(g2, 'P09-02-releve-hors-ligne', 'Relève saisie hors ligne (sur ce téléphone)', false);
  await k.network(g2, true);
  const ho = await until(
    () =>
      one<{
        to_shift_id: string;
        transfer_id: string | null;
        counted_cash_fg: string;
        expected_cash_fg: string;
      }>(
        'SELECT to_shift_id, transfer_id, counted_cash_fg, expected_cash_fg FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
        [fx.id, shift2],
      ),
    (r) => r !== undefined,
  );
  if (!ho?.transfer_id) throw new Error('Relève non reçue');
  const transit = await bal('transit', 'a.member_id = $3 AND a.night_id = $4', [
    bar2.holder,
    nightId,
  ]);
  const variance = await one<{ s: string; m: string }>(
    `SELECT coalesce(sum(amount_fg), 0) AS s, max(responsible_member_id::text) AS m FROM club.cash_variance
      WHERE club_id = $1 AND night_id = $2`,
    [fx.id, nightId],
  );
  check(
    n(ho.expected_cash_fg) === expected && n(ho.counted_cash_fg) === counted && transit >= counted,
    `09 · Reçue au retour du réseau : attendu ${String(expected)}, compté ${String(counted)}, en transit au nom du sortant`,
  );
  check(
    n(variance?.s) === -5_000 && variance?.m === bar2.holder,
    '09 · Écart de −5 000 FG au nom du sortant, à examiner',
  );
  // L'entrant recompte et confirme (deuxième comptage, distinct).
  await nav(g3, `/comptoir?f=money&id=${ho.transfer_id}`);
  // D74 : relève à l'aveugle, aucun montant proposé ; l'entrant saisit son propre comptage.
  await g3.getByLabel('Montant compté (FG)').fill(String(counted));
  await g3.getByRole('button', { name: /^Confirmer \d/ }).waitFor({ timeout: T });
  await shot(
    g3,
    'P09-03-recomptage-entrant',
    'Relève · l’entrant recompte la caisse remise',
    false,
  );
  await g3.getByRole('button', { name: /^Confirmer \d/ }).click();
  const recv = await until(
    () =>
      one<{ status: string }>(
        'SELECT status FROM club.money_transfer WHERE club_id = $1 AND id = $2',
        [fx.id, ho.transfer_id],
      ),
    (r) => r?.status === 'received',
  );
  check(
    recv?.status === 'received',
    '09 · L’entrant confirme le montant compté : la caisse est à son poste',
  );
  // Argent détenu par un serveur : il reste le sien après la relève, puis il le remet au nouveau poste.
  check(
    (await bal('waiter_cash', 'a.member_id = $3 AND a.night_id = $4', [wId, nightId])) ===
      heldBefore,
    '09 · La relève ne touche pas l’argent détenu par le serveur',
  );
  const handTr = newId();
  await must(
    w.op('money.transfer.declare', {
      transferId: handTr,
      kind: 'cash_handover',
      nightId,
      toShiftId: ho.to_shift_id,
      amountFg: heldBefore,
    }),
  );
  await must(
    new Device(fx.id, incomingId).op('money.transfer.confirm', {
      transferId: handTr,
      amountReceivedFg: heldBefore,
    }),
  );
  check(
    (await bal('waiter_cash', 'a.member_id = $3 AND a.night_id = $4', [wId, nightId])) === 0,
    '09 · Le serveur remet son argent à l’entrant, qui le confirme',
  );
  // Saisie tardive : appliquée à son heure, au nom du sortant, dans l'ancien tiroir (jamais chez l'entrant).
  await must(latePay);
  check(
    (await bal('drawer', 'a.shift_id = $3', [shift2])) === guinness.priceFg,
    '09 · Saisie tardive du sortant : appliquée à son ancien poste, à remettre',
  );
  await nav(g3, '/comptoir/releve');
  await g3.getByText('Relèves de la soirée').waitFor({ timeout: T });
  await shot(g3, 'P09-04-journal-releves', 'Journal des relèves (deux comptages distincts)', true);

  // ---------------------------------------------------------------- S13 : reprise des factures d'un serveur
  const t13 = newId();
  const o13 = await order(w2, bar1.id, guinness.formatId, 3, {
    tabId: t13,
    isNew: true,
    tableId: table(5).id,
  });
  await must(
    gpDev.op('line.serve', {
      items: [{ lineId: o13.lineId, acceptQty: 3, deliverQty: 3, deliveryId: newId() }],
    }),
  );
  await must(
    w2.op('payment.record', {
      paymentId: newId(),
      tabId: t13,
      method: 'cash',
      amountFg: guinness.priceFg,
      allocations: [{ lineId: o13.lineId, amountFg: guinness.priceFg }],
    }),
  );
  await nav(gp, '/supervision');
  const takeBtn = gp.getByRole('button', { name: 'Relève : confier ses factures' }).first();
  await takeBtn.waitFor({ timeout: T });
  // Le bouton du serveur w2 : la ligne qui porte son nom.
  const w2Name =
    (
      await one<{ name: string }>(
        'SELECT display_name AS name FROM club.member WHERE club_id = $1 AND id = $2',
        [fx.id, w2Id],
      )
    )?.name ?? '';
  const row = gp
    .locator('li')
    .filter({ hasText: w2Name.split(' ')[0] ?? w2Name })
    .filter({ has: gp.getByRole('button', { name: 'Relève : confier ses factures' }) })
    .first();
  await row.getByRole('button', { name: 'Relève : confier ses factures' }).click();
  const tBox = dialog(gp);
  await tBox.locator('[data-takeover]').waitFor({ timeout: T });
  await tBox.getByLabel('Repreneur').selectOption(wId);
  await tBox.getByLabel('Motif').fill('Fin de service du serveur');
  await shot(gp, 'S13-01-reprise-factures', 'S13 · Reprise des factures d’un serveur', false);
  await tBox.getByRole('button', { name: /^Confier / }).click();
  const moved = await until(
    () =>
      one<{ holder: string; seller: string }>(
        `SELECT t.holder_member_id AS holder, o.waiter_member_id AS seller FROM club.tab t
           JOIN club.service_order o ON o.club_id = t.club_id AND o.tab_id = t.id
          WHERE t.club_id = $1 AND t.id = $2 LIMIT 1`,
        [fx.id, t13],
      ).catch(() => undefined),
    (r) => r?.holder === wId,
  );
  check(
    moved?.holder === wId && moved.seller === w2Id,
    'S13 · Facture reprise : nouveau titulaire, vendeur réel conservé',
  );
  check(
    (await bal('waiter_cash', 'a.member_id = $3 AND a.night_id = $4', [w2Id, nightId])) >=
      guinness.priceFg,
    'S13 · L’argent déjà encaissé reste chez le serveur qui l’a reçu',
  );

  // ---------------------------------------------------------------- S18 : changement de table et de zone de prix
  const vipPrice = 99_000;
  await must(
    ownerDev.op('price.set', {
      priceId: newId(),
      saleFormatId: guinness.formatId,
      vipSectionId: fx.vipSectionId,
      priceFg: vipPrice,
    }),
  );
  const t18 = newId();
  const o18 = await order(w, bar1.id, guinness.formatId, 1, {
    tabId: t18,
    isNew: true,
    tableId: table(0).id,
  });
  const p18 = n((await lineRow(o18.lineId))?.unit_price_fg);
  await nav(w1, `/facture?id=${t18}`);
  await w1.getByRole('button', { name: 'Changer de table' }).waitFor({ timeout: T });
  await w1.getByRole('button', { name: 'Changer de table' }).click();
  const mBox = dialog(w1);
  await mBox.getByLabel('Nouvelle table').selectOption(vipTable.id);
  await mBox.getByLabel('Motif').fill('Passage en carré VIP');
  await shot(
    w1,
    'S18-01-changer-de-table',
    'S18 · Changer de table : prix figés, vendeur conservé',
    false,
  );
  await mBox.getByRole('button', { name: 'Déplacer le groupe' }).click();
  await until(
    () =>
      one<{ table_id: string }>('SELECT table_id FROM club.tab WHERE club_id = $1 AND id = $2', [
        fx.id,
        t18,
      ]),
    (r) => r?.table_id === vipTable.id,
  );
  const o18b = await order(w, bar1.id, guinness.formatId, 1, { tabId: t18, isNew: false });
  check(
    n((await lineRow(o18.lineId))?.unit_price_fg) === p18 &&
      n((await lineRow(o18b.lineId))?.unit_price_fg) === vipPrice,
    `S18 · Ancienne ligne à ${String(p18)} FG (figée), nouvelle commande au prix VIP ${String(vipPrice)} FG`,
  );
  // Démonstration : tarif VIP d'origine rétabli (nouvelle version ; les lignes passées restent figées).
  for (const where of [{ vipSectionId: fx.vipSectionId }, { areaId: vipTable.areaId }])
    await must(
      ownerDev.op('price.set', {
        priceId: newId(),
        saleFormatId: guinness.formatId,
        ...where,
        priceFg: guinness.vipPriceFg,
      }),
    );
  // Table VIP à plusieurs groupes : deux factures distinctes sur la même table.
  const other = await order(w3, bar1.id, guinness.formatId, 1, {
    tabId: newId(),
    isNew: true,
    tableId: vipTable.id,
  });
  const tabsOnVip = await one<{ c: string }>(
    "SELECT count(*) AS c FROM club.tab WHERE club_id = $1 AND table_id = $2 AND status = 'open' AND night_id = $3",
    [fx.id, vipTable.id, nightId],
  );
  check(
    n(tabsOnVip?.c) >= 2 && other.tabId !== t18,
    `Table VIP · ${String(n(tabsOnVip?.c))} groupes, une facture chacun`,
  );
  // Deux serveurs sur une facture (D50) : sans accord du titulaire, la commande est refusée.
  const intrude = await tryOp(
    w3.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      tab: { tabId: t18, isNew: false },
      lines: [{ lineId: newId(), saleFormatId: guinness.formatId, qty: 1 }],
    }),
  );
  check(
    intrude.status !== 'applied',
    'D50 · Un second serveur n’ajoute rien sans l’accord du titulaire',
  );

  // ---------------------------------------------------------------- planche 10 : clôture
  await nav(gp, '/cloture');
  await gp.locator('.nx-checks').first().waitFor({ timeout: T });
  const checksText = (await gp.locator('.nx-checks').first().innerText()).replace(/\s+/g, ' ');
  check(
    checksText.includes('arrivés après comptage'),
    `10 · Contrôles : la saisie tardive est signalée (« ${checksText.slice(0, 160)} »)`,
  );
  await shot(gp, 'P10-01-cloture-controles', 'Planche 10 · Clôture : comptoirs et contrôles', true);
  await gp.getByRole('button', { name: 'Terminer le service' }).first().click();
  await shot(gp, 'P10-02-terminer-service', 'Terminer le service', false);
  await dialog(gp).getByRole('button', { name: 'Terminer le service' }).click();
  const ended = await until(
    () =>
      one<{ status: string }>('SELECT status FROM club.night WHERE club_id = $1 AND id = $2', [
        fx.id,
        nightId,
      ]),
    (r) => r?.status !== 'operating',
  );
  check(ended?.status !== 'operating', `10 · Fin du service enregistrée (${ended?.status ?? ''})`);
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  await gp.locator('.nx-checks').first().waitFor({ timeout: T });
  await shot(gp, 'P10-03-apres-fin-service', 'Clôture après la fin du service', true);
  log('Ouverture par un serveur désigné : test API service.test (« sans soirée »), règle S32.');
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-lot2d.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
run.done();
await k.close('scenario-lot2d.json', { ok: true });
console.info(`\nLot 2 · finalisation : scénario réussi, ${String(k.shots.length)} captures.`);
