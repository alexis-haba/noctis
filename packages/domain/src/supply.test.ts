import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  invoiceDue,
  invoiceStatus,
  packagedLine,
  receiptControl,
  referenceKey,
  splitValue,
  supplierNameKey,
} from './supply.ts';

describe('D101 · conditionnements', () => {
  it('recettes : Skol casier de 12 × 10, Guinness casier de 24 × 5, Red Bull carton de 24 × 3', () => {
    expect(packagedLine({ packQty: 10, packUnits: 12, packPriceFg: 96_000 })).toEqual({
      units: 120,
      totalFg: 960_000,
      unitCostFg: 8_000,
    });
    expect(packagedLine({ packQty: 5, packUnits: 24, packPriceFg: 288_000 }).units).toBe(120);
    expect(packagedLine({ packQty: 3, packUnits: 24, packPriceFg: 240_000 }).units).toBe(72);
  });

  it('casiers complets et bouteilles isolées : 2 casiers de 12 + 5 bouteilles', () => {
    const l = packagedLine({
      packQty: 2,
      packUnits: 12,
      packPriceFg: 100_000,
      looseQty: 5,
      unitPriceFg: 9_000,
    });
    expect(l.units).toBe(29);
    expect(l.totalFg).toBe(245_000);
  });

  it('la répartition entre vendables et endommagées préserve le total au franc', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50_000_000 }),
        fc.array(fc.integer({ min: 0, max: 500 }), { minLength: 1, maxLength: 5 }),
        (total, parts) => {
          if (parts.every((p) => p === 0)) return;
          expect(splitValue(total, parts).reduce((a, b) => a + b, 0)).toBe(total);
        },
      ),
    );
  });
});

describe('D101 · contrôle d’une livraison', () => {
  it('recette : 120 facturées, 118 reçues dont 3 cassées → 115, 3, 2 manquantes, 5 à régulariser', () => {
    expect(receiptControl({ invoiced: 120, accepted: 115, damaged: 3 })).toEqual({
      received: 118,
      missing: 2,
      toRegularize: 5,
      surplus: 0,
    });
  });
  it('refusées et quarantaine comptent comme reçues, jamais comme acceptées', () => {
    expect(receiptControl({ invoiced: 50, accepted: 40, refused: 6, quarantine: 4 })).toEqual({
      received: 50,
      missing: 0,
      toRegularize: 10,
      surplus: 0,
    });
  });
});

describe('D101 · dette fournisseur', () => {
  it('recette : 3 000 000 − 1 000 000 − 500 000 → reste 1 500 000, partiellement payée', () => {
    expect(invoiceDue(3_000_000, 0, 1_500_000)).toBe(1_500_000);
    const s = { amountFg: 3_000_000, adjustmentsFg: 0, disputed: false, cancelled: false };
    expect(invoiceStatus({ ...s, paidFg: 0 })).toBe('unpaid');
    expect(invoiceStatus({ ...s, paidFg: 1_500_000 })).toBe('partial');
    expect(invoiceStatus({ ...s, paidFg: 3_000_000 })).toBe('paid');
    expect(invoiceStatus({ ...s, paidFg: 0, disputed: true })).toBe('disputed');
  });
});

describe('D101 · doublons', () => {
  it('noms et références normalisés', () => {
    expect(supplierNameKey('SARL Brakina Guinée')).toBe(supplierNameKey('brakina  guinee'));
    expect(supplierNameKey('Éts Diallo & Fils')).toBe('diallo fils');
    expect(referenceKey('FAC-0012 ')).toBe(referenceKey('fac 0012'));
  });
});

describe('D101 · formules Standard et Pro', () => {
  it('le paiement fournisseur est Standard ; catalogue, OCR, avoirs, analyses, réapprovisionnement et échéanciers sont Pro', async () => {
    const { decide } = await import('./permissions/index.ts');
    expect(decide('owner', 'd101.regler_un_fournisseur', { plan: 'standard' }).allowed).toBe(true);
    for (const key of [
      'd101.catalogue_fournisseur',
      'd101.lire_une_facture_automatiquement',
      'd101.gerer_les_avoirs_fournisseur',
      'd101.analyser_les_achats',
      'd101.reapprovisionnement_assiste',
      'd101.echeancier_fournisseur',
      's57.preparer_un_bon_fournisseur',
    ]) {
      expect(decide('owner', key, { plan: 'standard' }).allowed).toBe(false);
      expect(decide('owner', key, { plan: 'pro' }).allowed).toBe(true);
    }
  });
});
