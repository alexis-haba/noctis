// Lot 2 · étape 2.0 « Comptoir rapide » : D56 « Accepter et remettre » en une opération atomique.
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
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
let n: Night;

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Comptoir rapide');
});
afterAll(close);

interface LineState {
  status: string;
  reserved_qty: number;
  delivered_qty: number;
  refused_qty: number;
  refuse_reason: string | null;
}
const lineOf = async (lineId: string): Promise<LineState | undefined> =>
  (
    await sql<LineState>(
      admin,
      'SELECT status, reserved_qty, delivered_qty, refused_qty, refuse_reason FROM club.order_line WHERE id = $1',
      [lineId],
    )
  )[0];

/** Ramène le stock libre d'un produit au comptoir à `target` bouteilles (ventes réelles). */
async function leaveStock(counterIndex: number, key: string, target: number): Promise<void> {
  const counter = club.counters[counterIndex]!;
  const free = await balanceOf(admin, club.id, 'stock_free', {
    location_id: counter.shelfId,
    product_id: product(club, key).id,
  });
  if (free === target) return;
  if (free < target) {
    const p = product(club, key);
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: counter.shelfId,
        lines: [{ productId: p.id, qty: target - free, unitCostFg: p.unitCostFg }],
      }),
    );
    return;
  }
  const w = new Device(club.id, club.waiters[0]!);
  const o = await quickOrder(app, n, w, { productKey: key, qty: free - target, counterIndex });
  await acceptAndDeliver(app, n, counter.id, o.lineId, free - target);
}

describe('D56 · accepter et remettre', () => {
  it('un seul geste : décision, réservation et remise physique dans la même opération', async () => {
    const w = new Device(club.id, club.waiters[1]!);
    const o = await quickOrder(app, n, w, { qty: 3 });
    const m = n.managerDevices.get(o.counterId)!;
    const r = await ok(
      app,
      m.op('line.serve', {
        items: [{ lineId: o.lineId, acceptQty: 3, deliverQty: 3, deliveryId: newId() }],
      }),
    );
    expect(r.result['lines']).toEqual([
      expect.objectContaining({ acceptedQty: 3, deliveredQty: 3, refusedQty: 0 }),
    ]);
    expect(await lineOf(o.lineId)).toMatchObject({
      status: 'delivered',
      reserved_qty: 0,
      delivered_qty: 3,
      refused_qty: 0,
    });
    const [tx] = await sql<{ n: number }>(
      admin,
      'SELECT count(DISTINCT ledger_tx_id)::int AS n FROM club.line_delivery WHERE line_id = $1',
      [o.lineId],
    );
    expect(tx?.n).toBe(1);
  });

  it('recette : 12 commandées, 8 disponibles → stock insuffisant annoncé avec la quantité disponible', async () => {
    await leaveStock(1, 'skol', 8);
    const w = new Device(club.id, club.waiters[2]!);
    const o = await quickOrder(app, n, w, { productKey: 'skol', qty: 12, counterIndex: 1 });
    const m = n.managerDevices.get(o.counterId)!;
    const r = await apply(
      app,
      m.op('line.serve', {
        items: [{ lineId: o.lineId, acceptQty: 12, deliverQty: 12, deliveryId: newId() }],
      }),
    );
    expect(r).toMatchObject({ status: 'rejected', errorCode: 'STOCK_INSUFFICIENT' });
    expect(r.result).toMatchObject({ available: 8, requested: 12 });
    // Rien n'a bougé : la ligne reste en attente, aucune réservation partielle.
    expect(await lineOf(o.lineId)).toMatchObject({ status: 'pending', reserved_qty: 0 });

    // Accepter moins sans motif : refusé (le reste doit être traité explicitement).
    const noReason = await apply(
      app,
      m.op('line.serve', {
        items: [{ lineId: o.lineId, acceptQty: 8, deliverQty: 8, deliveryId: newId() }],
      }),
    );
    expect(noReason.errorCode).toBe('VALIDATION');

    // Option « accepter et remettre les 8 » : les 4 autres sont refusées avec un motif, jamais réservées.
    const op = m.op('line.serve', {
      items: [
        {
          lineId: o.lineId,
          acceptQty: 8,
          deliverQty: 8,
          deliveryId: newId(),
          restReason: 'Rupture : 8 disponibles',
        },
      ],
    });
    const [a, b] = await Promise.all([apply(app, op), apply(app, op)]); // double appui
    expect([a.status, b.status]).toEqual(['applied', 'applied']);
    expect([a.replay, b.replay].filter(Boolean)).toHaveLength(1);
    expect(await lineOf(o.lineId)).toEqual({
      status: 'delivered',
      reserved_qty: 0,
      delivered_qty: 8,
      refused_qty: 4,
      refuse_reason: 'Rupture : 8 disponibles',
    });
    const counter = club.counters[1]!;
    const skol = product(club, 'skol');
    for (const kind of ['stock_free', 'stock_reserved'])
      expect(
        await balanceOf(admin, club.id, kind, {
          location_id: counter.shelfId,
          product_id: skol.id,
        }),
      ).toBe(0);
    // La facture ne porte que les 8 servies.
    const [due] = await sql<{ s: number }>(
      admin,
      `SELECT (qty - cancelled_qty - refused_qty) * (unit_price_fg - unit_discount_fg) AS s
         FROM club.order_line WHERE id = $1`,
      [o.lineId],
    );
    expect(Number(due?.s)).toBe((o.amountFg / 12) * 8);
  });

  it('option « accepter et réserver seulement » : remise plus tard, le reste est refusé', async () => {
    await leaveStock(2, 'moet', 3);
    const w = new Device(club.id, club.waiters[3]!);
    const o = await quickOrder(app, n, w, { productKey: 'moet', qty: 5, counterIndex: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    await ok(
      app,
      m.op('line.serve', {
        items: [{ lineId: o.lineId, acceptQty: 3, deliverQty: 0, restReason: 'Rupture de stock' }],
      }),
    );
    expect(await lineOf(o.lineId)).toMatchObject({
      status: 'accepted',
      reserved_qty: 3,
      delivered_qty: 0,
      refused_qty: 2,
    });
    // Remise partielle ensuite (1 puis 2) : la ligne n'est remise qu'une fois les 3 servies.
    await ok(
      app,
      m.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: o.lineId, qty: 1 }] }),
    );
    expect((await lineOf(o.lineId))?.status).toBe('accepted');
    await ok(
      app,
      m.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: o.lineId, qty: 2 }] }),
    );
    expect(await lineOf(o.lineId)).toMatchObject({ status: 'delivered', delivered_qty: 3 });
    // On ne peut pas annuler plus que ce qui reste ouvert (les 2 refusées ne comptent pas).
    const over = await apply(
      app,
      m.op('line.cancel', { cancellationId: newId(), lineId: o.lineId, qty: 4, reason: 'Essai' }),
    );
    expect(over.errorCode).toBe('VALIDATION');
  });

  it('remise supérieure à l’acceptation ou sans identifiant de remise : refusée à la validation', async () => {
    const w = new Device(club.id, club.waiters[4]!);
    const o = await quickOrder(app, n, w, { qty: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    for (const item of [
      { lineId: o.lineId, acceptQty: 1, deliverQty: 2, deliveryId: newId(), restReason: 'Motif' },
      { lineId: o.lineId, acceptQty: 2, deliverQty: 2 },
    ]) {
      const r = await apply(app, m.op('line.serve', { items: [item] }));
      expect(r.errorCode).toBe('VALIDATION');
    }
    expect((await lineOf(o.lineId))?.status).toBe('pending');
  });

  it('droits vérifiés côté serveur : un serveur ne peut ni accepter ni remettre', async () => {
    const w = new Device(club.id, club.waiters[5]!);
    const o = await quickOrder(app, n, w, { qty: 1 });
    const r = await apply(
      app,
      w.op('line.serve', {
        items: [{ lineId: o.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
      }),
    );
    expect(r.errorCode).toBe('RIGHT_DENIED');
    expect((await lineOf(o.lineId))?.status).toBe('pending');
  });

  it('une ligne déjà décidée ne se sert pas une seconde fois (autre appareil)', async () => {
    const w = new Device(club.id, club.waiters[6]!);
    const o = await quickOrder(app, n, w, { qty: 1 });
    const m = n.managerDevices.get(o.counterId)!;
    const phone2 = new Device(club.id, m.memberId);
    const rs = await Promise.all(
      [m, phone2].map((d) =>
        apply(
          app,
          d.op('line.serve', {
            items: [{ lineId: o.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
          }),
        ),
      ),
    );
    expect(rs.filter((r) => r.status === 'applied')).toHaveLength(1);
    expect(rs.filter((r) => r.errorCode === 'LINE_STATE')).toHaveLength(1);
    expect(
      await sql(admin, 'SELECT 1 FROM club.line_delivery WHERE line_id = $1', [o.lineId]),
    ).toHaveLength(1);
  });

  it('hors ligne : le service a eu lieu, le manque est un écart à examiner (jamais de stock négatif)', async () => {
    await leaveStock(0, 'guinness', 1);
    const w = new Device(club.id, club.waiters[7]!);
    const o = await quickOrder(app, n, w, { productKey: 'guinness', qty: 3, counterIndex: 0 });
    const m = n.managerDevices.get(o.counterId)!;
    await ok(
      app,
      m.op(
        'line.serve',
        { items: [{ lineId: o.lineId, acceptQty: 3, deliverQty: 3, deliveryId: newId() }] },
        { offline: true },
      ),
    );
    expect(await lineOf(o.lineId)).toMatchObject({ status: 'delivered', delivered_qty: 3 });
    const [v] = await sql<{ qty: number }>(
      admin,
      "SELECT qty FROM club.stock_variance WHERE source = 'offline_excess' AND source_id = $1",
      [o.lineId],
    );
    expect(v?.qty).toBe(-2);
  });

  it('commande de deux lignes : l’une servie, l’autre refusée, dans la même opération ; tout ou rien', async () => {
    const w = new Device(club.id, club.waiters[9]!);
    const tabId = newId();
    const [l1, l2] = [newId(), newId()];
    const counter = club.counters[0]!;
    await ok(
      app,
      w.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: counter.id,
        tab: { tabId, isNew: true, tableId: club.tables[5]!.id },
        lines: [
          { lineId: l1, saleFormatId: product(club, 'coca').formatId, qty: 2 },
          { lineId: l2, saleFormatId: product(club, 'eau').formatId, qty: 1 },
        ],
      }),
    );
    const m = n.managerDevices.get(counter.id)!;
    // Seconde ligne invalide (remise sans identifiant) : rien n'est appliqué, la première reste en attente.
    const bad = await apply(
      app,
      m.op('line.serve', {
        items: [
          { lineId: l1, acceptQty: 2, deliverQty: 2, deliveryId: newId() },
          { lineId: l2, acceptQty: 1, deliverQty: 1 },
        ],
      }),
    );
    expect(bad.status).toBe('rejected');
    expect((await lineOf(l1))?.status).toBe('pending');
    await ok(
      app,
      m.op('line.serve', {
        items: [
          { lineId: l1, acceptQty: 2, deliverQty: 2, deliveryId: newId() },
          { lineId: l2, acceptQty: 0, deliverQty: 0, restReason: 'Plus d’eau au comptoir' },
        ],
      }),
    );
    expect((await lineOf(l1))?.status).toBe('delivered');
    expect(await lineOf(l2)).toMatchObject({
      status: 'refused',
      refused_qty: 1,
      refuse_reason: 'Plus d’eau au comptoir',
    });
  });

  it('un refus complet porte sa quantité refusée (reste ouvert nul)', async () => {
    const w = new Device(club.id, club.waiters[8]!);
    const o = await quickOrder(app, n, w, { qty: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    await ok(
      app,
      m.op('line.decide', { decisions: [{ lineId: o.lineId, accept: false, reason: 'Rupture' }] }),
    );
    expect(await lineOf(o.lineId)).toMatchObject({ status: 'refused', refused_qty: 2 });
  });
});

describe('D59 · comptoir par défaut d’un espace', () => {
  it('le gérant principal le fixe, le garde si l’opération ne le mentionne pas, le retire avec null', async () => {
    const areaId = newId();
    const read = async () =>
      (
        await sql<{ d: string | null }>(
          admin,
          'SELECT default_counter_id AS d FROM club.area WHERE id = $1',
          [areaId],
        )
      )[0]?.d;
    const base = { areaId, name: 'Terrasse haute', sort: 20, active: true };
    const bar2 = club.counters[1]!.id;
    await ok(app, n.gp.op('area.save', { ...base, defaultCounterId: bar2 }));
    expect(await read()).toBe(bar2);
    await ok(app, n.gp.op('area.save', { ...base, name: 'Terrasse haute bis' }));
    expect(await read()).toBe(bar2);
    await ok(app, n.gp.op('area.save', { ...base, defaultCounterId: null }));
    expect(await read()).toBeNull();
    // Un serveur ne configure pas les espaces (droit vérifié côté serveur).
    const w = new Device(club.id, club.waiters[10]!);
    const r = await apply(app, w.op('area.save', { ...base, defaultCounterId: bar2 }));
    expect(r.errorCode).toBe('RIGHT_DENIED');
    expect(await read()).toBeNull();
  });

  it('le serveur peut commander à un autre comptoir ouvert : ce comptoir répond de ses mouvements', async () => {
    const w = new Device(club.id, club.waiters[11]!);
    const o = await quickOrder(app, n, w, { qty: 1, counterIndex: 2 });
    const m2 = n.managerDevices.get(club.counters[2]!.id)!;
    await ok(
      app,
      m2.op('line.serve', {
        items: [{ lineId: o.lineId, acceptQty: 1, deliverQty: 1, deliveryId: newId() }],
      }),
    );
    const [d] = await sql<{ location_id: string }>(
      admin,
      'SELECT location_id FROM club.line_delivery WHERE line_id = $1',
      [o.lineId],
    );
    expect(d?.location_id).toBe(club.counters[2]!.shelfId);
  });
});

describe('D60 · favoris', () => {
  it('favoris du comptoir versionnés (réordonner = nouvelle version), réservés à qui configure la salle', async () => {
    const counterId = club.counters[0]!.id;
    const [a, b] = [product(club, 'skol').formatId, product(club, 'coca').formatId];
    const w = new Device(club.id, club.waiters[12]!);
    const denied = await apply(
      app,
      w.op('favorite.set', { listId: newId(), scope: 'counter', counterId, formatIds: [a] }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    await ok(
      app,
      n.gp.op('favorite.set', { listId: newId(), scope: 'counter', counterId, formatIds: [a, b] }),
    );
    await ok(
      app,
      n.gp.op('favorite.set', { listId: newId(), scope: 'counter', counterId, formatIds: [b, a] }),
    );
    const rows = await sql<{ format_ids: string[] }>(
      admin,
      `SELECT format_ids FROM club.favorite_list WHERE club_id = $1 AND scope = 'counter' AND counter_id = $2
        ORDER BY set_at DESC, id DESC`,
      [club.id, counterId],
    );
    expect(rows[0]?.format_ids).toEqual([b, a]);
    expect(rows.length).toBeGreaterThanOrEqual(2); // l'historique reste lisible
    // Append-only : une version ne se modifie pas.
    await expect(
      admin.query('UPDATE club.favorite_list SET format_ids = $2 WHERE club_id = $1', [
        club.id,
        [a],
      ]),
    ).rejects.toThrow();
  });

  it('favoris personnels : chaque serveur n’écrit que sa propre liste ; double et format inconnu refusés', async () => {
    const waiterId = club.waiters[12]!;
    const w = new Device(club.id, waiterId);
    const a = product(club, 'guinness').formatId;
    await ok(app, w.op('favorite.set', { listId: newId(), scope: 'member', formatIds: [a] }));
    const [row] = await sql<{ member_id: string }>(
      admin,
      "SELECT member_id FROM club.favorite_list WHERE club_id = $1 AND scope = 'member' AND set_by = $2",
      [club.id, waiterId],
    );
    expect(row?.member_id).toBe(waiterId);
    const dup = await apply(
      app,
      w.op('favorite.set', { listId: newId(), scope: 'member', formatIds: [a, a] }),
    );
    expect(dup.errorCode).toBe('VALIDATION');
    const unknown = await apply(
      app,
      w.op('favorite.set', { listId: newId(), scope: 'member', formatIds: [newId()] }),
    );
    expect(unknown.errorCode).toBe('VALIDATION');
  });
});

describe('Remise progressive ≠ rupture', () => {
  it('12 commandées, 12 disponibles, 6 récupérées : les 6 autres restent réservées, rien n’est refusé', async () => {
    await leaveStock(1, 'guinness', 12);
    const w = new Device(club.id, club.waiters[13]!);
    const o = await quickOrder(app, n, w, { productKey: 'guinness', qty: 12, counterIndex: 1 });
    const m = n.managerDevices.get(o.counterId)!;
    await ok(
      app,
      m.op('line.serve', {
        items: [{ lineId: o.lineId, acceptQty: 12, deliverQty: 6, deliveryId: newId() }],
      }),
    );
    expect(await lineOf(o.lineId)).toMatchObject({
      status: 'accepted',
      reserved_qty: 6,
      delivered_qty: 6,
      refused_qty: 0,
      refuse_reason: null,
    });
  });

  it('le gérant qui tient un comptoir personnalise ses favoris, pas ceux d’un autre comptoir', async () => {
    const [c1, c2] = [club.counters[1]!, club.counters[2]!];
    const holder = n.managerDevices.get(c1.id)!;
    if (holder.memberId === club.headManager) return; // le gérant principal administre tous les comptoirs
    const f = product(club, 'skol').formatId;
    await ok(
      app,
      holder.op('favorite.set', {
        listId: newId(),
        scope: 'counter',
        counterId: c1.id,
        formatIds: [f],
      }),
    );
    const other = await apply(
      app,
      holder.op('favorite.set', {
        listId: newId(),
        scope: 'counter',
        counterId: c2.id,
        formatIds: [f],
      }),
    );
    expect(other.errorCode).toBe('RIGHT_DENIED');
  });
});

describe('D58 · annulation après remise', () => {
  const shelfOf = (counterId: string): string =>
    club.counters.find((c) => c.id === counterId)!.shelfId;
  const cancellationOf = async (id: string) =>
    (
      await sql<{ outcome: string | null; refund_fg: number; after_delivery: boolean }>(
        admin,
        'SELECT outcome, refund_fg::int AS refund_fg, after_delivery FROM club.line_cancellation WHERE id = $1',
        [id],
      )
    )[0];

  it('devenir obligatoire dès qu’une unité remise est annulée ; inutile avant la remise', async () => {
    const w = new Device(club.id, club.waiters[0]!);
    const o = await quickOrder(app, n, w, { qty: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 2);
    const base = { lineId: o.lineId, qty: 1, reason: 'Client mécontent' };
    const missing = await apply(app, m.op('line.cancel', { cancellationId: newId(), ...base }));
    expect(missing.errorCode).toBe('VALIDATION');
    const before = await quickOrder(app, n, w, { qty: 1 });
    const useless = await apply(
      app,
      w.op('line.cancel', {
        cancellationId: newId(),
        lineId: before.lineId,
        qty: 1,
        reason: 'Erreur',
        outcome: 'broken',
      }),
    );
    expect(useless.errorCode).toBe('VALIDATION');
  });

  it('article intact récupéré : retour au stock libre par le gérant qui a accepté la ligne', async () => {
    const w = new Device(club.id, club.waiters[1]!);
    // Comptoir tenu par un autre que le gérant principal.
    const counterIndex = club.counters.findIndex(
      (c) => n.managerDevices.get(c.id)?.memberId !== n.gp.memberId,
    );
    await leaveStock(counterIndex, 'skol', 4);
    const o = await quickOrder(app, n, w, { qty: 2, counterIndex });
    const m = n.managerDevices.get(o.counterId)!;
    expect(m.memberId).not.toBe(n.gp.memberId);
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 2);
    const where = { location_id: shelfOf(o.counterId), product_id: product(club, 'skol').id };
    const free = await balanceOf(admin, club.id, 'stock_free', where);
    const id = newId();
    await ok(
      app,
      m.op('line.cancel', {
        cancellationId: id,
        lineId: o.lineId,
        qty: 1,
        reason: 'Bouteille fermée rendue',
        outcome: 'returned',
      }),
    );
    expect(await balanceOf(admin, club.id, 'stock_free', where)).toBe(free + 1);
    expect(await cancellationOf(id)).toMatchObject({ outcome: 'returned', after_delivery: true });
    // Le gérant principal n’a pas accepté la ligne : il ne peut pas déclarer un retour au stock.
    const byOwner = await apply(
      app,
      n.gp.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 1,
        reason: 'Retour',
        outcome: 'returned',
      }),
    );
    expect(byOwner.errorCode).toBe('RIGHT_DENIED');
  });

  it('casse : perte ; non récupéré : écart de stock à examiner, imputé à personne', async () => {
    const w = new Device(club.id, club.waiters[0]!);
    const o = await quickOrder(app, n, w, { qty: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 2);
    const p = product(club, 'skol');
    const loss = await balanceOf(admin, club.id, 'stock_loss', {
      night_id: n.nightId,
      product_id: p.id,
    });
    await ok(
      app,
      m.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 1,
        reason: 'Verre renversé',
        outcome: 'broken',
      }),
    );
    expect(
      await balanceOf(admin, club.id, 'stock_loss', { night_id: n.nightId, product_id: p.id }),
    ).toBe(loss + 1);
    const lostId = newId();
    await ok(
      app,
      m.op('line.cancel', {
        cancellationId: lostId,
        lineId: o.lineId,
        qty: 1,
        reason: 'Client parti avec la bouteille',
        outcome: 'not_recovered',
      }),
    );
    const v = await sql<{ qty: number; status: string; source: string }>(
      admin,
      'SELECT qty, status, source FROM club.stock_variance WHERE source_id = $1',
      [lostId],
    );
    expect(v).toEqual([{ qty: -1, status: 'to_review', source: 'cancel_outcome' }]);
    expect((await lineOf(o.lineId))?.status).toBe('cancelled');
  });

  it('ligne payée : remboursement confirmé, sortie de la caisse du gérant, payé net recalculé', async () => {
    const w = new Device(club.id, club.waiters[1]!);
    const o = await quickOrder(app, n, w, { qty: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 2);
    await ok(
      app,
      m.op('payment.record', {
        paymentId: newId(),
        tabId: o.tabId,
        method: 'cash',
        amountFg: o.amountFg,
        allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
      }),
    );
    const shift = n.shifts.get(o.counterId)!;
    const drawer = await balanceOf(admin, club.id, 'drawer', { shift_id: shift });
    const unit = o.amountFg / 2;
    const base = {
      lineId: o.lineId,
      qty: 1,
      reason: 'Produit défectueux',
      outcome: 'opened' as const,
    };
    const unconfirmed = await apply(app, m.op('line.cancel', { cancellationId: newId(), ...base }));
    expect(unconfirmed.errorCode).toBe('VALIDATION');
    const id = newId();
    const r = await ok(app, m.op('line.cancel', { cancellationId: id, ...base, refund: true }));
    expect(r.result['refundFg']).toBe(unit);
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: shift })).toBe(drawer - unit);
    expect(await cancellationOf(id)).toMatchObject({ outcome: 'opened', refund_fg: unit });
    const [l] = await sql<{ paid_fg: number; refunded_fg: number }>(
      admin,
      'SELECT paid_fg::int AS paid_fg, refunded_fg::int AS refunded_fg FROM club.order_line WHERE id = $1',
      [o.lineId],
    );
    expect(l).toEqual({ paid_fg: o.amountFg, refunded_fg: unit });
    // Un remboursé ne recule jamais (registre append-only).
    await expect(
      sql(admin, 'UPDATE club.order_line SET refunded_fg = 0 WHERE id = $1', [o.lineId]),
    ).rejects.toThrow();
  });

  it('consommation offerte : soumise à l’autorisation S22 (gérant sans accord du patron refusé)', async () => {
    const w = new Device(club.id, club.waiters[0]!);
    const o = await quickOrder(app, n, w, { qty: 1 });
    const m = n.managerDevices.get(o.counterId)!;
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 1);
    const r = await apply(
      app,
      m.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 1,
        reason: 'Geste commercial',
        outcome: 'offered',
      }),
    );
    expect(r.errorCode).toBe('RIGHT_DENIED');
  });
});
