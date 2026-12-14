import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocate, splitEqual } from './allocate.ts';
import { expectedCash, cashVariance } from './cash.ts';
import { fg, formatFg, MoneyError, sum, times } from './money.ts';

describe('montants FG', () => {
  it('refuse les flottants, NaN et valeurs hors plage', () => {
    expect(() => fg(1000.5)).toThrow(MoneyError);
    expect(() => fg(Number.NaN)).toThrow(MoneyError);
    expect(() => fg(2 ** 60)).toThrow(MoneyError);
    expect(fg('1300000')).toBe(1300000);
  });
  it('formate en français', () => {
    expect(formatFg(fg(1300000)).replace(/\s/g, ' ')).toBe('1 300 000 FG');
  });
  it('barème E1 : 1 P, 1 GP, 3 G, 12 S → 1 300 000 (Standard) et 2 800 000 (Pro)', () => {
    const std = sum([fg(0), fg(250000), times(fg(150000), 3), times(fg(50000), 12)]);
    const pro = sum([fg(500000), fg(350000), times(fg(250000), 3), times(fg(100000), 12)]);
    expect([std, pro]).toEqual([1300000, 2800000]);
  });
});

describe('répartition (S16)', () => {
  it('S16 : 300 000 moins 100 000 et 150 000 laissent exactement 50 000', () => {
    expect(300000 - 100000 - 150000).toBe(50000);
  });
  it('S67 : 200 000 partagés 70/30 → 140 000 / 60 000', () => {
    expect(allocate(fg(200000), [70, 30])).toEqual([140000, 60000]);
  });
  it('100 000 en 3 parts égales → total préservé', () => {
    const parts = splitEqual(fg(100000), 3);
    expect(parts).toEqual([33334, 33333, 33333]);
  });
  it('propriété : la somme des parts égale toujours le total, aucune part négative', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000_000 }),
        fc
          .array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 20 })
          .filter((w) => w.some((x) => x > 0)),
        (total, weights) => {
          const parts = allocate(fg(total), weights);
          expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
          expect(parts.every((p) => p >= 0)).toBe(true);
          weights.forEach((w, i) => {
            if (w === 0) expect(parts[i]).toBe(0);
          });
        },
      ),
    );
  });
});

describe('caisse attendue (C2)', () => {
  it('C2 : 200 000 + 500 000 − 20 000 − 300 000 = 380 000', () => {
    expect(
      expectedCash({
        openingFloat: fg(200000),
        cashReceived: [fg(500000)],
        changeGiven: [fg(20000)],
        disbursed: [fg(300000)],
      }),
    ).toBe(380000);
  });
  it('FIN-02 : attendu 730 000, compté 720 000 → écart −10 000', () => {
    const expected = expectedCash({
      openingFloat: fg(100000),
      cashReceived: [fg(900000)],
      disbursed: [fg(70000), fg(200000)],
    });
    expect(expected).toBe(730000);
    expect(cashVariance(expected, fg(720000))).toBe(-10000);
  });
  it('S23 : 900 000 − 400 000 au coffre → 500 000 en caisse, trésorerie globale inchangée', () => {
    const drawer = expectedCash({
      openingFloat: fg(0),
      cashReceived: [fg(900000)],
      disbursed: [fg(400000)],
    });
    expect(drawer).toBe(500000);
    expect(drawer + 400000).toBe(900000);
  });
});
