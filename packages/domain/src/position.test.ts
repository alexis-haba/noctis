import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { moneyPosition, tabTotals, type ServedLine } from './tab.ts';

const l = (o: Partial<ServedLine> & { lineId: string }): ServedLine => ({
  status: 'delivered',
  qty: 1,
  cancelledQty: 0,
  unitPriceFg: 10_000,
  unitDiscountFg: 0,
  paidFg: 0,
  creditedFg: 0,
  deliveredQty: o.status === 'delivered' || o.status === undefined ? (o.qty ?? 1) : 0,
  ...o,
});

describe('moneyPosition : servi, réservé, en attente, jamais mélangés', () => {
  it('cas de la vitrine : 40 Moët acceptés non remis ne sont ni des ventes ni un reste à encaisser servi', () => {
    const p = moneyPosition([
      l({ lineId: 'a', qty: 3, unitPriceFg: 30_000, paidFg: 25_000 }), // 90 000 servis, 25 000 réglés
      l({ lineId: 'b', status: 'accepted', qty: 40, unitPriceFg: 1_800_000 }), // réservé
      l({ lineId: 'c', status: 'pending', qty: 2, unitPriceFg: 30_000 }),
    ]);
    expect(p).toEqual({
      servedFg: 90_000,
      servedDueFg: 65_000,
      reservedFg: 72_000_000,
      reservedDueFg: 72_000_000,
      pendingFg: 60_000,
      paidFg: 25_000,
      creditedFg: 0,
    });
  });

  it('remise progressive : seule la partie remise est servie ; le règlement s’impute d’abord sur le servi', () => {
    const p = moneyPosition([
      l({
        lineId: 'a',
        status: 'accepted',
        qty: 12,
        deliveredQty: 6,
        unitPriceFg: 20_000,
        paidFg: 150_000,
      }),
    ]);
    expect(p.servedFg).toBe(120_000);
    expect(p.servedDueFg).toBe(0);
    expect(p.reservedFg).toBe(120_000);
    expect(p.reservedDueFg).toBe(90_000);
  });

  it('propriété : servi + réservé = facturé ; reste servi + reste réservé = reste dû ; tout est entier et positif', () => {
    const arb = fc.record({
      status: fc.constantFrom('pending', 'accepted', 'delivered', 'refused', 'cancelled' as const),
      qty: fc.integer({ min: 1, max: 60 }),
      cancel: fc.integer({ min: 0, max: 60 }),
      delivered: fc.integer({ min: 0, max: 60 }),
      price: fc.integer({ min: 0, max: 5_000_000 }),
      paidShare: fc.double({ min: 0, max: 1, noNaN: true }),
    });
    fc.assert(
      fc.property(fc.array(arb, { maxLength: 20 }), (rows) => {
        const lines = rows.map((r, i): ServedLine => {
          const cancelledQty = Math.min(r.cancel, r.qty);
          const left = r.qty - cancelledQty;
          const deliveredQty =
            r.status === 'delivered'
              ? left
              : r.status === 'accepted'
                ? Math.min(r.delivered, left)
                : 0;
          return l({
            lineId: String(i),
            status: r.status,
            qty: r.qty,
            cancelledQty,
            deliveredQty,
            unitPriceFg: r.price,
            paidFg: Math.floor(left * r.price * r.paidShare),
          });
        });
        const p = moneyPosition(lines);
        const t = tabTotals(lines);
        expect(p.servedFg + p.reservedFg).toBe(t.billedFg);
        expect(p.servedDueFg + p.reservedDueFg).toBe(t.dueFg);
        expect(p.pendingFg).toBe(t.pendingFg);
        for (const v of Object.values(p)) expect(Number.isSafeInteger(v) && v >= 0).toBe(true);
      }),
    );
  });
});
