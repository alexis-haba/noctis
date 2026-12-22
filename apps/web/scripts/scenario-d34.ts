// D34 · accords nominatifs du patron, joués dans l'application réelle (Prestige Club, Bar 1).
//  1. Demande à distance : le gérant d'origine valide une annulation « Offert » (S22) ; la demande part sur le
//     téléphone de la patronne, qui accorde ; l'opération exacte (préparée et retenue) part alors seule.
//  2. Refus motivé : l'opération retenue est abandonnée, rien n'est appliqué.
//  3. Hors ligne : QR de l'opération exacte → code à 6 chiffres lié à son contenu → l'opération part au retour
//     du réseau. Conséquences vérifiées : registre « offert », stock du comptoir inchangé, historique.
// Prérequis : pnpm demo:setup, API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-d34.ts
import { applyOperation, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { join, resolve } from 'node:path';
import { ROOT, startKit, T, type Kit } from './demo-kit.ts';

type Page = Awaited<ReturnType<Kit['device']>>;

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/accords'));
const k = await startKit(OUT, 'Prestige');
const { check, shot, nav, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const bar1 = need(fx.counters[0], 'Bar 1');
const waiter = need(fx.waiters[1], 'serveur 1');
const skol = need(
  fx.products.find((p) => p.key === 'skol'),
  'skol',
);
const table = need(
  fx.tables.find((t) => !t.vip),
  'table',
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
await must(gpDev.op('night.open', { nightId, label: 'Accords D34', openingMode: 'manager' }));
await must(
  holder.op('shift.open', {
    shiftId: newId(),
    nightId,
    counterId: bar1.id,
    holderMemberId: bar1.holder,
    kind: 'regular',
  }),
);
await must(
  holder.op('stock.receive', {
    receiptId: newId(),
    locationId: bar1.shelfId,
    lines: [{ productId: skol.id, qty: 30, unitCostFg: skol.unitCostFg }],
  }),
);

/** Ligne remise de 2 Skol, non payée, avec une demande d'annulation d'une bouteille. */
async function deliveredLine(reason: string) {
  const lineId = newId();
  await must(
    w.op('order.create', {
      orderId: newId(),
      nightId,
      counterId: bar1.id,
      tab: { tabId: newId(), isNew: true, tableId: table.id },
      lines: [{ lineId, saleFormatId: skol.formatId, qty: 2 }],
    }),
  );
  await must(
    holder.op('line.serve', {
      items: [{ lineId, acceptQty: 2, deliverQty: 2, deliveryId: newId() }],
    }),
  );
  await must(w.op('line.cancel_request', { requestId: newId(), lineId, qty: 1, reason }));
  const n = await one<{ number: number }>(
    'SELECT o.number FROM club.service_order o JOIN club.order_line l ON l.club_id = o.club_id AND l.order_id = o.id WHERE l.id = $1',
    [lineId],
  );
  return { lineId, number: need(n, 'numéro').number };
}
const balance = async (kind: string, col: string, val: string) =>
  (
    await one<{ s: number }>(
      `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.account_balance b
         JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
        WHERE b.club_id = $1 AND a.kind = $2 AND a.${col} = $3`,
      [fx.id, kind, val],
    )
  )?.s ?? 0;
const shelf = () => balance('stock_free', 'location_id', bar1.shelfId);
const offered = () => balance('offered', 'night_id', nightId);
const cancellation = (lineId: string) =>
  one<{ outcome: string; by: string | null }>(
    'SELECT outcome, authorized_by AS by FROM club.line_cancellation WHERE line_id = $1',
    [lineId],
  );

/** Le gérant ouvre la validation de l'annulation et choisit « Offert ». */
async function openOffer(gp: Page, number: number) {
  await nav(gp, '/comptoir?f=cancel');
  await gp
    .locator('.nx-orow')
    .filter({ hasText: `#${String(number)}` })
    .click({ timeout: T });
  await gp.getByRole('button', { name: 'Valider l’annulation' }).first().click({ timeout: T });
  const box = dialog(gp);
  await box.locator('[data-cancel-outcome]').waitFor({ timeout: T });
  await box.getByRole('button', { name: 'Offert', exact: true }).click();
  await box.locator('[data-auth-picker]').waitFor({ timeout: T });
  return box;
}

const gp = await k.device('gerant-bar1', 'desk');
const boss = await k.device('patronne', 'phone');
try {
  await k.signIn(gp, k.acc('prestigeGerant'));
  await k.signIn(boss, k.acc('multi'));
  const ownerId = fx.owner;

  // 1. Demande à distance, accordée.
  const a = await deliveredLine('Client fidèle, geste commercial');
  const stock0 = await shelf();
  const offered0 = await offered();
  let box = await openOffer(gp, a.number);
  check(
    !(await box.getByRole('button', { name: 'Moi-même' }).count()),
    '1. Le gérant n’a pas le droit S22 : « Moi-même » n’est pas proposé',
  );
  await box.getByLabel('Message pour le responsable (facultatif)').fill('Habitué de la table');
  await shot(gp, 'A1-01-demande-a-distance', 'Accord demandé à distance à la patronne', false);
  await box.getByRole('button', { name: 'Valider l’annulation' }).click();
  const req1 = await until(
    () =>
      one<{ id: string; approver: string; hash: string }>(
        `SELECT id, approver_member_id AS approver, target_hash AS hash FROM club.approval_request
          WHERE club_id = $1 AND target_type = 'line.cancel' AND target_envelope->'payload'->>'lineId' = $2`,
        [fx.id, a.lineId],
      ),
    (r) => r !== undefined,
  );
  check(req1?.approver === ownerId, '1. Demande enregistrée, adressée à la patronne');
  check(
    (await cancellation(a.lineId)) === undefined,
    '1. Rien n’est appliqué avant l’accord (pas d’autorisation implicite)',
  );
  await nav(boss, '/accueil');
  await boss.locator('[data-approval-alert]').waitFor({ timeout: T * 2 });
  await shot(boss, 'A1-02-notification-patronne', 'Notification de la demande sur le téléphone');
  await boss.getByRole('button', { name: 'Décider' }).click();
  await boss.locator(`[data-approval="${need(req1, 'demande').id}"]`).waitFor({ timeout: T });
  const card = await boss.locator(`[data-approval="${need(req1, 'demande').id}"]`).innerText();
  check(
    card.includes('Annulation') && card.includes('Offert') && card.includes('Habitué'),
    '1. La patronne voit le contenu exact (devenir, valeur, motif, message)',
  );
  await shot(boss, 'A1-03-a-decider', 'Demande à décider : opération exacte');
  await boss
    .locator(`[data-approval="${need(req1, 'demande').id}"]`)
    .getByRole('button', { name: /^Accorder · Annulation/ })
    .click();
  const c1 = await until(
    () => cancellation(a.lineId),
    (r) => r !== undefined,
    120,
  );
  check(
    c1?.outcome === 'offered' && c1.by === ownerId,
    '1. Accord donné → l’annulation retenue part seule, « Offert » signé par la patronne',
  );
  check((await shelf()) === stock0, '1. Stock du comptoir inchangé (jamais de seconde sortie)');
  check((await offered()) > offered0, '1. Registre : la valeur passe en consommation offerte');
  const off = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM club.approval WHERE club_id = $1 AND target_operation_id =
       (SELECT target_operation_id FROM club.approval_request WHERE id = $2)`,
    [fx.id, need(req1, 'demande').id],
  );
  check(off?.n === 1, '1. Un seul accord, lié à l’opération exacte');

  // 2. Refus motivé.
  const b = await deliveredLine('Erreur de saisie');
  box = await openOffer(gp, b.number);
  await box.getByRole('button', { name: 'Valider l’annulation' }).click();
  const req2 = await until(
    () =>
      one<{ id: string }>(
        `SELECT id FROM club.approval_request
          WHERE club_id = $1 AND target_envelope->'payload'->>'lineId' = $2`,
        [fx.id, b.lineId],
      ),
    (r) => r !== undefined,
  );
  await nav(boss, '/accords');
  await boss.locator(`[data-approval="${need(req2, 'demande').id}"]`).waitFor({ timeout: T * 2 });
  await boss
    .locator(`[data-approval="${need(req2, 'demande').id}"]`)
    .getByRole('button', { name: /^Refuser · Annulation/ })
    .click();
  const rbox = dialog(boss);
  await rbox.getByRole('textbox').fill('La bouteille a été consommée');
  await shot(boss, 'A2-01-refus-motive', 'Refus motivé (obligatoire)', false);
  await rbox.getByRole('button', { name: 'Refuser', exact: true }).click();
  const d2 = await until(
    () =>
      one<{ decision: string; reason: string }>(
        'SELECT decision, reason FROM club.approval_decision WHERE request_id = $1',
        [need(req2, 'demande').id],
      ),
    (r) => r !== undefined,
  );
  check(
    d2?.decision === 'refused' && d2.reason.includes('consommée'),
    '2. Refus enregistré avec son motif',
  );
  await nav(gp, '/accords');
  await gp.getByRole('tab', { name: /^Mes demandes/ }).click();
  await gp
    .locator(`[data-approval="${need(req2, 'demande').id}"][data-status="refused"]`)
    .waitFor({ timeout: T * 2 });
  await shot(gp, 'A2-02-demande-refusee', 'Côté gérant : demande refusée, motif affiché');
  check((await cancellation(b.lineId)) === undefined, '2. Après refus, rien n’est appliqué');

  // 3. Hors ligne : code lié au contenu exact.
  const c = await deliveredLine('Bouteille offerte au DJ');
  box = await openOffer(gp, c.number);
  await k.network(gp, false);
  await k.network(boss, false);
  await box.getByRole('button', { name: 'Code', exact: true }).click();
  await box.getByRole('button', { name: /^Afficher le QR pour/ }).click();
  const qr = box.locator('[data-approval-qr]');
  await qr.waitFor({ timeout: T });
  const payload = need((await qr.getAttribute('data-approval-qr')) ?? undefined, 'QR');
  check(payload.startsWith('NXA:'), '3. QR de l’opération exacte affiché hors ligne');
  await shot(gp, 'A3-01-qr-accord', 'Hors ligne : QR de l’opération à autoriser', false);
  await nav(boss, `/accords/code?d=${encodeURIComponent(payload)}`); // lecture du QR par la caméra
  await boss.getByRole('button', { name: 'Générer le code d’accord' }).click({ timeout: T });
  const code = (await boss.locator('[data-code]').innerText()).replace(/\D/g, '');
  check(/^\d{6}$/.test(code), '3. La patronne génère le code sans réseau');
  await shot(boss, 'A3-02-code-patronne', 'Code à dicter, valable pour ce contenu exact');
  await box.getByLabel(/^Code d’accord de/).fill(code);
  await box.getByRole('button', { name: 'Valider l’annulation' }).click();
  check(
    (await cancellation(c.lineId)) === undefined,
    '3. Hors ligne, l’opération reste sur le téléphone',
  );
  await k.network(gp, true);
  await k.network(boss, true);
  const c3 = await until(
    () => cancellation(c.lineId),
    (r) => r !== undefined,
    120,
  );
  check(
    c3?.outcome === 'offered' && c3.by === ownerId,
    '3. Au retour du réseau : code accepté, « Offert » signé par la patronne',
  );
  await nav(boss, '/accords');
  await boss.getByRole('tab', { name: 'Historique' }).click();
  await boss.locator('[data-approval]').first().waitFor({ timeout: T });
  await shot(boss, 'A4-01-historique', 'Historique des demandes et décisions');
  const hist = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM club.approval_decision WHERE club_id = $1 AND request_id = ANY($2)',
    [fx.id, [need(req1, 'demande').id, need(req2, 'demande').id]],
  );
  check(hist?.n === 2, '4. Historique : une décision par demande, append-only');
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-d34.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
await k.close('scenario-d34.json', { ok: true });
console.info(`\nD34 · accords : scénario réussi, ${String(k.shots.length)} captures.`);
