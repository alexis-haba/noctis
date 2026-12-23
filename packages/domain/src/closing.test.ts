// Lot 3 · 3.1 : recettes du cahier (C1, C2, FIN-01 à FIN-03, S23, S33, S43, S70, doc 03) et propriétés.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CHANNELS,
  DRAWER_IN,
  DRAWER_OUT,
  canDisburse,
  carryOver,
  consolidate,
  drawerReport,
  missingTrace,
  stockReport,
  type DrawerFlow,
} from './closing.ts';
import { fg } from './money.ts';

const f = (kind: DrawerFlow['kind'], amount: number): DrawerFlow => ({
  kind,
  amountFg: fg(amount),
});

describe('C2 · caisse physique', () => {
  it('fonds 200 000 + remise 500 000 − monnaie 20 000 − coffre 300 000 → 380 000 attendus', () => {
    const r = drawerReport([
      f('float', 200_000),
      f('handover_in', 500_000),
      f('change', 20_000),
      f('safe_deposit', 300_000),
    ]);
    expect(r.expectedFg).toBe(380_000);
  });

  it('FIN-02 : attendu 730 000, compté 720 000 → écart −10 000, sans imputation', () => {
    const r = drawerReport(
      [
        f('float', 100_000),
        f('cash_sale', 900_000),
        f('expense', 70_000),
        f('withdrawal', 200_000),
      ],
      fg(720_000),
    );
    expect(r.expectedFg).toBe(730_000);
    expect(r.varianceFg).toBe(-10_000);
    expect(Object.keys(r)).not.toContain('responsible');
  });

  it('FIN-02 : recouvrement de créance compté en espèces reçues ; pourboires isolés', () => {
    const r = drawerReport([
      f('float', 100_000),
      f('cash_sale', 300_000),
      f('credit_recovery', 60_000),
      f('tip', 20_000),
      f('tip_paid', 5_000),
      f('refund', 10_000),
    ]);
    expect(r.expectedFg).toBe(465_000);
    expect(r.tipsHeldFg).toBe(15_000);
    expect(r.byKind.credit_recovery).toBe(60_000);
  });

  it('S23 : 900 000 en caisse − 400 000 au coffre → 500 000 en caisse ; trésorerie identique', () => {
    const before = drawerReport([f('cash_sale', 900_000)]);
    const after = drawerReport([f('cash_sale', 900_000), f('safe_deposit', 400_000)]);
    expect(after.expectedFg).toBe(500_000);
    expect(after.expectedFg + after.byKind.safe_deposit).toBe(before.expectedFg);
  });

  it('doc 03 : un retrait de 200 000 sur une caisse de 150 000 est refusé', () => {
    expect(canDisburse(fg(150_000), fg(200_000))).toBe(false);
    expect(canDisburse(fg(150_000), fg(150_000))).toBe(true);
    expect(canDisburse(fg(150_000), fg(0))).toBe(false);
  });

  it('refuse un montant négatif ou non entier', () => {
    expect(() => drawerReport([{ kind: 'cash_sale', amountFg: -1 as never }])).toThrow();
    expect(() => drawerReport([{ kind: 'cash_sale', amountFg: 1.5 as never }])).toThrow();
  });

  it('propriété : attendu = Σ entrées − Σ sorties, entier ; écart + attendu = compté', () => {
    const kinds = [...DRAWER_IN, ...DRAWER_OUT];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            kind: fc.constantFrom(...kinds),
            amount: fc.integer({ min: 0, max: 50_000_000 }),
          }),
          { maxLength: 40 },
        ),
        fc.integer({ min: 0, max: 2_000_000_000 }),
        (xs, counted) => {
          const r = drawerReport(
            xs.map((x) => f(x.kind, x.amount)),
            fg(counted),
          );
          const ins = xs
            .filter((x) => (DRAWER_IN as readonly string[]).includes(x.kind))
            .reduce((s, x) => s + x.amount, 0);
          const outs = xs.reduce((s, x) => s + x.amount, 0) - ins;
          expect(r.expectedFg).toBe(ins - outs);
          expect(Number.isSafeInteger(r.expectedFg)).toBe(true);
          expect((r.varianceFg ?? 0) + r.expectedFg).toBe(counted);
        },
      ),
    );
  });
});

describe('C1 · stock par emplacement (FIN-01)', () => {
  it('ouverture 18 + transfert 24 − remise 12 − casse 1 → 29 physiques ; 6 réservées → 23 libres', () => {
    const r = stockReport({
      verifiedOpening: 18,
      transfersIn: 24,
      physicalExits: 12,
      physicalLosses: 1,
      reserved: 6,
    });
    expect([r.physical, r.free]).toEqual([29, 23]);
    expect(r.carryForward).toBe(29);
  });

  it('FIN-01 : le reste confirmé (compté) devient la base du soir suivant', () => {
    const r = stockReport({ verifiedOpening: 30, physicalExits: 5 }, 23);
    expect(r).toMatchObject({ physical: 25, counted: 23, variance: -2, carryForward: 23 });
  });

  it('S33 : frigo clôturé à 35, repris à 33 → écart 2 isolé avant l’apport de 24 → physique 57', () => {
    expect(carryOver(35, 33, 24)).toEqual({ previousNightVariance: -2, opening: 33, physical: 57 });
  });

  it('S43 : 25 attendues, 23 constatées → départ à 23 ; les 2 manquantes restent sur l’ancienne soirée', () => {
    const c = carryOver(25, 23);
    expect(c.opening).toBe(23);
    expect(c.previousNightVariance).toBe(-2);
  });

  it('propriété : physique = libre + réservé + bloqué ; report = compté sinon physique', () => {
    fc.assert(
      fc.property(
        fc.nat(500),
        fc.nat(500),
        fc.nat(500),
        fc.nat(100),
        fc.option(fc.nat(1000), { nil: undefined }),
        (open, inn, reserved, blocked, counted) => {
          const r = stockReport(
            { verifiedOpening: open, receptionsAccepted: inn, reserved, blocked },
            counted,
          );
          expect(r.physical).toBe(r.free + reserved + blocked);
          expect(r.carryForward).toBe(counted ?? r.physical);
        },
      ),
    );
  });
});

describe('C3 · consolidation (FIN-03, FIN-04, S70)', () => {
  const base = {
    creditFg: fg(0),
    unpaidFg: fg(0),
    outstandingFg: fg(0),
  };
  it('S70 : 8,5 M espèces + 3 M mobile + 2,5 M banque = 14 M ; seuls 8,5 M en caisse physique', () => {
    const c = consolidate([
      {
        counterId: 'bar',
        salesFg: fg(14_000_000),
        settled: { cash: fg(8_500_000), mobile_money: fg(3_000_000), bank: fg(2_500_000) },
        ...base,
      },
    ]);
    expect(c.settledFg).toBe(14_000_000);
    expect(c.physicalCashFg).toBe(8_500_000);
    expect(c.unbalanced).toEqual([]);
  });

  it('FIN-03 : le recouvrement d’une ancienne créance n’est pas une nouvelle vente', () => {
    const c = consolidate([
      {
        counterId: 'bar',
        salesFg: fg(100_000),
        settled: { cash: fg(100_000) },
        recovered: { cash: fg(60_000) },
        ...base,
      },
    ]);
    expect(c.salesFg).toBe(100_000);
    expect(c.recoveredFg).toBe(60_000);
    expect(c.physicalCashFg).toBe(160_000);
  });

  it('mouvements internes éliminés ; écart d’un comptoir présenté à part, jamais masqué', () => {
    const c = consolidate(
      [
        { counterId: 'a', salesFg: fg(50_000), settled: { cash: fg(40_000) }, ...base },
        { counterId: 'b', salesFg: fg(30_000), settled: { cash: fg(30_000) }, ...base },
      ],
      [{ from: 'a', to: 'safe', amountFg: fg(40_000) }],
    );
    expect(c.salesFg).toBe(80_000);
    expect(c.internalFg).toBe(40_000);
    expect(c.physicalCashFg).toBe(70_000);
    expect(c.unbalanced).toEqual([{ counterId: 'a', gapFg: 10_000 }]);
  });

  it('propriété : ventes = réglé + crédit + impayé + reste ⇒ aucun écart ; totaux = Σ comptoirs', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            cash: fc.nat(10_000_000),
            mobile: fc.nat(10_000_000),
            credit: fc.nat(1_000_000),
            unpaid: fc.nat(1_000_000),
            left: fc.nat(1_000_000),
          }),
          { maxLength: 8 },
        ),
        (rows) => {
          const c = consolidate(
            rows.map((r, i) => ({
              counterId: String(i),
              salesFg: fg(r.cash + r.mobile + r.credit + r.unpaid + r.left),
              settled: { cash: fg(r.cash), mobile_money: fg(r.mobile) },
              creditFg: fg(r.credit),
              unpaidFg: fg(r.unpaid),
              outstandingFg: fg(r.left),
            })),
          );
          expect(c.unbalanced).toEqual([]);
          expect(c.salesFg).toBe(c.settledFg + c.creditFg + c.unpaidFg + c.outstandingFg);
          expect(CHANNELS.reduce((s, ch) => s + c.receipts[ch], 0)).toBe(
            c.settledFg + c.recoveredFg,
          );
        },
      ),
    );
  });
});

describe('C4 · traçabilité', () => {
  it('signale les champs manquants', () => {
    expect(
      missingTrace({
        id: 'x',
        clubId: 'c',
        authorId: 'm',
        occurredAt: 't',
        receivedAt: 't',
        sourceRef: 'op',
      }),
    ).toEqual([]);
    expect(missingTrace({ id: 'x' })).toEqual([
      'clubId',
      'authorId',
      'occurredAt',
      'receivedAt',
      'sourceRef',
    ]);
  });
});
