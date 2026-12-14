// Opérations simultanées sur plusieurs appareils : aucun double effet, aucun double paiement,
// aucune double sortie de stock, aucun solde négatif.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  apply,
  balanceOf,
  fx,
  newId,
  ok,
  openNight,
  pools,
  product,
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.horizon;
let n: Night;

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Concurrence');
});
afterAll(close);

describe('idempotence sous concurrence', () => {
  it('la même opération envoyée 10 fois en parallèle n’a qu’un seul effet', async () => {
    const w = new Device(club.id, club.waiters[0]!);
    const orderId = newId();
    const op = w.op('order.create', {
      orderId,
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId: newId(), isNew: true },
      lines: [{ lineId: newId(), saleFormatId: product(club, 'skol').formatId, qty: 1 }],
    });
    const rs = await Promise.all(Array.from({ length: 10 }, () => apply(app, op)));
    expect(rs.filter((r) => r.status === 'applied' && !r.replay)).toHaveLength(1);
    expect(rs.filter((r) => r.replay)).toHaveLength(9);
    expect(new Set(rs.map((r) => JSON.stringify(r.result))).size).toBe(1);
    expect(
      await sql(admin, 'SELECT 1 FROM club.service_order WHERE id = $1', [orderId]),
    ).toHaveLength(1);
  });
});

describe('double paiement', () => {
  it('deux appareils encaissent la même ligne en même temps : un seul paiement passe', async () => {
    const waiter = new Device(club.id, club.waiters[1]!);
    const o = await quickOrder(app, n, waiter, { qty: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    await ok(app, m.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }));
    await ok(
      app,
      m.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: o.lineId, qty: 2 }] }),
    );
    const pay = (d: Device) =>
      d.op('payment.record', {
        paymentId: newId(),
        tabId: o.tabId,
        method: 'cash',
        amountFg: o.amountFg,
        allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
      });
    const waiterPhone2 = new Device(club.id, club.waiters[1]!); // second téléphone du même serveur
    const rs = await Promise.all([
      apply(app, pay(waiter)),
      apply(app, pay(m)),
      apply(app, pay(waiterPhone2)),
    ]);
    expect(rs.filter((r) => r.status === 'applied')).toHaveLength(1);
    expect(rs.filter((r) => r.errorCode === 'OVERPAYMENT')).toHaveLength(2);
    const [l] = await sql<{ paid_fg: number }>(
      admin,
      'SELECT paid_fg FROM club.order_line WHERE id = $1',
      [o.lineId],
    );
    expect(l?.paid_fg).toBe(o.amountFg);
    // Le dû de la facture est soldé exactement : ni créance, ni trop-perçu.
    const [rec] = await sql<{ b: number }>(
      admin,
      `SELECT coalesce(sum(b.balance), 0)::bigint AS b FROM club.account_balance b JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id WHERE a.kind = 'tab_receivable' AND a.dim_key = $1`,
      [`ref=${o.tabId}`],
    );
    expect(rec?.b).toBe(0);
  });
});

describe('double sortie de stock', () => {
  it('deux remises simultanées de la même ligne : une seule sortie', async () => {
    const waiter = new Device(club.id, club.waiters[2]!);
    const o = await quickOrder(app, n, waiter, { qty: 2, counterIndex: 1 });
    const m = n.managerDevices.get(o.counterId)!;
    await ok(app, m.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }));
    const second = new Device(club.id, m.memberId);
    const rs = await Promise.all(
      [m, second].map((d) =>
        apply(
          app,
          d.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: o.lineId, qty: 2 }] }),
        ),
      ),
    );
    expect(rs.filter((r) => r.status === 'applied')).toHaveLength(1);
    expect(rs.filter((r) => r.errorCode === 'LINE_STATE')).toHaveLength(1);
    expect(
      await sql(admin, 'SELECT 1 FROM club.line_delivery WHERE line_id = $1', [o.lineId]),
    ).toHaveLength(1);
  });

  it('dernières bouteilles : deux acceptations concurrentes en ligne → une seule réservée', async () => {
    const counter = club.counters[7]!;
    const hennessy = product(club, 'hennessy');
    const free = await balanceOf(admin, club.id, 'stock_free', {
      location_id: counter.shelfId,
      product_id: hennessy.id,
    });
    const qty = Math.floor(free / 2) + 1; // deux demandes qui ne tiennent pas ensemble
    const ws = [new Device(club.id, club.waiters[3]!), new Device(club.id, club.waiters[4]!)];
    const orders = await Promise.all(
      ws.map((w, i) =>
        quickOrder(app, n, w, { productKey: 'hennessy', qty, counterIndex: 7, tableIndex: 10 + i }),
      ),
    );
    const m = n.managerDevices.get(counter.id)!;
    const phone2 = new Device(club.id, m.memberId);
    const rs = await Promise.all(
      orders.map((o, i) =>
        apply(
          app,
          (i === 0 ? m : phone2).op('line.decide', {
            decisions: [{ lineId: o.lineId, accept: true }],
          }),
        ),
      ),
    );
    expect(rs.filter((r) => r.status === 'applied')).toHaveLength(1);
    expect(rs.filter((r) => r.errorCode === 'STOCK_INSUFFICIENT')).toHaveLength(1);
    expect(
      await balanceOf(admin, club.id, 'stock_free', {
        location_id: counter.shelfId,
        product_id: hennessy.id,
      }),
    ).toBe(free - qty);
  });

  it('acceptation saisie hors ligne au-delà du stock : servie, jamais de solde négatif, écart à examiner', async () => {
    const counter = club.counters[6]!;
    const moet = product(club, 'moet');
    const free = await balanceOf(admin, club.id, 'stock_free', {
      location_id: counter.shelfId,
      product_id: moet.id,
    });
    const w = new Device(club.id, club.waiters[5]!);
    const o = await quickOrder(app, n, w, { productKey: 'moet', qty: free + 2, counterIndex: 6 });
    const m = n.managerDevices.get(counter.id)!;
    const r = await ok(
      app,
      m.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }, { offline: true }),
    );
    expect(r.status).toBe('applied');
    expect(
      await balanceOf(admin, club.id, 'stock_free', {
        location_id: counter.shelfId,
        product_id: moet.id,
      }),
    ).toBe(0);
    const [v] = await sql<{ qty: number; status: string }>(
      admin,
      "SELECT qty, status FROM club.stock_variance WHERE source = 'offline_excess' AND source_id = $1",
      [o.lineId],
    );
    expect(v).toEqual({ qty: -2, status: 'to_review' });
  });
});

describe('charge : centaines d’opérations parallèles', () => {
  it('300 opérations simultanées de 50 serveurs et 8 comptoirs : registre cohérent', async () => {
    const waiters = club.waiters.map((id) => new Device(club.id, id));
    const t0 = performance.now();
    const created = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        quickOrder(app, n, waiters[i % waiters.length]!, {
          productKey: i % 3 === 0 ? 'coca' : 'skol',
          qty: 1 + (i % 3),
          counterIndex: i % 8,
          tableIndex: 20 + i,
        }),
      ),
    );
    const decided = await Promise.all(
      created.map((o) =>
        apply(
          app,
          n.managerDevices
            .get(o.counterId)!
            .op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }),
        ),
      ),
    );
    const delivered = await Promise.all(
      created.map((o) =>
        apply(
          app,
          n.managerDevices.get(o.counterId)!.op('line.deliver', {
            deliveries: [
              { deliveryId: newId(), lineId: o.lineId, qty: 1 + (created.indexOf(o) % 3) },
            ],
          }),
        ),
      ),
    );
    const ms = performance.now() - t0;
    expect(decided.every((r) => r.status === 'applied')).toBe(true);
    expect(delivered.every((r) => r.status === 'applied')).toBe(true);
    console.info(
      `[charge] 300 opérations en ${Math.round(ms)} ms (${Math.round(300_000 / ms)} op/s)`,
    );
    // Invariants globaux du registre de l'établissement.
    const [unbalanced] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM (SELECT e.tx_id, a.unit, a.product_id FROM club.ledger_entry e JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
        WHERE e.club_id = $1 GROUP BY 1, 2, 3 HAVING sum(e.amount) <> 0) x`,
      [club.id],
    );
    expect(unbalanced?.n).toBe(0);
    const [neg] = await sql<{ n: number }>(
      admin,
      'SELECT count(*)::int AS n FROM club.ledger_balance WHERE club_id = $1 AND non_negative AND balance < 0',
      [club.id],
    );
    expect(neg?.n).toBe(0);
    const [drift] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.ledger_balance b
        WHERE b.club_id = $1 AND b.balance <> (SELECT coalesce(sum(amount), 0) FROM club.ledger_entry e WHERE e.club_id = b.club_id AND e.account_id = b.account_id)`,
      [club.id],
    );
    expect(drift?.n).toBe(0);
  });
});
