// Lot 3 · 3.2 (S30, D17) : réception complète, registre des dommages et décisions nommées.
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
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const skol = product(club, 'skol');
const bar1 = club.counters[0]!;
const waiter = new Device(club.id, club.waiters[0]!);
let n: Night;
let receiptOp: ReturnType<Device['op']>;

const at = (kind: string, productId = skol.id) =>
  balanceOf(admin, club.id, kind, { location_id: bar1.shelfId, product_id: productId });

beforeAll(async () => {
  n = await openNight(app, admin, club, '3.2 réception');
});
afterAll(close);

describe('3.2 · réception complète (S30)', () => {
  it('100 livrées dont 4 cassées et 6 à retourner, 120 attendues : 90 vendables, 10 au registre, 20 manquantes', async () => {
    const before = await at('stock_free');
    receiptOp = n.managerDevices.get(bar1.id)!.op('stock.receive', {
      receiptId: newId(),
      locationId: bar1.shelfId,
      supplierName: 'Brasserie de démonstration',
      reference: 'BL-0451',
      lines: [
        {
          productId: skol.id,
          qty: 90,
          damagedQty: 4,
          toReturnQty: 6,
          expectedQty: 120,
          unitCostFg: skol.unitCostFg,
        },
      ],
    });
    const r = await ok(app, receiptOp);
    expect(r.result).toMatchObject({ accepted: 90, damaged: 10, missing: 20 });
    expect(await at('stock_free')).toBe(before + 90);
    expect(await at('stock_quarantine')).toBe(10);
    const [line] = await sql<{ qty_delivered: number; qty_accepted: number; unit_cost_fg: number }>(
      admin,
      'SELECT qty_delivered, qty_accepted, unit_cost_fg FROM club.stock_receipt_line WHERE club_id = $1 AND receipt_id = $2',
      [club.id, (receiptOp.payload as { receiptId: string }).receiptId],
    );
    expect(line).toEqual({ qty_delivered: 100, qty_accepted: 90, unit_cost_fg: skol.unitCostFg });
    const dmg = await sql<{ cause: string; qty: number; value_fg: number }>(
      admin,
      `SELECT cause, qty, value_fg FROM club.damage_record WHERE club_id = $1 AND source_id = $2 ORDER BY cause`,
      [club.id, (receiptOp.payload as { receiptId: string }).receiptId],
    );
    // Coût figé (D17) : chaque unité abîmée garde le coût du bon.
    expect(dmg).toEqual([
      { cause: 'damaged', qty: 4, value_fg: 4 * skol.unitCostFg },
      { cause: 'to_return', qty: 6, value_fg: 6 * skol.unitCostFg },
    ]);
  });

  it('renvoi identique : même résultat, aucun doublon (idempotence)', async () => {
    const again = await apply(app, receiptOp);
    expect(again.replay).toBe(true);
    expect(await at('stock_quarantine')).toBe(10);
  });

  it('un serveur ne réceptionne pas ; une ligne vide est refusée', async () => {
    const denied = await apply(
      app,
      waiter.op('stock.receive', {
        receiptId: newId(),
        locationId: bar1.shelfId,
        lines: [{ productId: skol.id, qty: 1, unitCostFg: skol.unitCostFg }],
      }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    const empty = await apply(
      app,
      n.managerDevices.get(bar1.id)!.op('stock.receive', {
        receiptId: newId(),
        locationId: bar1.shelfId,
        lines: [{ productId: skol.id, qty: 0, unitCostFg: skol.unitCostFg }],
      }),
    );
    expect(empty.errorCode).toBe('VALIDATION');
  });

  it('retour au fournisseur et perte définitive : distincts, nommés, jamais au-delà du constat', async () => {
    const rows = await sql<{ id: string; cause: string }>(
      admin,
      'SELECT id, cause FROM club.damage_record WHERE club_id = $1 AND source_id = $2',
      [club.id, (receiptOp.payload as { receiptId: string }).receiptId],
    );
    const toReturn = rows.find((x) => x.cause === 'to_return')!.id;
    const broken = rows.find((x) => x.cause === 'damaged')!.id;
    const deniedWaiter = await apply(
      app,
      waiter.op('damage.decide', {
        decisionId: newId(),
        damageId: broken,
        decision: 'written_off',
        qty: 4,
        reason: 'Casse',
      }),
    );
    expect(deniedWaiter.status).not.toBe('applied');
    const ext = await balanceOf(admin, club.id, 'stock_external', { product_id: skol.id });
    await ok(
      app,
      n.gp.op('damage.decide', {
        decisionId: newId(),
        damageId: toReturn,
        decision: 'returned',
        qty: 6,
        reason: 'Mauvais conditionnement, repris par le livreur',
        reference: 'AV-12',
      }),
    );
    expect(await balanceOf(admin, club.id, 'stock_external', { product_id: skol.id })).toBe(
      ext + 6,
    );
    await ok(
      app,
      n.gp.op('damage.decide', {
        decisionId: newId(),
        damageId: broken,
        decision: 'written_off',
        qty: 3,
        reason: 'Bouteilles cassées à la livraison',
      }),
    );
    const over = await apply(
      app,
      n.gp.op('damage.decide', {
        decisionId: newId(),
        damageId: broken,
        decision: 'written_off',
        qty: 2,
        reason: 'Encore',
      }),
    );
    expect(over.errorCode).toBe('VALIDATION');
    await ok(
      app,
      n.gp.op('damage.decide', {
        decisionId: newId(),
        damageId: broken,
        decision: 'written_off',
        qty: 1,
        reason: 'Dernière bouteille cassée',
      }),
    );
    expect(await at('stock_quarantine')).toBe(0);
    // La perte garde exactement le coût figé du constat (répartition entière, total préservé).
    const [loss] = await sql<{ v: number }>(
      admin,
      `SELECT coalesce(sum(value_fg), 0)::bigint AS v FROM club.damage_decision WHERE club_id = $1 AND damage_id = $2`,
      [club.id, broken],
    );
    expect(loss!.v).toBe(4 * skol.unitCostFg);
    const done = await apply(
      app,
      n.gp.op('damage.decide', {
        decisionId: newId(),
        damageId: broken,
        decision: 'written_off',
        qty: 1,
        reason: 'Encore',
      }),
    );
    expect(done.errorCode).toBe('ALREADY_DONE');
  });

  it('accès croisé : un autre établissement ne voit ni ne décide les dommages du Prestige', async () => {
    const other = fx.clubs.baobab;
    const [d] = await sql<{ id: string }>(
      admin,
      'SELECT id FROM club.damage_record WHERE club_id = $1 LIMIT 1',
      [club.id],
    );
    const r = await apply(
      app,
      new Device(other.id, other.headManager).op('damage.decide', {
        decisionId: newId(),
        damageId: d!.id,
        decision: 'written_off',
        qty: 1,
        reason: 'Tentative croisée',
      }),
    );
    expect(r.status).not.toBe('applied');
    expect(r.errorCode).toBe('NOT_FOUND');
  });
});
