import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as cost from './cost.ts';
import { fg } from './money.ts';
import { expectedStock, stockVariance } from './stock.ts';
import { measureVariance, theoreticalRemainder } from './volume.ts';

describe('stock attendu (C1)', () => {
  it('C1 : 18 + 24 − 12 − 1 = 29 physiques ; 6 réservées → 23 libres', () => {
    expect(
      expectedStock({
        verifiedOpening: 18,
        transfersIn: 24,
        physicalExits: 12,
        physicalLosses: 1,
        reserved: 6,
      }),
    ).toEqual({ physical: 29, free: 23 });
  });
  it('S65 : 100, 24 réservées, 12 remises → 88 physiques, 12 réservées, 76 libres', () => {
    expect(expectedStock({ verifiedOpening: 100, physicalExits: 12, reserved: 12 })).toEqual({
      physical: 88,
      free: 76,
    });
  });
  it('S31 / S33 : 35 à la clôture, 33 à la reprise → écart −2 ; + 24 → 57', () => {
    expect(stockVariance(35, 33)).toBe(-2);
    expect(expectedStock({ verifiedOpening: 33, transfersIn: 24 }).physical).toBe(57);
  });
  it('S30 : 100 livrées dont 4 cassées → 96 vendables', () => {
    expect(expectedStock({ verifiedOpening: 0, receptionsAccepted: 96 }).physical).toBe(96);
  });
});

describe('volumes (S21)', () => {
  it('750 ml − 5 × 30 ml = 600 ml', () => {
    expect(theoreticalRemainder(750, [{ doseMl: 30, count: 5 }])).toBe(600);
  });
  it('doc 03 : 6 × 50 + 4 × 25 sur 750 → 350 ; mesuré 320 → −30 ml', () => {
    const t = theoreticalRemainder(750, [
      { doseMl: 50, count: 6 },
      { doseMl: 25, count: 4 },
    ]);
    expect(t).toBe(350);
    expect(measureVariance(t, 320).diffMl).toBe(-30);
  });
});

describe('coût moyen pondéré (S56, D17)', () => {
  it('100 à 10 000 puis 100 à 12 000 → coût moyen 11 000', () => {
    const s = cost.receive(cost.receive(cost.EMPTY_COST, 100, fg(1_000_000)), 100, fg(1_200_000));
    expect(cost.unitCost(s)).toBe(11000);
  });
  it('S55 : 100 achetées, 40 vendues → seul le coût des 40 entre dans la marge', () => {
    const s = cost.receive(cost.EMPTY_COST, 100, fg(1_000_000));
    const { costFg, state } = cost.exit(s, 40);
    expect(costFg).toBe(400000);
    expect(state).toEqual({ qty: 60, valueFg: 600000 });
  });
  it('propriété : la somme des coûts sortis égale la valeur entrée quand le stock est épuisé', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            q: fc.integer({ min: 1, max: 50 }),
            v: fc.integer({ min: 0, max: 5_000_000 }),
          }),
          { minLength: 1, maxLength: 10 },
        ),
        fc.array(fc.integer({ min: 1, max: 30 }), { maxLength: 40 }),
        (receptions, exits) => {
          let s = cost.EMPTY_COST;
          let inValue = 0;
          for (const r of receptions) {
            s = cost.receive(s, r.q, fg(r.v));
            inValue += r.v;
          }
          let out = 0;
          for (const q of exits) {
            if (q > s.qty) continue;
            const e = cost.exit(s, q);
            out += e.costFg;
            s = e.state;
            expect(e.costFg).toBeGreaterThanOrEqual(0);
          }
          if (s.qty > 0) {
            const e = cost.exit(s, s.qty);
            out += e.costFg;
            s = e.state;
          }
          expect(out).toBe(inValue);
          expect(s).toEqual({ qty: 0, valueFg: 0 });
        },
      ),
    );
  });
});
