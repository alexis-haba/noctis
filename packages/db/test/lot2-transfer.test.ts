// S13 (relève d'un serveur, reprise de facture) et S18 (déplacement d'un groupe) : la reprise garde le vendeur
// initial et l'argent déjà reçu à son nom ; le déplacement ne fusionne rien, ne touche pas l'autre groupe de la
// table et ne change jamais un prix déjà commandé (S34) ; les commandes suivantes prennent le tarif de la table.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  acceptAndDeliver,
  apply,
  balanceOf,
  fx,
  newId,
  ok,
  openNight,
  pools,
  product,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.baobab;
const w1 = new Device(club.id, club.waiters[0]!);
const w2 = new Device(club.id, club.waiters[1]!);
const counter = club.counters[0]!;
let n: Night;

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Reprises et déplacements');
  // Stock propre à cette suite (les autres suites peuvent avoir vidé le rayon).
  const p = product(club, 'guinness');
  await ok(
    app,
    n.gp.op('stock.receive', {
      receiptId: newId(),
      locationId: counter.shelfId,
      lines: [{ productId: p.id, qty: 20, unitCostFg: p.unitCostFg }],
    }),
  );
});
afterAll(close);

const order = async (
  dev: Device,
  tab: { tabId: string; isNew: boolean; tableId?: string },
  qty: number,
) => {
  const lineId = newId();
  const r = await ok(
    app,
    dev.op('order.create', {
      orderId: newId(),
      nightId: n.nightId,
      counterId: counter.id,
      tab: tab.isNew
        ? { tabId: tab.tabId, isNew: true, tableId: tab.tableId! }
        : { tabId: tab.tabId, isNew: false },
      lines: [{ lineId, saleFormatId: product(club, 'guinness').formatId, qty }],
    }),
  );
  const unit = (r.result['lines'] as { unitPriceFg: number }[])[0]?.unitPriceFg ?? 0;
  return { lineId, unit };
};
const tabRow = async (tabId: string) =>
  (
    await sql<{ holder_member_id: string; table_id: string }>(
      admin,
      'SELECT holder_member_id, table_id FROM club.tab WHERE club_id = $1 AND id = $2',
      [club.id, tabId],
    )
  )[0];

describe('S13 · reprise d’une facture ouverte', () => {
  it('payée en partie : le repreneur reçoit le solde, le vendeur et l’argent reçu restent au cédant', async () => {
    const tabId = newId();
    const a = await order(w1, { tabId, isNew: true, tableId: club.tables[1]!.id }, 3);
    await acceptAndDeliver(app, n, counter.id, a.lineId, 3);
    const total = a.unit * 3;
    const paid = a.unit; // une boisson réglée au serveur
    const held0 = await balanceOf(admin, club.id, 'waiter_cash', {
      member_id: w1.memberId,
      night_id: n.nightId,
    });
    await ok(
      app,
      w1.op('payment.record', {
        paymentId: newId(),
        tabId,
        method: 'cash',
        amountFg: paid,
        allocations: [{ lineId: a.lineId, amountFg: paid }],
      }),
    );
    // Un serveur ne reprend pas de lui-même la facture d'un collègue.
    const stolen = await apply(
      app,
      w2.op('tab.transfer', {
        tabTransferId: newId(),
        tabId,
        toMemberId: w2.memberId,
        reason: 'Je la prends',
      }),
    );
    expect(stolen.errorCode).toBe('RIGHT_DENIED');
    // Repreneur inconnu refusé.
    const ghost = await apply(
      app,
      w1.op('tab.transfer', {
        tabTransferId: newId(),
        tabId,
        toMemberId: newId(),
        reason: 'Fin de service',
      }),
    );
    expect(ghost.errorCode).not.toBe('APPLIED');
    expect(ghost.errorCode).toBeTruthy();

    await ok(
      app,
      w1.op('tab.transfer', {
        tabTransferId: newId(),
        tabId,
        toMemberId: w2.memberId,
        reason: 'Fin de service de Moussa',
      }),
    );
    expect((await tabRow(tabId))?.holder_member_id).toBe(w2.memberId);
    // Reste à percevoir : total − payé, au repreneur ; l'argent reçu reste au nom du cédant.
    const [due] = await sql<{ due: number }>(
      admin,
      `SELECT coalesce(sum(b.balance), 0)::bigint AS due FROM club.account_balance b
         JOIN club.ledger_account ac ON ac.club_id = b.club_id AND ac.id = b.account_id
        WHERE b.club_id = $1 AND ac.kind = 'tab_receivable' AND ac.dim_key LIKE '%' || $2 || '%'`,
      [club.id, tabId],
    );
    expect(due?.due).toBe(total - paid);
    expect(
      await balanceOf(admin, club.id, 'waiter_cash', {
        member_id: w1.memberId,
        night_id: n.nightId,
      }),
    ).toBe(held0 + paid);
    const [seller] = await sql<{ waiter_member_id: string }>(
      admin,
      'SELECT o.waiter_member_id FROM club.service_order o JOIN club.order_line l ON l.club_id = o.club_id AND l.order_id = o.id WHERE l.club_id = $1 AND l.id = $2',
      [club.id, a.lineId],
    );
    expect(seller?.waiter_member_id).toBe(w1.memberId);
    // Le repreneur encaisse le solde : à son nom.
    const held2 = await balanceOf(admin, club.id, 'waiter_cash', {
      member_id: w2.memberId,
      night_id: n.nightId,
    });
    await ok(
      app,
      w2.op('payment.record', {
        paymentId: newId(),
        tabId,
        method: 'cash',
        amountFg: total - paid,
        allocations: [{ lineId: a.lineId, amountFg: total - paid }],
      }),
    );
    expect(
      await balanceOf(admin, club.id, 'waiter_cash', {
        member_id: w2.memberId,
        night_id: n.nightId,
      }),
    ).toBe(held2 + total - paid);
    const [tr] = await sql<{ from_member_id: string; to_member_id: string; reason: string }>(
      admin,
      'SELECT from_member_id, to_member_id, reason FROM club.tab_transfer WHERE club_id = $1 AND tab_id = $2',
      [club.id, tabId],
    );
    expect(tr).toEqual({
      from_member_id: w1.memberId,
      to_member_id: w2.memberId,
      reason: 'Fin de service de Moussa',
    });
  });
});

describe('S18 · deux groupes à une table, déplacement de l’un', () => {
  it('l’autre groupe est intact ; les prix commandés sont figés ; la suite suit le tarif de la nouvelle table', async () => {
    const from = club.tables.find((t) => !t.vip)!;
    const to = club.tables.find((t) => t.areaId !== from.areaId)!;
    // Tarif propre à l'espace d'arrivée.
    const fmt = product(club, 'guinness').formatId;
    await ok(
      app,
      new Device(club.id, club.owner).op('price.set', {
        priceId: newId(),
        saleFormatId: fmt,
        areaId: to.areaId,
        priceFg: 99_000,
      }),
    );
    const g1 = newId();
    const g2 = newId();
    const a = await order(w1, { tabId: g1, isNew: true, tableId: from.id }, 2);
    const b = await order(w2, { tabId: g2, isNew: true, tableId: from.id }, 1);
    const before = await sql<{ id: string; unit_price_fg: number; qty: number }>(
      admin,
      'SELECT id, unit_price_fg, qty FROM club.order_line WHERE club_id = $1 AND id IN ($2, $3) ORDER BY id',
      [club.id, a.lineId, b.lineId],
    );
    await ok(
      app,
      w1.op('tab.transfer', {
        tabTransferId: newId(),
        tabId: g1,
        toTableId: to.id,
        reason: 'Le groupe passe en terrasse',
      }),
    );
    expect(await tabRow(g1)).toEqual({ holder_member_id: w1.memberId, table_id: to.id });
    expect(await tabRow(g2)).toEqual({ holder_member_id: w2.memberId, table_id: from.id });
    const after = await sql<{ id: string; unit_price_fg: number; qty: number }>(
      admin,
      'SELECT id, unit_price_fg, qty FROM club.order_line WHERE club_id = $1 AND id IN ($2, $3) ORDER BY id',
      [club.id, a.lineId, b.lineId],
    );
    expect(after).toEqual(before);
    // Nouvelle commande du groupe déplacé : tarif de l'espace d'arrivée.
    const c = await order(w1, { tabId: g1, isNew: false }, 1);
    expect(c.unit).toBe(99_000);
    expect(a.unit).not.toBe(99_000);
    // Rien à faire : même table, même titulaire.
    const same = await apply(
      app,
      w1.op('tab.transfer', {
        tabTransferId: newId(),
        tabId: g1,
        toTableId: to.id,
        reason: 'Rien',
      }),
    );
    expect(same.errorCode).toBe('VALIDATION');
  });
});
