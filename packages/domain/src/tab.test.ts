import { describe, expect, it } from 'vitest';
import { fg } from './money.ts';
import { allocatePayment, changeDue, lineDue, tabTotals, type BillLine } from './tab.ts';

const line = (over: Partial<BillLine> & { lineId: string }): BillLine => ({
  status: 'delivered',
  qty: 2,
  cancelledQty: 0,
  unitPriceFg: 20_000,
  unitDiscountFg: 0,
  paidFg: 0,
  creditedFg: 0,
  ...over,
});

describe('facture', () => {
  it('une ligne en attente ou refusée ne doit rien ; une annulation réduit le dû', () => {
    expect(lineDue(line({ lineId: 'a', status: 'pending' }))).toBe(0);
    expect(lineDue(line({ lineId: 'a', status: 'refused' }))).toBe(0);
    expect(lineDue(line({ lineId: 'a', cancelledQty: 1 }))).toBe(20_000);
    expect(lineDue(line({ lineId: 'a', unitDiscountFg: 5_000, paidFg: 10_000 }))).toBe(20_000);
  });

  it('totaux : commandé en attente, facturé, payé, dû', () => {
    const t = tabTotals([
      line({ lineId: 'a' }),
      line({ lineId: 'b', status: 'pending', qty: 1, unitPriceFg: 25_000 }),
      line({ lineId: 'c', status: 'accepted', paidFg: 40_000 }),
    ]);
    expect(t).toEqual({
      billedFg: 80_000,
      pendingFg: 25_000,
      paidFg: 40_000,
      creditedFg: 0,
      dueFg: 40_000,
    });
  });

  it('imputation dans l’ordre, sans dépasser le dû de chaque ligne ; le total est préservé', () => {
    const lines = [
      line({ lineId: 'a', paidFg: 30_000 }),
      line({ lineId: 'b' }),
      line({ lineId: 'c', status: 'pending' }),
    ];
    const a = allocatePayment(fg(30_000), lines);
    expect(a).toEqual([
      { lineId: 'a', amountFg: 10_000 },
      { lineId: 'b', amountFg: 20_000 },
    ]);
    expect(a.reduce((s, x) => s + x.amountFg, 0)).toBe(30_000);
    expect(() => allocatePayment(fg(60_000), lines)).toThrow('reste dû');
  });

  it('monnaie à rendre', () => {
    expect(changeDue(fg(85_000), fg(100_000))).toBe(15_000);
    expect(() => changeDue(fg(85_000), fg(80_000))).toThrow('insuffisant');
  });
});
