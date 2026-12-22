// Vitrine : une soirée fictive DÉJÀ EN PLEINE ACTIVITÉ au Prestige Club (3 comptoirs, formule Standard),
// pour examiner immédiatement les tableaux de bord sans rejouer une soirée à la main.
// Tout passe par le moteur d'opérations (applyOperation), comme depuis les appareils : aucune écriture
// directe en base, aucun montant inventé hors des prix du catalogue. Base de DÉVELOPPEMENT uniquement.
//
// Contenu : 3 caisses ouvertes, 8 serveurs actifs, tables occupées (dont VIP et une table partagée par deux
// serveurs), commandes nouvelles, à remettre, remises et refusées, factures réglées, partiellement réglées et
// non réglées, ventes directes, remises d'argent en transit, écarts de caisse, demandes d'annulation et un
// article épuisé à un comptoir. Les alertes de stock (seuils) viendront avec leur module (Lot 2).
//
// Usage : pnpm demo:showcase (comptes : .local/demo/comptes.json, rubrique « prestige… »).
import { allocatePayment, fg, type BillLine, type OperationEnvelope } from '@noctis/domain';
import {
  adminUrl,
  applyOperation,
  appUrl,
  buildFixtures,
  createPool,
  Device,
  newId,
  type ApplyResult,
} from '@noctis/db';

const fx = buildFixtures();
const c = fx.clubs.prestige;
const app = createPool(appUrl('dev'), 4);
const admin = createPool(adminUrl('dev'), 1);

// Horloge de la soirée : ouverture il y a 2 h 30, puis les événements s'enchaînent jusqu'à maintenant.
const START = Date.now() - 150 * 60_000;
let clock = START;
const at = (minutes = 3) => {
  clock = Math.min(clock + minutes * 60_000, Date.now() - 30_000);
  return new Date(clock);
};

const devices = new Map<string, Device>();
const dev = (memberId: string) => {
  let d = devices.get(memberId);
  if (!d) {
    d = new Device(c.id, memberId);
    devices.set(memberId, d);
  }
  return d;
};
let applied = 0;
async function must(op: OperationEnvelope): Promise<ApplyResult> {
  const r = await applyOperation(app, op);
  if (r.status !== 'applied')
    throw new Error(`${op.type} refusée : ${r.errorCode ?? ''} ${JSON.stringify(r.result)}`);
  applied++;
  return r;
}
const product = (key: string) => {
  const p = c.products.find((x) => x.key === key);
  if (!p) throw new Error(`produit ${key}`);
  return p;
};
const table = (label: string) => {
  const t = c.tables.find((x) => x.label === label);
  if (!t) throw new Error(`table ${label}`);
  return t;
};

// ---------------------------------------------------------------- soirée et caisses
const gp = c.headManager;
const running = await admin.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [c.id],
);
for (const n of running.rows)
  await must(dev(gp).op('night.end_service', { nightId: n.id }, { at: new Date(START - 60_000) }));

const nightId = newId();
await must(
  dev(gp).op(
    'night.open',
    { nightId, label: 'Soirée vitrine', openingMode: 'manager' },
    { at: new Date(START) },
  ),
);
const shifts = new Map<string, { shiftId: string; holder: string; name: string }>();
for (const counter of c.counters) {
  const shiftId = newId();
  await must(
    dev(counter.holder).op(
      'shift.open',
      {
        shiftId,
        nightId,
        counterId: counter.id,
        holderMemberId: counter.holder,
        kind: 'regular',
      },
      { at: at(2) },
    ),
  );
  shifts.set(counter.id, { shiftId, holder: counter.holder, name: counter.name });
}
const [bar1, bar2, bar3] = c.counters as [
  (typeof c.counters)[0],
  (typeof c.counters)[0],
  (typeof c.counters)[0],
];

// Réassort de chaque comptoir (réception de stock par le titulaire) : les démonstrations répétées sur la base
// de développement ne doivent pas laisser les étagères vides. Niveau visé : 40 unités par produit.
for (const counter of c.counters) {
  const lines: { productId: string; qty: number; unitCostFg: number }[] = [];
  for (const p of c.products) {
    const r = await admin.query<{ free: number }>(
      `SELECT coalesce(sum(b.balance), 0)::int AS free FROM club.ledger_balance b
         JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
        WHERE b.club_id = $1 AND a.kind = 'stock_free' AND a.location_id = $2 AND a.product_id = $3`,
      [c.id, counter.shelfId, p.id],
    );
    const missing = 40 - (r.rows[0]?.free ?? 0);
    if (missing > 0) lines.push({ productId: p.id, qty: missing, unitCostFg: p.unitCostFg });
  }
  if (lines.length)
    await must(
      dev(counter.holder).op(
        'stock.receive',
        { receiptId: newId(), locationId: counter.shelfId, lines },
        { at: at(3) },
      ),
    );
}

// Chaque espace a ses tables ordinaires et VIP (D46) : une table VIP en terrasse, créée une fois.
const terrasse = c.areas.find((x) => x.name === 'Terrasse');
const tv = await admin.query(
  "SELECT 1 FROM club.venue_table WHERE club_id = $1 AND label = 'TV1'",
  [c.id],
);
if (terrasse && tv.rowCount === 0)
  await must(
    dev(gp).op(
      'table.save',
      { tableId: newId(), areaId: terrasse.id, label: 'TV1', capacity: 8, vip: true, active: true },
      { at: at(1) },
    ),
  );

// ---------------------------------------------------------------- commandes
interface Placed {
  orderId: string;
  tabId: string;
  counter: (typeof c.counters)[0];
  waiter: string;
  lines: { lineId: string; qty: number; unitPriceFg: number }[];
}
async function order(
  waiter: string,
  counter: (typeof c.counters)[0],
  tab:
    | { tabId: string; isNew: true; tableId?: string; customerLabel?: string }
    | { tabId: string; isNew: false },
  items: [string, number][],
): Promise<Placed> {
  const lines = items.map(([key, qty]) => ({
    lineId: newId(),
    saleFormatId: product(key).formatId,
    qty,
  }));
  const orderId = newId();
  const r = await must(
    dev(waiter).op(
      'order.create',
      { orderId, nightId, counterId: counter.id, tab, lines },
      { at: at() },
    ),
  );
  const priced = r.result['lines'] as { lineId: string; unitPriceFg: number }[];
  return {
    orderId,
    tabId: tab.tabId,
    counter,
    waiter,
    lines: lines.map((l) => ({
      lineId: l.lineId,
      qty: l.qty,
      unitPriceFg: priced.find((p) => p.lineId === l.lineId)?.unitPriceFg ?? 0,
    })),
  };
}
const holder = (o: Placed) => o.counter.holder;
async function accept(o: Placed) {
  await must(
    dev(holder(o)).op(
      'line.decide',
      { decisions: o.lines.map((l) => ({ lineId: l.lineId, accept: true })) },
      { at: at(1) },
    ),
  );
}
async function deliver(o: Placed) {
  await must(
    dev(holder(o)).op(
      'line.deliver',
      { deliveries: o.lines.map((l) => ({ deliveryId: newId(), lineId: l.lineId, qty: l.qty })) },
      { at: at(2) },
    ),
  );
}
async function serve(o: Placed) {
  await accept(o);
  await deliver(o);
}
const billLines = (orders: Placed[]): BillLine[] =>
  orders.flatMap((o) =>
    o.lines.map((l) => ({
      lineId: l.lineId,
      status: 'delivered' as const,
      qty: l.qty,
      cancelledQty: 0,
      unitPriceFg: l.unitPriceFg,
      unitDiscountFg: 0,
      paidFg: 0,
      creditedFg: 0,
    })),
  );
/** Paiement en espèces d'une facture (montant partiel possible), par le serveur ou au comptoir. */
async function pay(by: string, tabId: string, orders: Placed[], amountFg?: number) {
  const lines = billLines(orders);
  const total = lines.reduce((a, l) => a + l.qty * l.unitPriceFg, 0);
  const amount = amountFg ?? total;
  const allocations = allocatePayment(fg(amount), lines);
  await must(
    dev(by).op(
      'payment.record',
      { paymentId: newId(), tabId, method: 'cash', amountFg: amount, allocations },
      { at: at(2) },
    ),
  );
  return amount;
}
const newTab = (tableLabel: string | null, customerLabel?: string) => ({
  tabId: newId(),
  isNew: true as const,
  ...(tableLabel ? { tableId: table(tableLabel).id } : {}),
  ...(customerLabel ? { customerLabel } : {}),
});

const w = c.waiters.slice(0, 8);
const [w1, w2, w3, w4, w5, w6, w7, w8] = w as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
const vipTables = c.tables.filter((t) => t.vip).map((t) => t.label);
const plain = c.tables.filter((t) => !t.vip).map((t) => t.label);
const vip1 = vipTables[0] ?? 'T7';
const vip2 = vipTables[1] ?? 'T14';
const [p1, p2, p3, p4, p5, p6, p7, p8] = plain as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

// 1. Table VIP servie et réglée au serveur, argent remis puis compté avec un écart.
const a1 = await order(w1, bar1, newTab(vip1, 'Anniversaire de Mariam'), [
  ['moet', 1],
  ['redbull', 4],
]);
await serve(a1);
const cashA = await pay(w1, a1.tabId, [a1]);
// 2. Même table VIP : un deuxième serveur ouvre sa propre facture, servie, non réglée.
const a2 = await order(w2, bar1, newTab(vip1, 'Ami en veste bleue'), [
  ['hennessy', 1],
  ['coca', 3],
]);
await serve(a2);
// 3. Salle : plusieurs commandes sur une facture, paiement partiel.
const b1 = await order(w3, bar2, newTab(p1, 'Groupe de collègues'), [
  ['skol', 6],
  ['eau', 2],
]);
await serve(b1);
const b2 = await order(w3, bar2, { tabId: b1.tabId, isNew: false }, [['skol', 4]]);
await serve(b2);
await pay(w3, b1.tabId, [b1, b2], 60_000);
// 4. Facture réglée au comptoir par le client.
const c1 = await order(w4, bar2, newTab(p2), [
  ['guinness', 4],
  ['malta', 2],
]);
await serve(c1);
await pay(bar2.holder, c1.tabId, [c1]);
// 5. Commande acceptée, à remettre.
const d1 = await order(w5, bar3, newTab(p3, 'Table du fond'), [
  ['absolut', 1],
  ['redbull', 3],
]);
await accept(d1);
// 6. Demande d'annulation en attente sur une ligne acceptée.
const e1 = await order(w6, bar3, newTab(p4), [
  ['jwblack', 1],
  ['coca', 4],
]);
await accept(e1);
const cancelLine = e1.lines[1];
if (cancelLine)
  await must(
    dev(w6).op(
      'line.cancel_request',
      {
        requestId: newId(),
        lineId: cancelLine.lineId,
        qty: 2,
        reason: 'Deux clients sont partis avant d’être servis',
      },
      { at: at(1) },
    ),
  );
// 7. Commande refusée (motif renvoyé au serveur).
const f1 = await order(w7, bar1, newTab(p5), [['moet', 2]]);
await must(
  dev(bar1.holder).op(
    'line.decide',
    {
      decisions: f1.lines.map((l) => ({
        lineId: l.lineId,
        accept: false,
        reason: 'Plus de Moët au Bar 1 : proposez le Bar 3',
      })),
    },
    { at: at(1) },
  ),
);
// 8. Bar 3 : les dernières bouteilles de Moët réservées (article épuisé au comptoir).
const free = await admin.query<{ free: number }>(
  `SELECT coalesce(sum(b.balance), 0)::int AS free FROM club.ledger_balance b
     JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
    WHERE b.club_id = $1 AND a.kind = 'stock_free' AND a.location_id = $2 AND a.product_id = $3`,
  [c.id, bar3.shelfId, product('moet').id],
);
const left = free.rows[0]?.free ?? 0;
if (left > 0) {
  const g1 = await order(w8, bar3, newTab(vip2, 'Carré VIP · invités du DJ'), [['moet', left]]);
  await accept(g1);
}
// 9. Nouvelles commandes, pas encore traitées par le comptoir.
await order(w1, bar1, newTab(p6), [
  ['skol', 3],
  ['eau', 3],
]);
await order(w4, bar2, newTab(p7, 'Couple au bar'), [['guinness', 2]]);
await order(w2, bar3, { tabId: a2.tabId, isNew: false }, [['redbull', 2]]);
// 10. Factures servies et réglées au serveur ; une servie non réglée.
const h1 = await order(w5, bar2, newTab(p8), [
  ['skol', 5],
  ['coca', 1],
]);
await serve(h1);
const cashH = await pay(w5, h1.tabId, [h1]);
const i1 = await order(w7, bar3, newTab(plain[8] ?? 'T17'), [
  ['guinness', 3],
  ['eau', 1],
]);
await serve(i1);
// 11. Ventes directes (clients debout) à chaque comptoir.
for (const [counter, items] of [
  [bar1, [['eau', 2]]],
  [
    bar2,
    [
      ['skol', 2],
      ['coca', 1],
    ],
  ],
  [bar3, [['redbull', 1]]],
  [bar1, [['guinness', 2]]],
] as const) {
  await must(
    dev(counter.holder).op(
      'sale.direct',
      {
        orderId: newId(),
        nightId,
        counterId: counter.id,
        paymentId: newId(),
        method: 'cash',
        lines: items.map(([key, qty]) => ({
          lineId: newId(),
          saleFormatId: product(key).formatId,
          qty,
        })),
      },
      { at: at(2) },
    ),
  );
}
// 12. Remises d'argent : une comptée avec écart, une comptée juste, une en transit.
async function handover(waiter: string, counter: (typeof c.counters)[0], amountFg: number) {
  const transferId = newId();
  const shift = shifts.get(counter.id);
  await must(
    dev(waiter).op(
      'money.transfer.declare',
      { transferId, kind: 'cash_handover', nightId, toShiftId: shift?.shiftId, amountFg },
      { at: at(2) },
    ),
  );
  return transferId;
}
const t1 = await handover(w1, bar1, cashA);
await must(
  dev(bar1.holder).op(
    'money.transfer.confirm',
    { transferId: t1, amountReceivedFg: cashA - 10_000, note: 'Un billet de 10 000 manquant' },
    { at: at(2) },
  ),
);
const t2 = await handover(w3, bar2, 60_000);
await must(
  dev(bar2.holder).op(
    'money.transfer.confirm',
    { transferId: t2, amountReceivedFg: 60_000 },
    { at: at(1) },
  ),
);
await handover(w5, bar2, cashH);

const summary = await admin.query<{ n: number; open_tabs: number; pending: number }>(
  `SELECT (SELECT count(*) FROM club.service_order WHERE club_id = $1 AND night_id = $2)::int AS n,
          (SELECT count(*) FROM club.tab WHERE club_id = $1 AND night_id = $2 AND status = 'open')::int AS open_tabs,
          (SELECT count(*) FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status = 'pending')::int AS pending`,
  [c.id, nightId],
);
await app.end();
await admin.end();
const s = summary.rows[0];
console.info(
  `Vitrine prête au ${c.name} : ${String(applied)} opérations, ${String(s?.n ?? 0)} commandes, ` +
    `${String(s?.open_tabs ?? 0)} factures ouvertes, ${String(s?.pending ?? 0)} lignes en attente du comptoir.`,
);
console.info(
  'Comptes : .local/demo/comptes.json (patronne : multi ; gérants : prestigeGerant, prestigeGerant2, prestigeGerant3 ; serveurs : serveur, prestigeServeur, prestigeServeur2).',
);
