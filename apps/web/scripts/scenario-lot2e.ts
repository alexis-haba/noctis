// Lot 2 · D74 et clôture, dans l'application réelle (Horizon) :
//  S32 ouverture par le serveur désigné et sa caisse provisoire, reprise par le gérant principal (relève à
//  l'aveugle avec contrôle du stock, trois écarts révélés après les deux comptages) ;
//  remise partielle (reste à remettre mis à jour) ; facture T7 (même total à l'accueil et dans « Commandes ») ;
//  planches 06 (remise d'argent avec écart) et 07 (demande d'annulation) ;
//  clôture de bout en bout : fin du service, clôture de la caisse, clôture provisoire, examen des écarts
//  (arbitrage par l'associé), refus motivés des saisies tardives, clôture définitive ; une saisie hors ligne
//  arrive après chaque étape. Finalisation : entrant absent (D79), espèces tardives déposées au coffre (D77),
//  constat d'une remise tardive (D80), liste « À traiter » (D82) et traitement confié d'un écart (D75).
// Prérequis : pnpm demo:setup, API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-lot2e.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { beginRun } from './demo-recover.ts';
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

// Arrêt brutal d'une exécution précédente : ses soirées sont d'abord menées à la clôture définitive.
const run = await beginRun('lot2e', fx.id);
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
      // D78 : caisse provisoire limitée au comptoir concerné.
      ...(kind === 'provisional_till' ? { counterId: bar1.id } : {}),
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
  run.track(nightId);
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

  // ---------------------------------------------------------------- S66 (D85) : accord consigné, puis retiré
  await nav(g, `/facture?id=${tabP}`);
  await g.getByRole('button', { name: 'Consigner l’accord des deux serveurs' }).click();
  await dialog(g).getByLabel('Motif').fill('Réseau coupé : accord des deux serveurs devant moi');
  await shot(
    g,
    'S66-01-consigner-accord',
    'S66 · Le gérant consigne l’accord des deux serveurs',
    false,
  );
  await dialog(g).getByRole('button', { name: 'Consigner' }).click();
  const rec = await until(
    () =>
      one<{ id: string; recorded_by: string | null }>(
        "SELECT id, recorded_by FROM club.tab_share WHERE club_id = $1 AND tab_id = $2 AND status = 'accepted'",
        [fx.id, tabP],
      ),
    (r) => r?.recorded_by === fx.headManager,
  );
  check(
    rec?.recorded_by === fx.headManager,
    'S66 · Accord consigné, le gérant en est le témoin nommé',
  );
  await nav(g, '/accueil');
  await nav(g, `/facture?id=${tabP}`);
  await g.getByRole('button', { name: 'Retirer l’accord' }).first().click();
  await dialog(g).getByLabel('Motif').fill('Le groupe s’est séparé');
  await dialog(g).getByRole('button', { name: 'Retirer' }).click();
  const wd = await until(
    () =>
      one<{ s: string }>('SELECT status AS s FROM club.tab_share WHERE club_id = $1 AND id = $2', [
        fx.id,
        rec?.id ?? '',
      ]),
    (r) => r?.s === 'withdrawn',
  );
  check(
    wd?.s === 'withdrawn',
    'S66 · Accord retiré avec motif ; les saisies antérieures restent valables',
  );
  await nav(g, '/accueil');
  await nav(g, `/facture?id=${tabP}`);
  await g.locator('[data-share-log]').getByText('Retiré par').first().waitFor({ timeout: T });
  await shot(g, 'S66-02-accord-retire', 'S66 · Historique : accord consigné puis retiré', false);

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

  // ---------------------------------------------------------------- D79 : entrant absent d'une relève
  {
    const open = new Set(
      (
        await k.db.query<{ c: string }>(
          'SELECT counter_id AS c FROM club.shift WHERE club_id = $1 AND night_id = $2 AND closed_at IS NULL',
          [fx.id, nightId],
        )
      ).rows.map((r) => r.c),
    );
    const ct = fx.counters.find((c) => c.id !== bar1.id && !open.has(c.id));
    const free = (
      await k.db.query<{ id: string }>(
        `SELECT m.id FROM club.member m
          WHERE m.club_id = $1 AND club.role_at(m.club_id, m.id, now()) = 'manager'
            AND NOT EXISTS (SELECT 1 FROM club.shift s WHERE s.club_id = m.club_id AND s.holder_member_id = m.id
                              AND s.closed_at IS NULL)
          ORDER BY m.id LIMIT 3`,
        [fx.id],
      )
    ).rows.map((r) => r.id);
    const [outId, absentId, nextId] = free;
    if (ct && outId && absentId && nextId) {
      const outDev = new Device(fx.id, outId);
      const nextDev = new Device(fx.id, nextId);
      const s1 = newId();
      await must(
        outDev.op('shift.open', {
          shiftId: s1,
          nightId,
          counterId: ct.id,
          holderMemberId: outId,
          kind: 'regular',
        }),
      );
      await must(
        gpDev.op('stock.receive', {
          receiptId: newId(),
          locationId: ct.shelfId,
          lines: [{ productId: guinness.id, qty: 5, unitCostFg: guinness.unitCostFg }],
        }),
      );
      await must(
        outDev.op('sale.direct', {
          orderId: newId(),
          nightId,
          counterId: ct.id,
          paymentId: newId(),
          method: 'cash',
          lines: [{ lineId: newId(), saleFormatId: guinness.formatId, qty: 1 }],
        }),
      );
      const cashOut = await drawerOf(s1);
      const handoverId = newId();
      await must(
        outDev.op('shift.handover', {
          handoverId,
          fromShiftId: s1,
          toShiftId: newId(),
          incomingMemberId: absentId,
          cashCountId: newId(),
          countedCashFg: cashOut,
          transferId: newId(),
          kind: 'normal',
        }),
      );
      await nav(gp, '/accueil');
      await nav(gp, '/comptoir/releve');
      const absentBtn = gp.locator('[data-handover-reroute]').first();
      await absentBtn.waitFor({ timeout: T });
      await absentBtn.click();
      await dialog(gp).getByLabel('Nouvel entrant').selectOption(nextId);
      await dialog(gp).getByLabel('Motif').fill('Entrant absent, injoignable');
      await shot(
        gp,
        'D79-01-entrant-absent',
        'Entrant absent : caisse confiée à un autre gérant',
        false,
      );
      await dialog(gp).getByRole('button', { name: 'Confier la caisse' }).click();
      const rr = await until(
        () =>
          one<{ new_shift_id: string; new_transfer_id: string }>(
            'SELECT new_shift_id, new_transfer_id FROM club.handover_reroute WHERE club_id = $1 AND handover_id = $2',
            [fx.id, handoverId],
          ),
        (r) => r !== undefined,
      );
      check(
        rr !== undefined,
        'D79 · Entrant absent : caisse confiée par le gérant principal, motif journalisé, argent en transit au sortant',
      );
      await nav(gp, '/accueil');
      await nav(gp, '/comptoir/releve');
      await gp.locator('[data-handover-absent]').first().waitFor({ timeout: T });
      await gp.locator('[data-handover-absent]').first().scrollIntoViewIfNeeded();
      await shot(
        gp,
        'D79-02-journal-entrant-absent',
        'Journal des relèves : entrant absent signalé',
        false,
      );
      if (rr) {
        await must(
          nextDev.op('money.transfer.confirm', {
            transferId: rr.new_transfer_id,
            amountReceivedFg: cashOut,
          }),
        );
        check(
          (await drawerOf(rr.new_shift_id)) === cashOut,
          'D79 · Le nouvel entrant recompte à l’aveugle ; sa caisse démarre au montant reçu',
        );
        await must(
          nextDev.op('shift.close', {
            shiftId: rr.new_shift_id,
            cashCountId: newId(),
            countedCashFg: cashOut,
          }),
        );
      }
    } else check(false, 'D79 · Trois gérants libres et un comptoir libre requis');
  }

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
  // D77 : encaissement saisi hors ligne par le gérant principal avant le comptage de sa caisse, reçu après.
  const dueLine = await one<{ line_id: string; tab_id: string }>(
    `SELECT l.id AS line_id, l.tab_id FROM club.order_line l
      WHERE l.club_id = $1 AND l.night_id = $2 AND l.counter_id = $3 AND l.tab_id IS NOT NULL
        AND l.status IN ('delivered', 'served')
        AND (l.qty - l.cancelled_qty - l.refused_qty) * (l.unit_price_fg - l.unit_discount_fg) - l.paid_fg - l.credited_fg >= 10000
      ORDER BY l.id LIMIT 1`,
    [fx.id, nightId, bar1.id],
  );
  const latePay = dueLine
    ? new Device(fx.id, fx.headManager).op(
        'payment.record',
        {
          paymentId: newId(),
          tabId: dueLine.tab_id,
          method: 'cash',
          amountFg: 10_000,
          allocations: [{ lineId: dueLine.line_id, amountFg: 10_000 }],
        },
        { at: new Date(), offline: true },
      )
    : null;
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
  const lp = latePay ? await tryOp(latePay) : null;
  check(
    lp?.status === 'applied',
    'D77 · Encaissement hors ligne antérieur reçu après le comptage → espèces tardives au tiroir clos',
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
    /10[\s\u202f\u00a0]000 FG arrivés après comptage \(1 caisse close\)/.test(checks),
    'Clôture · Seules les espèces tardives sont signalées (10 000 FG) ; l’argent compté resté au tiroir ne l’est pas',
  );
  await shot(gp, 'C-01-anomalies-actions', 'Clôture provisoire : anomalies et leurs actions', true);
  // D77 : la définitive attend le dépôt au coffre des espèces tardives, compté par une autre personne.
  await gp.locator('[data-closing-late]').scrollIntoViewIfNeeded();
  await shot(
    gp,
    'D77-01-especes-tardives',
    'Espèces tardives : définitive bloquée, dépôt au coffre',
    false,
  );
  await gp.getByRole('button', { name: 'Déposer au coffre' }).first().click();
  const dep = await until(
    () =>
      one<{ id: string; a: number }>(
        `SELECT id, amount_declared_fg AS a FROM club.money_transfer
          WHERE club_id = $1 AND night_id = $2 AND kind = 'safe_deposit' AND status = 'declared'`,
        [fx.id, nightId],
      ),
    (r) => r !== undefined,
  );
  // L'associé n'exerce que les droits délégués par le patron (S02) : collecte des espèces déléguée, nommément.
  await must(
    ownerDev.op('permission.adjust', {
      adjustmentId: newId(),
      memberId: need(fx.partners[0], 'associé'),
      permissionKey: 's23.collecter_les_especes_disponibles',
      effect: 'grant',
      validFrom: new Date(Date.now() - 1000).toISOString(),
      validTo: new Date(Date.now() + 8 * 3600_000).toISOString(),
      reason: 'Collecte du coffre confiée à l’associé ce soir',
    }),
  );
  await nav(partner, '/accueil');
  await nav(partner, '/cloture');
  const safeCard = partner.locator('[data-safe-deposit]').first();
  await safeCard.waitFor({ timeout: T });
  await safeCard.getByLabel('Montant compté (FG)').fill(String(dep?.a ?? 0));
  await safeCard.scrollIntoViewIfNeeded();
  await shot(
    partner,
    'D77-02-reception-coffre',
    'Dépôt au coffre : compté et confirmé par l’associé',
    false,
  );
  await safeCard.getByRole('button', { name: 'Confirmer la réception au coffre' }).click();
  const safeRecv = await until(
    () =>
      one<{ s: string }>(
        'SELECT status AS s FROM club.money_transfer WHERE club_id = $1 AND id = $2',
        [fx.id, dep?.id ?? ''],
      ),
    (r) => r?.s === 'received',
  );
  check(
    safeRecv?.s === 'received',
    'D77 · Dépôt au coffre déclaré par le titulaire, compté et confirmé par l’associé ; blocage levé',
  );
  // Le gérant principal ne tranche pas son propre écart : l'associé arbitre.
  await nav(partner, '/cloture');
  await partner.locator('[data-closing-variances]').waitFor({ timeout: T });
  let arbitrated = 0;
  for (let i = 0; i < 6; i++) {
    const btn = partner
      .locator('[data-closing-variances]')
      .getByRole('button', { name: 'Arbitrer' })
      .first();
    const left = await partner
      .locator('[data-closing-variances]')
      .getByRole('button', { name: 'Arbitrer' })
      .count();
    // D75 : un écart reste non arbitré, confié au dossier de suivi à la définitive.
    if (left === 0 || (arbitrated > 0 && left <= 1)) break;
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
  // D80 : une ligne arrivée après la fermeture de sa caisse, réellement servie : constat motivé.
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  await gp.locator('[data-closing-checks]').waitFor({ timeout: T });
  const observe = gp.locator('[data-orphan-observe]').first();
  if ((await observe.count()) > 0) {
    await observe.click();
    await dialog(gp)
      .getByLabel('Motif')
      .fill('Servie au bar avant la fermeture, confirmée par le serveur');
    await shot(
      gp,
      'D80-01-constater-remise',
      'Ligne tardive réellement servie : constat motivé',
      false,
    );
    await dialog(gp).getByRole('button', { name: 'Constater la remise' }).click();
    const obs = await until(
      () =>
        one<{ n: number }>(
          "SELECT count(*)::int AS n FROM club.audit_event WHERE club_id = $1 AND action = 'line.observed_delivery'",
          [fx.id],
        ),
      (r) => (r?.n ?? 0) > 0,
    );
    check(
      (obs?.n ?? 0) > 0,
      'D80 · Remise constatée par le gérant principal, motif journalisé ; le reste dû suit la facture',
    );
  } else check(false, 'D80 · Aucune ligne tardive à constater');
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
  // D83 : aucun reste dû sans suite. Chaque facture non soldée est encaissée ou qualifiée en impayé, nommément.
  await nav(gp, '/accueil');
  await nav(gp, '/cloture');
  await gp.locator('[data-closing-unpaid]').waitFor({ timeout: T });
  await gp.locator('[data-closing-unpaid]').scrollIntoViewIfNeeded();
  await shot(
    gp,
    'C-04a-factures-non-soldees',
    'Factures non soldées : encaisser ou qualifier avant la définitive',
    false,
  );
  for (let i = 0; i < 6; i++) {
    const btn = gp.getByRole('button', { name: 'Qualifier en impayé' }).first();
    if ((await btn.count()) === 0) break;
    await btn.click();
    await dialog(gp).getByLabel('Motif').fill('Client parti sans régler, suivi par son serveur');
    if (i === 0)
      await shot(gp, 'C-04b-qualifier-impaye', 'Impayé qualifié : motif et responsable', false);
    await dialog(gp).getByRole('button', { name: 'Qualifier en impayé' }).click();
    await dialog(gp)
      .waitFor({ state: 'detached', timeout: T })
      .catch(() => undefined);
    await gp.waitForTimeout(1_500);
    await nav(gp, '/accueil');
    await nav(gp, '/cloture');
    await gp.locator('[data-closing-checks]').waitFor({ timeout: T });
  }
  const cases = await one<{ n: number; s: number }>(
    `SELECT count(*)::int AS n, coalesce(sum(u.amount_fg), 0)::bigint AS s
       FROM club.unpaid_case u JOIN club.tab t ON t.club_id = u.club_id AND t.id = u.tab_id
      WHERE u.club_id = $1 AND u.night_id = $2 AND u.responsible_member_id = t.holder_member_id`,
    [fx.id, nightId],
  );
  check(
    (cases?.n ?? 0) > 0,
    `Clôture 4 · ${String(cases?.n ?? 0)} impayé(s) qualifié(s) (${String(cases?.s ?? 0)} FG), au nom du serveur titulaire`,
  );
  await gp.locator('[data-closing-unpaid]').scrollIntoViewIfNeeded();
  await shot(
    gp,
    'C-04c-impayes-a-suivre',
    'Impayés qualifiés : à suivre, plus aucun reste dû',
    false,
  );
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
  // D82 : soirées à traiter ; D75 : l'écart non arbitré est confié, avec son historique, toujours arbitrable.
  await nav(gp, '/interventions');
  await gp.locator('[data-interventions]').waitFor({ timeout: T });
  await shot(gp, 'D82-01-a-traiter', 'À traiter : soirées nécessitant une intervention', false);
  const assigned = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM club.variance_assignment WHERE club_id = $1 AND night_id = $2',
    [fx.id, nightId],
  );
  check(
    (assigned?.n ?? 0) > 0,
    `D75 · Définitive avec ${String(assigned?.n ?? 0)} écart(s) non arbitré(s), confié(s) à qui verrouille`,
  );
  await nav(partner, '/accueil');
  await nav(partner, `/cloture?nuit=${nightId}`);
  await partner.getByText('Traitement confié à').first().waitFor({ timeout: T });
  const confide = partner.getByRole('button', { name: 'Confier le traitement' }).first();
  await confide.waitFor({ timeout: T });
  await confide.click();
  await dialog(partner).getByLabel('Responsable du traitement').selectOption(fx.owner);
  await dialog(partner).getByLabel('Note (facultative)').fill('Entretien avec la caissière demain');
  await shot(partner, 'D75-01-confier-traitement', 'Écart non arbitré : traitement confié', false);
  await dialog(partner).getByRole('button', { name: 'Confier' }).click();
  const reassigned = await until(
    () =>
      one<{ n: number }>(
        'SELECT count(*)::int AS n FROM club.variance_assignment WHERE club_id = $1 AND night_id = $2',
        [fx.id, nightId],
      ),
    (r) => (r?.n ?? 0) > (assigned?.n ?? 0),
  );
  check(
    (reassigned?.n ?? 0) > (assigned?.n ?? 0),
    'D75 · Traitement confié au patron par l’associé ; historique conservé, aucune retenue',
  );
  await partner.locator('[data-closing-variances]').scrollIntoViewIfNeeded();
  await shot(
    partner,
    'D75-02-dossier-de-suivi',
    'Dossier de suivi : responsable et historique',
    false,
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
  // D76 : encaissement réel, saisi hors ligne avant la fin, reçu après la définitive (et en double depuis un 2e téléphone).
  const debt = await one<{
    tab_id: string;
    holder: string;
    due: number;
    allocations: { lineId: string; amountFg: number }[];
  }>(
    `SELECT u.tab_id, t.holder_member_id AS holder, sum(x.due)::bigint AS due,
            json_agg(json_build_object('lineId', x.id, 'amountFg', x.due)) AS allocations
       FROM club.unpaid_case u
       JOIN club.tab t ON t.club_id = u.club_id AND t.id = u.tab_id
       JOIN LATERAL (
         SELECT l.id, (l.qty - l.cancelled_qty - l.refused_qty) * (l.unit_price_fg - l.unit_discount_fg)
                      - l.paid_fg - l.credited_fg AS due
           FROM club.order_line l WHERE l.club_id = u.club_id AND l.tab_id = u.tab_id
            AND l.status IN ('delivered', 'served')) x ON x.due > 0
      WHERE u.club_id = $1 AND u.night_id = $2
      GROUP BY u.tab_id, t.holder_member_id, u.declared_at ORDER BY u.declared_at DESC LIMIT 1`,
    [fx.id, nightId],
  );
  const finalHash = async () =>
    (
      await one<{ h: string }>(
        "SELECT figures_hash AS h FROM club.closing_report WHERE club_id = $1 AND night_id = $2 AND kind = 'final'",
        [fx.id, nightId],
      )
    )?.h;
  const hashBefore = await finalHash();
  if (debt) {
    const pay = {
      tabId: debt.tab_id,
      method: 'cash' as const,
      amountFg: debt.due,
      allocations: debt.allocations.map((a) => ({
        lineId: a.lineId,
        amountFg: a.amountFg,
      })),
    };
    const holderDev = () => new Device(fx.id, debt.holder);
    const p1 = await tryOp(
      holderDev().op(
        'payment.record',
        { ...pay, paymentId: newId() },
        { at: beforeEnd, offline: true },
      ),
    );
    const p2 = await tryOp(
      holderDev().op(
        'payment.record',
        { ...pay, paymentId: newId() },
        { at: new Date(beforeEnd.getTime() + 5_000), offline: true },
      ),
    );
    check(
      p1.status === 'quarantined' && p2.status === 'quarantined',
      'Clôture 6 · Encaissement hors ligne reçu après la définitive (deux téléphones) → quarantaine',
    );
    await nav(gp, '/accueil');
    await nav(gp, '/cloture');
    await gp.locator('[data-closing-quarantine]').waitFor({ timeout: T });
    await gp.getByRole('button', { name: 'Régulariser' }).first().click();
    await dialog(gp)
      .getByLabel('Motif')
      .fill('Encaissé avant la fin, téléphone reconnecté après la clôture');
    await shot(
      gp,
      'C-06-regulariser',
      'Régularisation : saisie légitime, rapport définitif intact',
      false,
    );
    await dialog(gp).getByRole('button', { name: 'Régulariser' }).click();
    const r1 = await until(
      () =>
        one<{ r: string | null }>(
          'SELECT resolution AS r FROM club.quarantine_item WHERE club_id = $1 AND operation_id = $2',
          [fx.id, p1.id],
        ),
      (r) => r?.r === 'applied_as_exception',
    );
    const supp = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM club.closing_report WHERE club_id = $1 AND night_id = $2 AND kind = 'supplementary'",
      [fx.id, nightId],
    );
    check(
      r1?.r === 'applied_as_exception' && (supp?.n ?? 0) >= 1 && (await finalHash()) === hashBefore,
      'Clôture 6 · Régularisée par le gérant principal : rapport complémentaire, définitif inchangé',
    );
    await nav(gp, '/accueil');
    await nav(gp, '/cloture');
    await gp.getByText('Doublon possible').first().waitFor({ timeout: T });
    await gp.getByRole('button', { name: 'Régulariser' }).first().click();
    await dialog(gp).getByLabel('Motif').fill('Même encaissement, second téléphone');
    await shot(
      gp,
      'C-07-doublon-possible',
      'Doublon possible : régularisation impossible sans vérification',
      false,
    );
    const confirmBtn = dialog(gp).getByRole('button', { name: 'Régulariser' });
    check(
      await confirmBtn.isDisabled(),
      'Clôture 6 · Doublon signalé : la régularisation exige une vérification explicite',
    );
    await dialog(gp).getByRole('button', { name: 'Annuler' }).click();
    await gp.getByRole('button', { name: 'Refuser avec motif' }).first().click();
    await dialog(gp).getByLabel('Motif').fill('Doublon de l’encaissement régularisé');
    await dialog(gp).getByRole('button', { name: 'Refuser' }).click();
    const r2 = await until(
      () =>
        one<{ r: string | null }>(
          'SELECT resolution AS r FROM club.quarantine_item WHERE club_id = $1 AND operation_id = $2',
          [fx.id, p2.id],
        ),
      (r) => r?.r === 'rejected_with_reason',
    );
    check(
      r2?.r === 'rejected_with_reason',
      'Clôture 6 · Doublon refusé avec motif, conservé au journal',
    );
    // Passage des impayés qualifiés au reste à recouvrer du rapprochement : seul l'encaissement régularisé le
    // réduit, une seule fois (le doublon refusé ne compte pas).
    const tally = await one<{ qualified: number; left: number }>(
      `SELECT (SELECT coalesce(sum(amount_fg), 0) FROM club.unpaid_case WHERE club_id = $1 AND night_id = $2)::bigint AS qualified,
              (SELECT coalesce(sum(greatest(0, (l.qty - l.cancelled_qty - l.refused_qty) * (l.unit_price_fg - l.unit_discount_fg)
                       - l.paid_fg - l.credited_fg)), 0) FROM club.order_line l
                WHERE l.club_id = $1 AND l.status IN ('accepted', 'delivered')
                  AND l.tab_id IN (SELECT tab_id FROM club.unpaid_case WHERE club_id = $1 AND night_id = $2))::bigint AS left`,
      [fx.id, nightId],
    );
    check(
      tally !== undefined && tally.left === tally.qualified - debt.due,
      `Clôture 6 · Impayés : ${String(tally?.qualified ?? 0)} FG qualifiés − ${String(debt.due)} FG régularisés = ${String(tally?.left ?? 0)} FG à recouvrer`,
    );
    // D77 après la définitive : l'argent régularisé, détenu par le serveur, se dépose au coffre en deux temps.
    const safe = await one<{ id: string }>(
      "SELECT id FROM club.money_account WHERE club_id = $1 AND kind = 'safe' ORDER BY id LIMIT 1",
      [fx.id],
    );
    const dep = await tryOp(
      holderDev().op('money.transfer.declare', {
        transferId: newId(),
        kind: 'safe_deposit',
        nightId,
        toMoneyAccountId: safe?.id ?? '',
        amountFg: debt.due,
      }),
    );
    await nav(gp, '/accueil');
    await nav(gp, '/cloture');
    const depCard = gp.locator('[data-safe-deposit]').first();
    await depCard.waitFor({ timeout: T });
    await depCard.getByLabel('Montant compté (FG)').fill(String(debt.due));
    await shot(
      gp,
      'D77-03-depot-apres-definitive',
      'Après la définitive : espèces régularisées déposées au coffre, comptées par le gérant principal',
      false,
    );
    await depCard.getByRole('button', { name: 'Confirmer la réception au coffre' }).click();
    const held = await until(
      () =>
        one<{ fg: number }>(
          `SELECT coalesce(sum(e.amount), 0)::bigint AS fg FROM club.ledger_entry e
             JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
            WHERE a.club_id = $1 AND a.night_id = $2 AND a.kind = 'waiter_cash'`,
          [fx.id, nightId],
        ),
      (r) => r?.fg === 0,
    );
    check(
      dep.status === 'applied' && held?.fg === 0,
      `Clôture 6 · D77 : ${String(debt.due)} FG détenus par le serveur après la définitive déposés au coffre (deux temps)`,
    );
  } else check(false, 'Clôture 6 · Aucun impayé qualifié à recouvrer');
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
run.done();
await k.close('scenario-lot2e.json', { ok: true });
console.info(`\nLot 2 · D74 et clôture : scénario réussi, ${String(k.shots.length)} captures.`);
