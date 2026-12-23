// Recette T02 (feuille de route, Lot 2) enchaînée de bout en bout au Prestige : deux clients sur une table VIP et
// deux comptoirs ; ajout refusé par le premier serveur → facture séparée ; soldes distincts ; annulation tentée par
// le mauvais gérant refusée, puis acceptée par le gérant d'origine.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  acceptAndDeliver,
  apply,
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
const club = fx.clubs.prestige;
const skol = product(club, 'skol');
const [bar1, bar2] = [club.counters[0]!, club.counters[1]!];
const vip =
  club.tables.find((t) => t.vip && t.label.includes('03')) ?? club.tables.find((t) => t.vip)!;
const mamadou = new Device(club.id, club.waiters[3]!);
const fatoumata = new Device(club.id, club.waiters[4]!);
let n: Night;

const order = (
  d: Device,
  tab: { tabId: string; isNew: boolean; tableId?: string },
  counterId: string,
  qty: number,
) => {
  const lineId = newId();
  return {
    lineId,
    env: d.op('order.create', {
      orderId: newId(),
      nightId: n.nightId,
      counterId,
      tab: tab.isNew
        ? { tabId: tab.tabId, isNew: true, tableId: tab.tableId! }
        : { tabId: tab.tabId, isNew: false },
      lines: [{ lineId, saleFormatId: skol.formatId, qty }],
    }),
  };
};
const due = async (tabId: string) =>
  (
    await sql<{ s: number }>(
      admin,
      `SELECT coalesce(sum((qty - cancelled_qty - refused_qty) * (unit_price_fg - unit_discount_fg) - paid_fg - credited_fg), 0)::bigint AS s
           FROM club.order_line WHERE club_id = $1 AND tab_id = $2 AND status IN ('accepted', 'delivered')`,
      [club.id, tabId],
    )
  )[0]?.s ?? 0;

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Recette T02');
  for (const c of [bar1, bar2])
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: c.shelfId,
        lines: [{ productId: skol.id, qty: 20, unitCostFg: skol.unitCostFg }],
      }),
    );
});
afterAll(close);

describe('T02 · VIP, deux comptoirs, ajout refusé, annulation par le gérant d’origine', () => {
  it('enchaîne toute la recette', async () => {
    // 1. Premier client : Mamadou ouvre sa facture sur la table VIP, servie par le Bar 1.
    const t1 = newId();
    const a = order(mamadou, { tabId: t1, isNew: true, tableId: vip.id }, bar1.id, 2);
    await ok(app, a.env);
    await acceptAndDeliver(app, n, bar1.id, a.lineId, 2);
    // 2. Fatoumata demande à ajouter sur la facture de Mamadou : refus motivé, rien n'est ajouté.
    const shareId = newId();
    await ok(app, fatoumata.op('tab.share_request', { shareId, tabId: t1, note: 'Même table' }));
    await ok(
      app,
      mamadou.op('tab.share_decide', { shareId, accept: false, reason: 'Autre groupe' }),
    );
    const denied = await apply(app, order(fatoumata, { tabId: t1, isNew: false }, bar2.id, 1).env);
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    // 3. Facture séparée sur la même table, servie par le Bar 2.
    const t2 = newId();
    const b = order(fatoumata, { tabId: t2, isNew: true, tableId: vip.id }, bar2.id, 1);
    await ok(app, b.env);
    await acceptAndDeliver(app, n, bar2.id, b.lineId, 1);
    const tabs = await sql<{ id: string; holder: string; table_id: string }>(
      admin,
      'SELECT id, holder_member_id AS holder, table_id FROM club.tab WHERE club_id = $1 AND id = ANY($2::uuid[]) ORDER BY number',
      [club.id, [t1, t2]],
    );
    expect(tabs.map((t) => [t.holder, t.table_id])).toEqual([
      [club.waiters[3]!, vip.id],
      [club.waiters[4]!, vip.id],
    ]);
    // 4. Soldes distincts, au prix VIP figé.
    const [price] = await sql<{ p: number }>(
      admin,
      'SELECT unit_price_fg - unit_discount_fg AS p FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, a.lineId],
    );
    const unit = price!.p;
    expect(unit).toBe(skol.vipPriceFg);
    expect([await due(t1), await due(t2)]).toEqual([2 * unit, unit]);
    // 5. Annulation d'une bouteille de Mamadou : le gérant du Bar 2 n'est pas le gérant d'origine.
    const cancel = (d: Device) =>
      d.op('line.cancel', {
        cancellationId: newId(),
        lineId: a.lineId,
        qty: 1,
        reason: 'Client mécontent',
        outcome: 'returned',
      });
    const wrong = await apply(app, cancel(n.managerDevices.get(bar2.id)!));
    expect(wrong.errorCode).toBe('RIGHT_DENIED');
    await ok(app, cancel(n.managerDevices.get(bar1.id)!));
    expect([await due(t1), await due(t2)]).toEqual([unit, unit]);
  });
});
