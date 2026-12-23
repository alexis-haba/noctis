// Lot 3 · 3.4 (S21, D88) : volumes en ml entiers, restes avant nouvelles bouteilles.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocateFifo, bottlesToOpen, measureVariance, theoreticalRemainder } from './volume.ts';

describe('3.4 · bouteilles entamées (S21, D88)', () => {
  it('S21 : 750 ml après cinq doses de 30 ml → 600 ml théoriques', () => {
    expect(theoreticalRemainder(750, [{ doseMl: 30, count: 5 }])).toBe(600);
  });

  it('mesure : théorique 350, mesuré 320 → −30 ; tolérance 0 par défaut', () => {
    expect(measureVariance(350, 320)).toEqual({ diffMl: -30, withinTolerance: false });
    expect(measureVariance(350, 340, 10)).toEqual({ diffMl: -10, withinTolerance: true });
  });

  it('les restes les plus anciens d’abord, puis le manque', () => {
    expect(
      allocateFifo(
        [
          { id: 'a', ml: 40 },
          { id: 'b', ml: 700 },
        ],
        90,
      ),
    ).toEqual({
      allocations: [
        { id: 'a', ml: 40 },
        { id: 'b', ml: 50 },
      ],
      shortMl: 0,
    });
    expect(allocateFifo([{ id: 'a', ml: 20 }], 60)).toEqual({
      allocations: [{ id: 'a', ml: 20 }],
      shortMl: 40,
    });
    expect(bottlesToOpen(40, 700)).toBe(1);
    expect(bottlesToOpen(1401, 700)).toBe(3);
  });

  it('propriété : le prélèvement préserve le total et ne rend jamais une bouteille négative', () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat({ max: 1000 }), { maxLength: 8 }),
        fc.nat({ max: 5000 }),
        (vols, need) => {
          const bottles = vols.map((v, i) => ({ id: String(i), ml: v }));
          const r = allocateFifo(bottles, need);
          const taken = r.allocations.reduce((a, x) => a + x.ml, 0);
          expect(taken + r.shortMl).toBe(need);
          for (const x of r.allocations)
            expect(x.ml).toBeLessThanOrEqual(bottles.find((b) => b.id === x.id)?.ml ?? 0);
          expect(r.shortMl === 0 || taken === vols.reduce((a, v) => a + v, 0)).toBe(true);
        },
      ),
    );
  });
});
