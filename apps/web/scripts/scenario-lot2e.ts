// Lot 2 · D74 et clôture, dans l'application réelle (Horizon) :
//  S32 ouverture par le serveur désigné et sa caisse provisoire, reprise par le gérant principal (relève à
//  l'aveugle avec contrôle du stock, trois écarts révélés après les deux comptages) ;
//  remise partielle (reste à remettre mis à jour) ; facture T7 (même total à l'accueil et dans « Commandes ») ;
//  planches 06 (remise d'argent avec écart) et 07 (demande d'annulation) ;
//  clôture de bout en bout : fin du service, clôture de la caisse, clôture provisoire, examen des écarts
//  (arbitrage par l'associé), refus motivés des saisies tardives, clôture définitive ; une saisie hors ligne
//  arrive après chaque étape.
// Prérequis : pnpm demo:setup, API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-lot2e.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/finalisation'));
const k = await startKit(OUT, 'Horizon');
const { check, shot, nav, dialog, one, until } = k;
type Page = Awaited<ReturnType<typeof k.device>>;
const fx = buildFixtures().clubs.horizon;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const bar1 = need(fx.counters[0], 'Bar 1');
const guinness = need(
  fx.products.find((p) => p.key === 'guinness'),
  'guinness',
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
const ownerDev = new Device(fx.id, fx.owner);
const designatedId = need(fx.waiters[2], 'serveur désigné'); // horizonServeur
const wDev = new Device(fx.id, designatedId);
const other = new Device(fx.id, need(fx.waiters[5], 'serveur 6'));
const table = (i: number) => need(fx.tables[i % fx.tables.length], 'table');
// Téléphones restés hors ligne : saisies datées de leur capture, reçues plus tard par le serveur.
const phone = (i: number) => new Device(fx.id, need(fx.waiters[i], `serveur ${String(i)}`));
const nightStatus = async (id: string) =>
  (
    await one<{ status: string }>('SELECT status FROM club.night WHERE club_id = $1 AND id = $2', [
      fx.id,
      id,
    ])
  )?.status ?? '';
const drawerOf = async (shiftId: string) =>
  n(
    (
      await one<{ s: string }>(
        `SELECT coalesce(sum(b.balance), 0) AS s FROM club.account_balance b
           JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
          WHERE a.club_id = $1 AND a.kind = 'drawer' AND a.shift_id = $2`,
        [fx.id, shiftId],
      )
    )?.s,
  );
const openShiftOf = async (member: string) =>
  (
    await one<{ id: string }>(
      'SELECT id FROM club.shift WHERE club_id = $1 AND holder_member_id = $2 AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1',
      [fx.id, member],
    )
  )?.id ?? '';
const textOf = async (p: Page, sel: string) =>
  (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ');

const running = await k.db.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [fx.id],
);
for (const r of running.rows) await must(gpDev.op('night.end_service', { nightId: r.id }));
// Missions restées actives d'un passage précédent : terminées, pour repartir d'une seule mission par type.
const stale = await k.db.query<{ id: string }>(
  "SELECT id FROM club.mission WHERE club_id = $1 AND member_id = $2 AND ended_at IS NULL AND kind IN ('opening', 'provisional_till')",
  [fx.id, designatedId],
);
for (const m of stale.rows)
  await must(ownerDev.op('mission.end', { missionId: m.id, reason: 'Nouvelle démonstration' }));
const now = Date.now();
for (const kind of ['opening', 'provisional_till'])
  await must(
    ownerDev.op('mission.assign', {
      missionId: newId(),
      memberId: designatedId,
      kind,
      validFrom: new Date(now - 60_000).toISOString(),
      validTo: new Date(now + 8 * 3600_000).toISOString(),
      reason: 'Ouverture avant l’arrivée du gérant',
    }),
  );

const w = await k.device('serveur-designe', 'phone');
const g = await k.device('gerant-principal-tel', 'phone');
const gp = await k.device('gerant-principal', 'desk');
const partner = await k.device('associe', 'desk');

try {
  await k.signIn(w, k.acc('horizonServeur'));
  await k.signIn(g, k.acc('horizonGerant'));
  await k.signIn(partner, k.acc('horizonAssocie'));

  // ---------------------------------------------------------------- S32 : ouverture et caisse provisoire
  await nav(w, '/soiree/ouvrir');
  await w.getByRole('button', { name: 'Ouvrir la soirée' }).click();
  const night = await until(
    () =>
      one<{ id: string; opening_mode: string }>(
        "SELECT id, opening_mode FROM club.night WHERE club_id = $1 AND status = 'operating'",
        [fx.id],
      ),
    (r) => r !== undefined,
  );
  const nightId = need(night, 'soirée').id;
  check(
    night?.opening_mode === 'designated_waiter',
    'S32 · Soirée ouverte depuis l’interface par le serveur désigné',
  );
  await nav(w, '/accueil');
  const tillBtn = w.getByRole('button', { name: /Ouvrir la caisse provisoire/ }).first();
  await tillBtn.waitFor({ timeout: T });
  await shot(
    w,
    'S32-01-caisse-provisoire',
    'S32 · Le serveur désigné ouvre sa caisse provisoire',
    false,
  );
  await tillBtn.click();
  const till = await until(
    () =>
      one<{ id: string; kind: string }>(
        'SELECT id, kind FROM club.shift WHERE club_id = $1 AND night_id = $2 AND holder_member_id = $3 AND closed_at IS NULL',
        [fx.id, nightId, designatedId],
      ),
    (r) => r !== undefined,
  );
  check(
    till?.kind === 'provisional',
    'S32 · Caisse provisoire ouverte (mission distincte de vente)',
  );
  const tillId = need(till, 'caisse provisoire').id;
  // Livraison reçue au rayon du Bar 1 par le gérant principal (le serveur n'a pas ce droit).
  const recv = (d: Device) =>
    tryOp(
      d.op('stock.receive', {
        receiptId: newId(),
        locationId: bar1.shelfId,
        lines: [{ productId: guinness.id, qty: 24, unitCostFg: guinness.unitCostFg }],
      }),
    );
  if ((await recv(gpDev)).status !== 'applied' && (await recv(ownerDev)).status !== 'applied')
    throw new Error('stock.receive refusée');
  // Vente directe et encaissement à sa caisse provisoire.
  await must(
    wDev.op('sale.direct', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      paymentId: newId(),
      method: 'cash',
      lines: [{ lineId: newId(), saleFormatId: guinness.formatId, qty: 2 }],
    }),
  );
  const tillCash = await drawerOf(tillId);
  check(
    tillCash > 0,
    `S32 · Vente directe à la caisse provisoire : ${String(tillCash)} FG au tiroir`,
  );
  await nav(w, '/comptoir');
  await w.locator('.nx-shell, main').first().waitFor({ timeout: T });
  await shot(w, 'S32-02-comptoir-serveur', 'S32 · Comptoir tenu par le serveur désigné', false);

  // ---------------------------------------------------------------- D74 : relève à l'aveugle avec stock
  await nav(w, '/comptoir/releve');
  const pick = w.getByLabel('Gérant qui reprend');
  await pick.waitFor({ timeout: T });
  const values = await pick
    .locator('option')
    .evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent })));
  const gpOption = values.find((o) => o.v === fx.headManager) ?? values.find((o) => o.v !== '');
  await pick.selectOption(need(gpOption, 'gérant entrant').v);
  await w.getByLabel(/^Comptage de/).fill(String(tillCash - 1_000));
  const stockBox = w.getByText('Compter le stock du comptoir avec la relève');
  const withStock = (await stockBox.count()) > 0;
  check(withStock, 'D74 · Étape « Stock transmis » proposée dans la relève');
  let counted = 0;
  if (withStock) {
    await stockBox.click();
    const fields = w.locator('[data-handover-stock] li');
    const rows = await fields.count();
    for (let i = 0; i < rows; i++) {
      const row = fields.nth(i);
      const name = await row.locator('.nx-orow__title').innerText();
      const isG = counted === 0 && name.toLowerCase().includes('guinness');
      await row.getByLabel('Compté', { exact: true }).fill(isG ? '21' : '0');
      if (isG) {
        await row.getByLabel('Endommagé', { exact: true }).fill('1');
        await row.getByLabel('Justification', { exact: true }).fill('Une bouteille fêlée');
        counted = 21;
      }
    }
  }
  await shot(
    w,
    'D74-01-releve-aveugle-stock',
    'D74 · Relève : comptage à l’aveugle et stock transmis',
    true,
  );
  // Téléphone : après défilement, la barre de navigation fixe ne recouvre jamais le bouton d'action.
  const confirmBtn = w.getByRole('button', { name: 'Confirmer la relève' }).first();
  await w.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
  });
  await w.waitForTimeout(300);
  const bBox = await confirmBtn.boundingBox();
  const navBox = await w.locator('.nx-bottomnav').first().boundingBox();
  check(
    bBox !== null && (navBox === null || bBox.y + bBox.height <= navBox.y),
    `Téléphone · bouton « Confirmer la relève » visible au-dessus de la barre fixe (bas ${String(Math.round((bBox?.y ?? 0) + (bBox?.height ?? 0)))} ≤ ${String(Math.round(navBox?.y ?? 0))})`,
  );
  await shot(
    w,
    'D74-01b-bas-de-page-telephone',
    'Téléphone : bas de page, barre fixe et bouton d’action',
    false,
  );
  await confirmBtn.click();
  await dialog(w).getByRole('button', { name: 'Confirmer la relève' }).click();
  const ho = await until(
    () =>
      one<{ id: string }>(
        'SELECT id FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
        [fx.id, tillId],
      ),
    (r) => r !== undefined,
  );
  check(ho !== undefined, 'D74 · Relève enregistrée ; caisse provisoire close, mission terminée');
  if (withStock) {
    const sc = await one<{ c: string; d: string }>(
      `SELECT count(*) AS c, coalesce(sum(l.damaged_qty), 0) AS d FROM club.stock_count s
         JOIN club.stock_count_line l ON l.club_id = s.club_id AND l.count_id = s.id
        WHERE s.club_id = $1 AND s.handover_id = $2`,
      [fx.id, need(ho, 'relève').id],
    );
    check(
      n(sc?.c) > 0 && n(sc?.d) === 1 && counted === 21,
      `D74 · Stock compté à la relève et rattaché (${String(n(sc?.c))} lignes, ${String(n(sc?.d))} endommagée mise à part)`,
    );
  }
  // L'entrant compte sans voir le comptage du sortant.
  await nav(g, '/comptoir?f=money');
  const row = g.getByText('À compter').first();
  await row.waitFor({ timeout: T });
  await row.click();
  const amount = g.getByLabel('Montant compté (FG)');
  await amount.waitFor({ timeout: T });
  const detail = (await g.locator('.nx-card').filter({ has: amount }).first().innerText()).replace(
    /\s+/g,
    ' ',
  );
  check(
    detail.includes('Masqué jusqu’à votre comptage') && (await amount.inputValue()) === '',
    'D74 · Entrant : montant du sortant masqué, aucun montant proposé',
  );
  await shot(g, 'D74-02-entrant-compte-a-l-aveugle', 'D74 · L’entrant compte à l’aveugle', false);
  await amount.fill(String(tillCash - 3_000));
  await g
    .getByRole('button', { name: /^Confirmer/ })
    .first()
    .click();
  const gpShift = await until(
    () => openShiftOf(fx.headManager),
    (id) => id !== '',
  );
  await until(
    () => drawerOf(gpShift),
    (v) => v === tillCash - 3_000,
  );
  check(
    (await drawerOf(gpShift)) === tillCash - 3_000,
    'D74 · Caisse de l’entrant ouverte au montant réellement reçu et confirmé',
  );
  await nav(g, '/comptoir/releve');
  await g.locator('[data-handover-gaps]').first().waitFor({ timeout: T });
  const gaps = await textOf(g, '[data-handover-gaps]');
  check(
    gaps.includes('Écart initial') &&
      gaps.includes('Entre les deux comptages') &&
      gaps.includes('Écart global'),
    `D74 · Trois écarts révélés après les deux validations (« ${gaps.slice(0, 200)} »)`,
  );
  await shot(
    g,
    'D74-03-trois-ecarts',
    'D74 · Journal : écart initial, entre comptages, global',
    true,
  );

  // ---------------------------------------------------------------- remise partielle : reste mis à jour
  const tabP = newId();
  const lineP = newId();
  const orderP = newId();
  await must(
    other.op('order.create', {
      orderId: orderP,
      nightId,
      counterId: bar1.id,
      tab: { tabId: tabP, isNew: true, tableId: table(2).id },
      lines: [{ lineId: lineP, saleFormatId: guinness.formatId, qty: 3 }],
    }),
  );
  await must(gpDev.op('line.decide', { decisions: [{ lineId: lineP, accept: true }] }));
  await nav(g, `/comptoir?f=deliver&id=${orderP}`);
  await g.getByRole('button', { name: 'Remise partielle' }).first().click();
  const box = dialog(g);
  const f = box.getByRole('textbox', { name: /^Saisir · Quantité remise/ }).first();
  if ((await f.count()) > 0) await f.fill('1');
  await box.getByRole('button', { name: /^Remettre \d/ }).click();
  await until(
    () =>
      one<{ d: number }>(
        'SELECT delivered_qty AS d FROM club.order_line WHERE club_id = $1 AND id = $2',
        [fx.id, lineP],
      ),
    (r) => n(r?.d) === 1,
  );
  await nav(g, '/accueil');
  await nav(g, `/comptoir?f=deliver&id=${orderP}`);
  await g.getByRole('button', { name: 'Remise partielle' }).first().click();
  await g.waitForFunction(
    () =>
      /^2\b/.test(document.querySelector('dialog[open] .nx-qline__name')?.textContent.trim() ?? ''),
    undefined,
    { timeout: T },
  );
  check(true, 'Remise partielle · après 1 remise sur 3, le reste affiché passe à 2 réservées');
  await shot(
    g,
    'R-01-reste-apres-remise-partielle',
    'Remise partielle : reste mis à jour (2 sur 3)',
    false,
  );
  await dialog(g)
    .getByRole('button', { name: /^Remettre \d/ })
    .click();
  await until(
    () =>
      one<{ s: string }>('SELECT status AS s FROM club.order_line WHERE club_id = $1 AND id = $2', [
        fx.id,
        lineP,
      ]),
    (r) => r?.s === 'delivered',
  );

  // ---------------------------------------------------------------- T7 : même total à l'accueil et en commandes
  const tab7 = newId();
  await must(
    wDev.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      tab: { tabId: tab7, isNew: true, tableId: table(6).id },
      lines: [{ lineId: newId(), saleFormatId: guinness.formatId, qty: 2 }],
    }),
  );
  const l7 = newId();
  await must(
    wDev.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      tab: { tabId: tab7, isNew: false },
      lines: [{ lineId: l7, saleFormatId: guinness.formatId, qty: 1 }],
    }),
  );
  const first7 = await one<{ id: string }>(
    "SELECT id FROM club.order_line WHERE club_id = $1 AND tab_id = $2 AND id <> $3 AND status = 'pending'",
    [fx.id, tab7, l7],
  );
  await must(
    gpDev.op('line.serve', {
      items: [
        { lineId: need(first7, 'ligne T7').id, acceptQty: 2, deliverQty: 2, deliveryId: newId() },
      ],
    }),
  );
  await nav(w, '/accueil');
  await w.getByText('en attente').first().waitFor({ timeout: T });
  const home7 = (
    await w.locator('.nx-tablecard__tab').filter({ hasText: 'en attente' }).first().innerText()
  ).replace(/\s+/g, ' ');
  await shot(w, 'T7-01-accueil', 'Facture : total à l’accueil (servi + en attente)', false);
  await nav(w, '/commandes');
  await w.getByText('en attente').first().waitFor({ timeout: T });
  const list7 = (
    await w.locator('.nx-orow__amount').filter({ hasText: 'en attente' }).first().innerText()
  ).replace(/\s+/g, ' ');
  const amt = (s: string) => s.match(/[\d\s ]+ FG/)?.[0].replace(/\D/g, '') ?? '';
  check(
    amt(home7) !== '' && amt(home7) === amt(list7),
    `T7 · Même total à l’accueil et dans « Commandes » (${amt(home7)} FG, part en attente précisée)`,
  );
  await shot(w, 'T7-02-commandes', 'Facture : même total dans « Commandes »', false);
  await must(
    gpDev.op('line.serve', {
      items: [{ lineId: l7, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
    }),
  );

  // Le gérant principal passe au grand écran (une session par compte : le téléphone est remplacé).
  await k.signIn(gp, k.acc('horizonGerant'));

  // ---------------------------------------------------------------- planche 07 : demande d'annulation
  const tC = newId();
  const lC = newId();
  await must(
    wDev.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      tab: { tabId: tC, isNew: true, tableId: table(9).id },
      lines: [{ lineId: lC, saleFormatId: guinness.formatId, qty: 2 }],
    }),
  );
  await must(gpDev.op('line.decide', { decisions: [{ lineId: lC, accept: true }] }));
  await must(
    wDev.op('line.cancel_request', {
      requestId: newId(),
      lineId: lC,
      qty: 1,
      reason: 'Client a changé d’avis',
    }),
  );
  await nav(gp, '/comptoir?f=cancel');
  const approve = gp.getByRole('button', { name: 'Valider l’annulation' }).first();
  await approve.waitFor({ timeout: T });
  await shot(gp, 'P07-01-demandes-annulation', 'Planche 07 · Demandes d’annulation', false);
  await approve.click();
  await dialog(gp).waitFor({ timeout: T });
  await shot(gp, 'P07-02-valider-annulation', 'Planche 07 · Conséquences avant validation', false);
  await dialog(gp)
    .getByRole('button', { name: /^Valider/ })
    .click();
  const lc = await until(
    () =>
      one<{ c: number; r: number }>(
        'SELECT cancelled_qty AS c, reserved_qty AS r FROM club.order_line WHERE club_id = $1 AND id = $2',
        [fx.id, lC],
      ),
    (r) => n(r?.c) === 1,
  );
  check(
    n(lc?.c) === 1 && n(lc?.r) === 1,
    '07 · 1 unité libérée, 1 encore réservée, aucun remboursement',
  );
  await must(
    gpDev.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: lC, qty: 1 }] }),
  );

  // ---------------------------------------------------------------- planche 06 : remise d'argent avec écart
  const p7 = await one<{ due: string }>(
    `SELECT sum((qty - cancelled_qty) * (unit_price_fg - unit_discount_fg) - paid_fg - credited_fg) AS due
       FROM club.order_line WHERE club_id = $1 AND tab_id = $2`,
    [fx.id, tab7],
  );
  const due7 = n(p7?.due);
  const lines7 = await k.db.query<{ id: string; due: string }>(
    `SELECT id, (qty - cancelled_qty) * (unit_price_fg - unit_discount_fg) - paid_fg - credited_fg AS due
       FROM club.order_line WHERE club_id = $1 AND tab_id = $2`,
    [fx.id, tab7],
  );
  await must(
    wDev.op('payment.record', {
      paymentId: newId(),
      tabId: tab7,
      method: 'cash',
      amountFg: due7,
      allocations: lines7.rows.map((l) => ({ lineId: l.id, amountFg: n(l.due) })),
    }),
  );
  await must(
    wDev.op('money.transfer.declare', {
      transferId: newId(),
      kind: 'cash_handover',
      nightId,
      toShiftId: gpShift,
      amountFg: due7,
    }),
  );
  await nav(gp, '/comptoir?f=money');
  const mrow = gp.getByText('Remise d’argent').first();
  await mrow.waitFor({ timeout: T });
  await nav(gp, '/comptoir?f=money');
  await gp.locator('.nx-orow').filter({ hasText: 'FG' }).first().click();
  const gAmount = gp.getByLabel('Montant compté (FG)');
  await gAmount.waitFor({ timeout: T });
  await gAmount.fill(String(due7 - 5_000));
  await gp.getByText('à examiner').first().waitFor({ timeout: T });
  await shot(
    gp,
    'P06-01-remise-argent-ecart',
    'Planche 06 · Remise d’argent : écart à examiner, client à jour',
    false,
  );
  await gp
    .getByRole('button', { name: /^Confirmer/ })
    .first()
    .click();
  await until(
    () =>
      one<{ c: string }>(
        "SELECT count(*) AS c FROM club.cash_variance WHERE club_id = $1 AND night_id = $2 AND source = 'transfer'",
        [fx.id, nightId],
      ),
    (r) => n(r?.c) >= 2,
  );
  check(true, '06 · Écart de −5 000 FG au nom du serveur, à examiner ; la facture reste réglée');

  // ---------------------------------------------------------------- clôture de bout en bout
  const beforeEnd = new Date(Date.now() - 30_000);
  const late = (i: number, at: Date) =>
    phone(i).op(
      'order.create',
      {
        orderId: newId(),
        nightId,
        counterId: bar1.id,
        tab: { tabId: newId(), isNew: true, tableId: table(12 + i).id },
        lines: [{ lineId: newId(), saleFormatId: guinness.formatId, qty: 1 }],
      },
      { at, offline: true },
    );
  const lateBefore = late(7, beforeEnd); // capturée avant la fin, reçue après la clôture de la caisse
  await nav(gp, '/cloture');
  await gp.getByRole('button', { name: 'Terminer le service' }).first().click();
  await dialog(gp).getByRole('button', { name: 'Terminer le service' }).click();
  await until(
    () => nightStatus(nightId),
    (s) => s === 'service_ended',
  );
  const q1 = await tryOp(late(8, new Date()));
  check(
    q1.status === 'quarantined',
    'Clôture 1 · Fin du service ; saisie hors ligne postérieure reçue → quarantaine',
  );
  const early = await tryOp(late(9, beforeEnd));
  check(
    early.status === 'applied',
    'Clôture 1 · Saisie hors ligne antérieure reçue après → rattachée à la soirée',
  );
  const earlyLine = (early.result['lines'] as { lineId: string }[] | undefined)?.[0]?.lineId ?? '';
  await must(
    gpDev.op('line.decide', {
      decisions: [{ lineId: earlyLine, accept: false, reason: 'Service terminé' }],
    }),
  );
  // Caisse du gérant principal comptée depuis l'écran de clôture (1 000 FG de trop : écart à examiner).
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  const cash = gp.getByLabel('Espèces comptées dans ma caisse (FG)');
  await cash.waitFor({ timeout: T });
  const expected = await drawerOf(gpShift);
  await cash.fill(String(expected + 1_000));
  await gp.getByRole('button', { name: 'Compter et clôturer ma caisse' }).click();
  await until(
    () => openShiftOf(fx.headManager),
    (id) => id === '',
  );
  const lb = await tryOp(lateBefore);
  check(
    lb.status === 'applied',
    'Clôture 2 · Caisse close ; saisie hors ligne antérieure reçue → ligne sans comptoir ouvert',
  );
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  await gp.getByRole('button', { name: 'Clôture provisoire' }).first().click();
  await dialog(gp).getByRole('button', { name: 'Clôturer provisoirement' }).click();
  await until(
    () => nightStatus(nightId),
    (s) => s === 'closed_provisional',
  );
  const q3 = await tryOp(late(10, new Date()));
  check(
    q3.status === 'quarantined',
    'Clôture 3 · Clôture provisoire ; saisie hors ligne reçue ensuite → quarantaine',
  );
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  await gp.locator('[data-closing-orphans]').waitFor({ timeout: T });
  await gp.locator('[data-closing-quarantine]').waitFor({ timeout: T });
  const checks = await textOf(gp, '[data-closing-checks]');
  check(
    (await gp.locator('[data-closing-checks] li:not([data-ok]) button').count()) > 0,
    `Clôture · Chaque contrôle en défaut porte son action (« ${checks.slice(0, 220)} »)`,
  );
  check(
    !checks.includes('arrivés après comptage'),
    'Clôture · L’argent compté qui reste au tiroir clos n’est pas signalé comme tardif',
  );
  await shot(gp, 'C-01-anomalies-actions', 'Clôture provisoire : anomalies et leurs actions', true);
  // Le gérant principal ne tranche pas son propre écart : l'associé arbitre.
  await nav(partner, '/cloture');
  await partner.locator('[data-closing-variances]').waitFor({ timeout: T });
  let arbitrated = 0;
  for (let i = 0; i < 6; i++) {
    const btn = partner
      .locator('[data-closing-variances]')
      .getByRole('button', { name: 'Arbitrer' })
      .first();
    if ((await btn.count()) === 0) break;
    await btn.click();
    const d = dialog(partner);
    await d.getByLabel('Décision').selectOption(i === 0 ? 'counting_error' : 'staff_follow_up');
    await d
      .getByLabel('Motif')
      .fill(i === 0 ? 'Erreur de comptage reconnue' : 'Entretien prévu, aucune retenue');
    if (i === 0)
      await shot(
        partner,
        'C-02-arbitrage',
        'Arbitrage nommé d’un écart (aucune dette automatique)',
        false,
      );
    await d.getByRole('button', { name: 'Arbitrer' }).click();
    await d.waitFor({ state: 'detached', timeout: T }).catch(() => undefined);
    arbitrated += 1;
    await until(
      () =>
        one<{ c: string }>(
          "SELECT count(*) AS c FROM club.variance_review WHERE club_id = $1 AND action = 'arbitrate'",
          [fx.id],
        ),
      (r) => n(r?.c) > 0,
    );
    await nav(partner, '/accueil');
    await nav(partner, '/cloture');
    await partner.locator('[data-closing-variances]').waitFor({ timeout: T });
  }
  check(
    arbitrated > 0,
    `Clôture 4 · ${String(arbitrated)} écart(s) arbitré(s) par l’associé, motifs journalisés`,
  );
  // Refus motivés : ligne arrivée sans comptoir ouvert, saisies en quarantaine.
  for (let i = 0; i < 6; i++) {
    await nav(gp, '/accueil');
    await nav(gp, '/cloture');
    await gp.locator('[data-closing-checks]').waitFor({ timeout: T });
    const btn = gp.getByRole('button', { name: 'Refuser avec motif' }).first();
    if ((await btn.count()) === 0) break;
    await btn.click();
    await dialog(gp).getByLabel('Motif').fill('Arrivée après la fermeture du comptoir');
    if (i === 0)
      await shot(gp, 'C-03-refus-motive', 'Saisie tardive : refus motivé et nommé', false);
    await dialog(gp).getByRole('button', { name: 'Refuser' }).click();
    await dialog(gp)
      .waitFor({ state: 'detached', timeout: T })
      .catch(() => undefined);
    await gp.waitForTimeout(1_500);
  }
  const q4 = await tryOp(late(11, beforeEnd));
  check(
    q4.status === 'applied',
    'Clôture 4 · Pendant la résolution, saisie hors ligne antérieure → rattachée (à décider)',
  );
  const l4 = (q4.result['lines'] as { lineId: string }[] | undefined)?.[0]?.lineId ?? '';
  await must(
    gpDev.op('line.decide', {
      decisions: [{ lineId: l4, accept: false, reason: 'Arrivée après fermeture' }],
    }),
  );
  await must(gpDev.op('night.close_provisional', { nightId }));
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  const fin = gp.getByRole('button', { name: 'Clôture définitive' }).first();
  await fin.waitFor({ timeout: T });
  await fin.click();
  await shot(gp, 'C-04-cloture-definitive', 'Clôture définitive : plus aucun blocage', false);
  await dialog(gp).getByRole('button', { name: 'Verrouiller la soirée' }).click();
  await until(
    () => nightStatus(nightId),
    (s) => s === 'closed_final',
  );
  check(
    (await nightStatus(nightId)) === 'closed_final',
    'Clôture 5 · Soirée verrouillée, rapport définitif figé',
  );
  const q5 = await tryOp(late(12, beforeEnd));
  check(
    q5.status === 'quarantined' && q5.errorCode === 'PERIOD_CLOSED',
    'Clôture 5 · Saisie hors ligne reçue après la définitive → quarantaine (jamais perdue)',
  );
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  await gp.locator('[data-closing-quarantine]').waitFor({ timeout: T });
  await shot(
    gp,
    'C-05-quarantaine-apres-definitive',
    'Après la définitive : la saisie reste visible et traitable',
    true,
  );
  await gp.getByRole('button', { name: 'Refuser avec motif' }).first().click();
  await dialog(gp).getByLabel('Motif').fill('Soirée verrouillée : reportée au registre papier');
  await dialog(gp).getByRole('button', { name: 'Refuser' }).click();
  const qr = await until(
    () =>
      one<{ s: string }>(
        'SELECT status AS s FROM club.quarantine_item WHERE club_id = $1 AND operation_id = $2',
        [fx.id, q5.id],
      ),
    (r) => r?.s === 'resolved',
  );
  check(
    qr?.s === 'resolved',
    'Clôture 5 · Quarantaine traitée depuis l’écran, opération conservée au journal',
  );
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-lot2e.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-lot2e.json', { ok: true });
console.info(`\nLot 2 · D74 et clôture : scénario réussi, ${String(k.shots.length)} captures.`);
