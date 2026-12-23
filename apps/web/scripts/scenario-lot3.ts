// Lot 3 · Comptes du matin, dans l'application réelle (Prestige Club, plusieurs comptoirs et serveurs) :
//  3.2 livraison avec articles abîmés et à retourner, registre des dommages et décisions nommées ;
//  3.3 contrôle des restes à la reprise (S33, S43), refus après mouvement, rapprochement d'écarts (S28) ;
//  3.4 bouteille entamée suivie en ml : ouverture, perte, mesure (S21) ;
//  (les étapes suivantes s'ajoutent ici au fil du lot).
// Reproductible après un arrêt brutal : les soirées d'une exécution interrompue sont d'abord menées à la clôture
// définitive par le moteur (demo-recover). Prérequis : pnpm demo:setup, API et aperçu web démarrés.
// Usage : node apps/web/scripts/scenario-lot3.ts [dossier de sortie]
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { beginRun, recoverNight } from './demo-recover.ts';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot3'));
const k = await startKit(OUT, 'Prestige');
const { check, shot, nav, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const product = (key: string) =>
  need(
    fx.products.find((p) => p.key === key),
    key,
  );
const skol = product('skol');
const malta = product('malta');
const bar1 = need(fx.counters[0], 'Bar 1');
const storeroom = need(fx.storerooms[0], 'magasin');
const app = createPool(appUrl('dev'), 4);
const n = (v: unknown) => Number(v ?? 0);
const must = async (op: OperationEnvelope) => {
  const r = await applyOperation(app, op);
  if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
  return r;
};
const gpDev = new Device(fx.id, fx.headManager);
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

// Arrêt brutal d'une exécution précédente, ou soirée de démonstration restée ouverte : menées à la définitive.
const run = await beginRun('lot3', fx.id);
const leftover = (
  await k.db.query<{ id: string }>(
    "SELECT id FROM club.night WHERE club_id = $1 AND status <> 'closed_final' ORDER BY opened_at",
    [fx.id],
  )
).rows;
if (leftover.length > 0)
  console.info(
    `Reprise de ${String(leftover.length)} soirée(s) de démonstration restée(s) ouverte(s)…`,
  );
for (const r of leftover) await recoverNight(k.db, app, fx.id, r.id);

const gp = await k.device('gerant-principal', 'desk');
const boss = await k.device('patronne', 'phone');

try {
  await k.signIn(gp, k.acc('prestigeGerant'));

  // ---------------------------------------------------------------- 3.2 / D101 · livraison et dommages (S30)
  await nav(gp, '/stock/livraisons');
  await gp.getByRole('button', { name: 'Nouvelle livraison' }).click({ timeout: T });
  const form = gp.locator('[data-delivery-form]');
  await form.waitFor({ timeout: T });
  await form.getByRole('button', { name: 'Occasionnel' }).click();
  await form.getByLabel('Nom du fournisseur occasionnel').fill('Brasserie de démonstration');
  await form.getByLabel('Document remis').selectOption('delivery_note');
  const blRef = `BL-${String(Date.now()).slice(-6)}`;
  await form.getByLabel('Référence du document').fill(blRef);
  await form.getByLabel('Ajouter une boisson du catalogue').fill('Skol');
  await form.getByRole('button', { name: skol.name, exact: true }).click();
  const line = gp.locator('[data-delivery-line]').first();
  await line.getByRole('textbox', { name: 'Saisir · Facturées (unités)' }).fill('100');
  await line.getByRole('textbox', { name: 'Saisir · Acceptées (vendables)' }).fill('96');
  await line.getByRole('textbox', { name: 'Saisir · Endommagées' }).fill('4');
  const summary = await gp.locator('[data-delivery-summary]').innerText();
  check(
    /Vendables\s*96/.test(summary) && /retourner\s*4/i.test(summary),
    'S30 · 100 livrées dont 4 cassées : 96 vendables, 4 au registre des dommages (avant envoi)',
  );
  await shot(gp, 'S30-01-livraison', 'S30 · Livraison : acceptées, abîmées, au coût du bon', false);
  const before = await bal('stock_quarantine', 'a.product_id = $3', [skol.id]);
  await gp.getByRole('button', { name: 'Confirmer la réception' }).click();
  const receipt = await until(
    () =>
      one<{ id: string; accepted: number; damaged: number; delivered: number }>(
        `SELECT r.id, l.qty_accepted AS accepted, l.qty_damaged AS damaged, l.qty_delivered AS delivered
           FROM club.stock_receipt r JOIN club.stock_receipt_line l ON l.club_id = r.club_id AND l.receipt_id = r.id
          WHERE r.club_id = $1 AND l.product_id = $2 AND r.reference = $3`,
        [fx.id, skol.id, blRef],
      ),
    (r) => r !== undefined && r.delivered === 100,
  );
  check(
    receipt?.accepted === 96 &&
      receipt.damaged === 4 &&
      (await bal('stock_quarantine', 'a.product_id = $3', [skol.id])) === before + 4,
    'S30 · Bon enregistré : 96 vendables, 4 en quarantaine (registre des dommages), coût figé',
  );
  await gp.getByRole('button', { name: /Registre des dommages/ }).click();
  const dmg = gp.locator('[data-damage]').first();
  await dmg.waitFor({ timeout: T });
  await shot(
    gp,
    'S30-02-registre-dommages',
    'S30 · Registre des dommages : décision attendue',
    false,
  );
  await dmg.getByRole('button', { name: 'Perte définitive' }).click();
  await dialog(gp)
    .getByLabel('Motif')
    .fill('Bouteilles cassées à la livraison, constat du livreur');
  await shot(gp, 'S30-03-perte-definitive', 'S30 · Perte définitive nommée et motivée', false);
  await dialog(gp).getByRole('button', { name: 'Confirmer la décision' }).click();
  const decided = await until(
    () =>
      one<{ n: number }>(
        `SELECT count(*)::int AS n FROM club.damage_decision x JOIN club.damage_record d
            ON d.club_id = x.club_id AND d.id = x.damage_id
          WHERE x.club_id = $1 AND d.source_id = $2 AND x.decision = 'written_off'`,
        [fx.id, receipt?.id ?? ''],
      ),
    (r) => (r?.n ?? 0) > 0,
  );
  check(
    (decided?.n ?? 0) === 1,
    'S30 · Perte définitive enregistrée, au coût figé, imputée à personne',
  );

  // ---------------------------------------------------------------- D99 · prise en charge du stock (S33, S43)
  // La veille : un apport réel à l'étagère du Bar 1, comptage de clôture, puis fin de service.
  const eve = newId();
  await must(
    gpDev.op('night.open', { nightId: eve, label: 'Lot 3 · Veille', openingMode: 'manager' }),
  );
  await must(
    gpDev.op('stock.receive', {
      receiptId: newId(),
      locationId: bar1.shelfId,
      lines: [{ productId: skol.id, qty: 6, unitCostFg: skol.unitCostFg }],
    }),
  );
  const shelfStock = async () =>
    (
      await k.db.query<{ product_id: string; name: string; qty: string }>(
        `SELECT a.product_id, p.name, sum(b.balance) AS qty FROM club.account_balance b
           JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
           JOIN club.product p ON p.club_id = a.club_id AND p.id = a.product_id
          WHERE a.club_id = $1 AND a.location_id = $2 AND a.unit = 'unit' AND a.kind IN ('stock_free', 'stock_reserved')
          GROUP BY a.product_id, p.name HAVING sum(b.balance) > 0`,
        [fx.id, bar1.shelfId],
      )
    ).rows;
  await must(
    gpDev.op('stock.count', {
      countId: newId(),
      locationId: bar1.shelfId,
      kind: 'closing',
      lines: (await shelfStock()).map((r) => ({ productId: r.product_id, countedQty: n(r.qty) })),
    }),
  );
  await must(gpDev.op('night.end_service', { nightId: eve }));
  const nightId = newId();
  await must(
    gpDev.op('night.open', {
      nightId,
      label: `Lot 3 · Reprise ${new Date().toISOString().slice(11, 16)}`,
      openingMode: 'manager',
    }),
  );
  const prev = await one<{ id: string; label: string }>(
    `SELECT id, label FROM club.night WHERE club_id = $1 AND id = $2`,
    [fx.id, eve],
  );
  const left = await shelfStock();
  const short = left.find((r) => n(r.qty) >= 2);
  // La patronne demande un contrôle du Bar 1 : recomptage complet obligatoire, à l'aveugle.
  const ownerDev = new Device(fx.id, fx.owner);
  await must(
    ownerDev.op('stock.check_request', {
      requestId: newId(),
      locationIds: [bar1.shelfId],
      surprise: false,
      note: 'Contrôle avant la soirée',
    }),
  );
  await nav(gp, '/accueil');
  await nav(gp, '/stock/livraisons');
  await gp.getByRole('button', { name: 'Reprise du stock' }).click({ timeout: T });
  const panel = gp.locator('[data-takeover-panel]');
  await panel.waitFor({ timeout: T });
  const pick = panel.getByLabel('Emplacement');
  if ((await pick.count()) > 0) await pick.selectOption(bar1.shelfId);
  const tcard = gp.locator(`[data-takeover="${bar1.shelfId}"]`);
  await tcard.getByText('Recomptage complet exigé').waitFor({ timeout: T });
  const blindText = await tcard.innerText();
  check(
    blindText.includes('Contrôle demandé par le patron') &&
      !left.some((r) => blindText.includes(`${r.name}\n${String(n(r.qty))}`)),
    'D99 · Contrôle exigé : motif affiché, aucune quantité théorique révélée',
  );
  await shot(
    gp,
    'D99-01-reprise-controle-exige',
    'D99 · Reprise du stock — Bar 1 : recomptage exigé, à l’aveugle',
    false,
  );
  for (const r of left)
    await tcard
      .getByRole('textbox', { name: `Saisir · ${r.name}`, exact: true })
      .fill(String(n(r.qty) - (r === short ? 2 : 0)));
  const bottles = (
    await k.db.query<{ number: number; product: string; ml: string }>(
      `SELECT b.number, p.name AS product, (SELECT sum(e.ml) FROM club.bottle_event e WHERE e.club_id = b.club_id
              AND e.bottle_id = b.id) AS ml
         FROM club.open_bottle b JOIN club.product p ON p.club_id = b.club_id AND p.id = b.product_id
        WHERE b.club_id = $1 AND b.location_id = $2 AND b.status = 'open'`,
      [fx.id, bar1.shelfId],
    )
  ).rows;
  for (const b of bottles)
    await tcard
      .getByRole('textbox', { name: `Saisir · N° ${String(b.number)} · ${b.product} (ml)` })
      .fill(String(n(b.ml)));
  await tcard.getByRole('button', { name: 'Valider le comptage et prendre en charge' }).click();
  const v33 = await until(
    () =>
      one<{ qty: number; night_id: string; attribution: string }>(
        `SELECT v.qty, v.night_id, v.attribution FROM club.stock_variance v
           JOIN club.stock_takeover t ON t.club_id = v.club_id AND t.count_id = v.source_id
          WHERE v.club_id = $1 AND t.night_id = $2 AND t.location_id = $3`,
        [fx.id, nightId, bar1.shelfId],
      ),
    (r) => r !== undefined,
  );
  check(
    v33?.qty === -2 && v33.night_id === prev?.id && v33.attribution === 'previous_night',
    `S33 · ${short?.name ?? ''} : 2 manquantes rattachées à la soirée précédente « ${prev?.label ?? ''} », à examiner`,
  );
  const tk = await one<{ required: string; status: string; reasons: unknown }>(
    `SELECT required, status, reasons FROM club.stock_takeover WHERE club_id = $1 AND night_id = $2 AND location_id = $3`,
    [fx.id, nightId, bar1.shelfId],
  );
  const noTx = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM club.ledger_tx t JOIN club.stock_takeover k ON k.club_id = t.club_id
        AND k.operation_id = t.operation_id
      WHERE t.club_id = $1 AND k.night_id = $2 AND t.kind IN ('stock_receipt', 'stock_damaged')`,
    [fx.id, nightId],
  );
  check(
    tk?.required === 'full' && tk.status === 'counted' && noTx?.n === 0,
    'D99 · Prise en charge comptée : mode et motif gardés, jamais une entrée de marchandises',
  );
  await tcard.getByText('Stock pris en charge').waitFor({ timeout: T });
  await shot(
    gp,
    'D99-02-stock-pris-en-charge',
    'D99 · Stock pris en charge, écart à examiner',
    false,
  );
  // Mode strict sur le magasin : aucun approvisionnement avant la prise en charge.
  await must(
    ownerDev.op('rule.set', {
      ruleVersionId: newId(),
      key: 'stock.takeover.mode',
      scope: 'location',
      scopeId: storeroom,
      value: 'strict',
      reason: 'Magasin sensible',
    }),
  );
  const strict = await applyOperation(
    app,
    gpDev.op('stock.receive', {
      receiptId: newId(),
      locationId: storeroom,
      lines: [{ productId: malta.id, qty: 48, unitCostFg: malta.unitCostFg }],
    }),
  );
  check(
    strict.status === 'rejected' && strict.errorCode === 'VALIDATION',
    'D99 · Mode strict : approvisionnement refusé avant la prise en charge du magasin',
  );
  await must(
    ownerDev.op('rule.set', {
      ruleVersionId: newId(),
      key: 'stock.takeover.mode',
      scope: 'location',
      scopeId: storeroom,
      value: null,
      reason: 'Retour au mode de l’établissement',
    }),
  );
  await must(
    gpDev.op('stock.receive', {
      receiptId: newId(),
      locationId: storeroom,
      lines: [{ productId: malta.id, qty: 48, unitCostFg: malta.unitCostFg }],
    }),
  );
  // D100 : règles de gestion (patronne).
  await k.signIn(boss, k.acc('multi'));
  await nav(boss, '/reglages');
  const rules = boss.locator('[data-business-rules]');
  await rules.waitFor({ timeout: T * 2 });
  await rules.scrollIntoViewIfNeeded();
  await shot(
    boss,
    'D100-01-regles-de-gestion',
    'D100 · Règles de gestion : recommandé, conséquences, héritage',
  );
  const lateShort = short;

  // ---------------------------------------------------------------- 3.3 · rapprochement (S28)
  const shelfMalta = await bal('stock_free', 'a.location_id = $3 AND a.product_id = $4', [
    bar1.shelfId,
    malta.id,
  ]);
  const storeMalta = await bal('stock_free', 'a.location_id = $3 AND a.product_id = $4', [
    storeroom,
    malta.id,
  ]);
  const unexplained0 = await bal('stock_unexplained', 'a.product_id = $3', [malta.id]);
  const total0 = shelfMalta + storeMalta;
  await must(
    gpDev.op('stock.count', {
      countId: newId(),
      locationId: bar1.shelfId,
      kind: 'spot',
      lines: [{ productId: malta.id, countedQty: shelfMalta + 24 }],
    }),
  );
  await must(
    gpDev.op('stock.count', {
      countId: newId(),
      locationId: storeroom,
      kind: 'spot',
      lines: [{ productId: malta.id, countedQty: storeMalta - 24 }],
    }),
  );
  await nav(gp, '/accueil');
  await nav(gp, '/stock/livraisons');
  await gp.getByRole('button', { name: /^Écarts/ }).click();
  const matchBtn = gp.getByRole('button', { name: /Rapprocher du manquant/ }).first();
  await matchBtn.waitFor({ timeout: T });
  await shot(
    gp,
    'S28-01-ecarts-a-rapprocher',
    'S28 · +24 au bar, −24 au magasin : transfert oublié',
    false,
  );
  await matchBtn.click();
  const box = dialog(gp);
  await box.getByLabel('Motif').fill('Transfert de 24 Malta non saisi pendant le rush');
  await box.locator('[data-auth-picker]').waitFor({ timeout: T });
  check(
    (await box.getByRole('button', { name: 'Moi-même' }).count()) === 0,
    'S28 · Le gérant principal ne valide pas seul (« sur accord » du patron)',
  );
  await shot(gp, 'S28-02-accord-demande', 'S28 · Motif et accord nominatif demandé', false);
  await box.getByRole('button', { name: 'Valider le rapprochement' }).click();
  await nav(boss, '/accueil');
  await boss.locator('[data-approval-alert]').waitFor({ timeout: T * 2 });
  await boss.getByRole('button', { name: 'Décider' }).click();
  const grant = boss.getByRole('button', { name: /^Accorder · Transfert oublié/ }).first();
  await grant.waitFor({ timeout: T });
  const card = await boss.locator('[data-approval]').first().innerText();
  check(
    card.includes(malta.name) && card.includes('+24') && card.includes('Transfert de 24'),
    'S28 · La patronne voit le produit, les quantités, les emplacements et le motif',
  );
  await shot(boss, 'S28-03-patronne-decide', 'S28 · Accord de la patronne : contenu exact');
  await grant.click();
  const m28 = await until(
    () =>
      one<{ qty: number; authorized_by: string }>(
        `SELECT qty, authorized_by FROM club.stock_match WHERE club_id = $1 AND product_id = $2 ORDER BY at DESC LIMIT 1`,
        [fx.id, malta.id],
      ),
    (r) => r !== undefined && r.qty === 24,
    120,
  );
  const shelf1 = await bal('stock_free', 'a.location_id = $3 AND a.product_id = $4', [
    bar1.shelfId,
    malta.id,
  ]);
  const store1 = await bal('stock_free', 'a.location_id = $3 AND a.product_id = $4', [
    storeroom,
    malta.id,
  ]);
  check(
    m28?.authorized_by === fx.owner &&
      shelf1 + store1 === total0 &&
      (await bal('stock_unexplained', 'a.product_id = $3', [malta.id])) === unexplained0,
    'S28 · Rapprochés : total inchangé, écarts soldés ensemble, accord signé par la patronne',
  );
  await nav(gp, '/accueil');
  await nav(gp, '/stock/livraisons');
  await gp.getByRole('button', { name: /^Écarts/ }).click();
  await gp.locator('[data-matches]').waitFor({ timeout: T });
  await shot(
    gp,
    'S28-04-rapprochement-valide',
    'S28 · Rapprochement validé, motif et accord tracés',
    false,
  );

  // Recomptage (erreur de saisie) : le comptage initial reste intact ; l'auteur du comptage ne s'autorise pas.
  const row = gp
    .locator('[data-variance]')
    .filter({ hasText: lateShort?.name ?? '' })
    .filter({ hasText: prev?.label ?? 'Lot 3 · Veille' })
    .first();
  await row.getByRole('button', { name: 'Recompter (erreur de saisie)' }).click({ timeout: T });
  const rbox = dialog(gp);
  await rbox
    .getByRole('textbox', { name: 'Saisir · Quantité corrigée' })
    .fill(String(n(lateShort?.qty)));
  await rbox.getByLabel('Motif').fill('Un carton oublié derrière l’étagère');
  check(
    (await rbox.getByRole('button', { name: 'Moi-même' }).count()) === 0,
    'Recomptage : la personne qui a compté ne s’autorise pas elle-même',
  );
  await shot(
    gp,
    'S33-05-recomptage',
    'Recomptage motivé, accord d’une autre personne demandé',
    false,
  );
  await rbox.getByRole('button', { name: 'Enregistrer le recomptage' }).click();
  await nav(boss, '/accueil');
  await boss.locator('[data-approval-alert]').waitFor({ timeout: T * 2 });
  await boss.getByRole('button', { name: 'Décider' }).click();
  const grantR = boss.getByRole('button', { name: /^Accorder · Correction d’une saisie/ }).first();
  await grantR.waitFor({ timeout: T });
  await shot(
    boss,
    'S33-06-patronne-recomptage',
    'Recomptage : la patronne voit la saisie et la correction',
  );
  await grantR.click();
  const rc = await until(
    () =>
      one<{ n: number; orig: number }>(
        `SELECT (SELECT count(*)::int FROM club.stock_variance v WHERE v.club_id = $1 AND v.status = 'explained'
                   AND v.source_id IN (SELECT id FROM club.stock_count WHERE club_id = $1 AND location_id = $2
                                        AND night_id = $3 AND kind IN ('opening', 'recount'))) AS n,
                (SELECT count(*)::int FROM club.stock_count WHERE club_id = $1 AND location_id = $2 AND night_id = $3
                   AND kind = 'opening') AS orig`,
        [fx.id, bar1.shelfId, nightId],
      ),
    (r) => (r?.n ?? 0) >= 2,
    120,
  );
  check(
    (rc?.n ?? 0) >= 2 && rc?.orig === 1,
    'Recomptage accordé : écart initial et correction soldés ensemble, comptage initial conservé',
  );

  // ---------------------------------------------------------------- 3.4 · bouteille entamée (S21)
  // Produit au volume connu (figé) créé pour l'exécution, dose de 50 ml, 2 bouteilles reçues au Bar 1.
  const whisky = newId();
  const whiskyName = `Whisky maison 70 cl · ${whisky.slice(-4)}`;
  await must(
    ownerDev.op('product.save', {
      productId: whisky,
      name: whiskyName,
      category: 'Spiritueux',
      stockUnit: 'bottle',
      volumeMl: 700,
      active: true,
    }),
  );
  const glass = newId();
  await must(
    ownerDev.op('format.save', {
      formatId: glass,
      productId: whisky,
      label: 'Verre 50 ml',
      doseMl: 50,
      kind: 'glass',
      active: true,
    }),
  );
  await must(ownerDev.op('price.set', { priceId: newId(), saleFormatId: glass, priceFg: 60_000 }));
  await must(
    gpDev.op('stock.receive', {
      receiptId: newId(),
      locationId: bar1.shelfId,
      lines: [{ productId: whisky, qty: 2, unitCostFg: 280_000 }],
    }),
  );
  await nav(gp, '/accueil');
  await nav(gp, '/stock/livraisons');
  await gp.getByRole('button', { name: 'Bouteilles entamées' }).click({ timeout: T });
  const bp = gp.locator('[data-bottles-panel]');
  await bp.getByRole('button', { name: 'Ouvrir une bouteille' }).click({ timeout: T * 2 });
  const ob = dialog(gp);
  await ob.getByLabel('Boisson').selectOption({ label: `${whiskyName} · 700 ml` });
  await ob.getByLabel('Emplacement').selectOption(bar1.shelfId);
  await ob.getByRole('button', { name: 'Envoyer' }).click();
  const bottle = await until(
    () =>
      one<{ id: string; number: number }>(
        `SELECT id, number FROM club.open_bottle WHERE club_id = $1 AND product_id = $2 AND status = 'open'`,
        [fx.id, whisky],
      ),
    (r) => r !== undefined,
  );
  const brow = bp.locator(`[data-bottle="${String(bottle?.number ?? 0)}"]`);
  await brow.getByText('700 ml restants').waitFor({ timeout: T * 2 });
  await brow.getByRole('button', { name: /Déclarer une perte/ }).click();
  const lo = dialog(gp);
  await lo.getByLabel('Volume perdu (ml)').fill('50');
  await lo.getByLabel('Motif').fill('Verre renversé au service');
  await lo.getByRole('button', { name: 'Envoyer' }).click();
  await brow.getByText('650 ml restants').waitFor({ timeout: T * 2 });
  await brow.getByRole('button', { name: 'Mesurer' }).click();
  const me = dialog(gp);
  await me.getByRole('textbox', { name: /Reste mesuré/ }).fill('620');
  await me.getByRole('button', { name: 'Envoyer' }).click();
  await brow.getByText('écart -30 ml').waitFor({ timeout: T * 2 });
  const m = await one<{ ml: number; measured: number; stock: number }>(
    `SELECT e.ml, e.measured_ml AS measured,
            (SELECT count(*)::int FROM club.bottle_event x WHERE x.club_id = e.club_id AND x.bottle_id = e.bottle_id
                AND x.kind = 'open') AS stock
       FROM club.bottle_event e WHERE e.club_id = $1 AND e.bottle_id = $2 AND e.kind = 'measure'`,
    [fx.id, bottle?.id],
  );
  const full = await bal(
    'stock_free',
    "a.unit = 'unit' AND a.location_id = $3 AND a.product_id = $4",
    [bar1.shelfId, whisky],
  );
  check(
    m?.ml === -30 && m.measured === 620 && n(full) === 1,
    'S21 · 650 ml attendus, 620 mesurés → −30 ml au registre ; aucune bouteille entière déduite (1 pleine restante)',
  );
  await bp.scrollIntoViewIfNeeded();
  await shot(
    gp,
    'S21-01-bouteille-entamee',
    'S21 · Bouteille entamée : perte et mesure en ml',
    false,
  );
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-lot3.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
run.done();
await k.close('scenario-lot3.json', { ok: true });
console.info(`\nLot 3 : scénario réussi, ${String(k.shots.length)} captures.`);
