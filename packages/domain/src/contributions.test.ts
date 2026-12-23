import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contributions, type ContributionLine } from './contributions.ts';
import { fg } from './money.ts';

const L = (
  over: Partial<ContributionLine> & { lineId: string; takerId: string },
): ContributionLine => ({
  direct: false,
  qty: 1,
  unitNetFg: fg(20_000),
  deliveries: [],
  ...over,
});
const get = (r: ReturnType<typeof contributions>, id: string) =>
  r.members.find((m) => m.memberId === id);

describe('S67 (Lot 2) · contributions individuelles', () => {
  it('la vente reste à son auteur après reprise de facture, ajout chez un collègue et relève du comptoir', () => {
    // Mamadou prend 3 bières ; sa facture est reprise par Aïssatou (le titulaire change, pas l'auteur).
    // Fatoumata ajoute 2 bières à cette facture avec accord : elles sont à elle.
    // Le Bar 1 change de titulaire (relève) : chaque remise reste au nom de qui l'a faite.
    const r = contributions(
      [
        L({
          lineId: 'a',
          takerId: 'mamadou',
          qty: 3,
          deliveries: [
            { memberId: 'bar-avant', qty: 2 },
            { memberId: 'bar-apres', qty: 1 },
          ],
        }),
        L({
          lineId: 'b',
          takerId: 'fatoumata',
          qty: 2,
          deliveries: [{ memberId: 'bar-apres', qty: 2 }],
        }),
      ],
      [{ receivedBy: 'aissatou', amountFg: fg(100_000) }],
    );
    expect(get(r, 'mamadou')?.salesFg).toBe(60_000);
    expect(get(r, 'fatoumata')?.salesFg).toBe(40_000);
    expect(get(r, 'aissatou')).toMatchObject({ salesFg: 0, collectedFg: 100_000 });
    expect(get(r, 'bar-avant')?.deliveredQty).toBe(2);
    expect(get(r, 'bar-apres')?.deliveredQty).toBe(3);
    expect(r.totalSalesFg).toBe(100_000);
  });

  it('remise partielle : seule la part remise est une vente, le reste est en attente', () => {
    const r = contributions(
      [L({ lineId: 'a', takerId: 'w', qty: 3, deliveries: [{ memberId: 'bar', qty: 1 }] })],
      [],
    );
    expect(get(r, 'w')).toMatchObject({ salesFg: 20_000, pendingFg: 40_000 });
    expect(r.totalSalesFg).toBe(20_000);
  });

  it('annulation : la quantité annulée ne compte plus ; vente directe hors classement mais dans le total', () => {
    const r = contributions(
      [
        L({ lineId: 'a', takerId: 'w', qty: 1, deliveries: [{ memberId: 'bar', qty: 1 }] }), // 2 commandées, 1 annulée
        L({
          lineId: 'd',
          takerId: 'gerant',
          direct: true,
          qty: 2,
          deliveries: [{ memberId: 'gerant', qty: 2 }],
        }),
      ],
      [],
    );
    expect(get(r, 'w')?.salesFg).toBe(20_000);
    expect(get(r, 'gerant')).toMatchObject({ salesFg: 0, directSalesFg: 40_000 });
    expect(r.totalSalesFg).toBe(60_000);
  });

  it('propriété : la somme des contributions égale toujours les ventes remises (aucune double comptabilisation)', () => {
    const members = ['m1', 'm2', 'm3', 'm4'];
    const line = fc.record({
      lineId: fc.uuid(),
      takerId: fc.constantFrom(...members),
      direct: fc.boolean(),
      qty: fc.integer({ min: 0, max: 6 }),
      unitNetFg: fc.integer({ min: 0, max: 500_000 }).map((n) => fg(n)),
      deliveries: fc.array(
        fc.record({ memberId: fc.constantFrom(...members), qty: fc.integer({ min: 1, max: 3 }) }),
        { maxLength: 3 },
      ),
    });
    fc.assert(
      fc.property(fc.array(line, { maxLength: 30 }), (lines) => {
        const r = contributions(lines, []);
        const sum = r.members.reduce((a, m) => a + m.salesFg + m.directSalesFg, 0);
        const expected = lines.reduce(
          (a, l) =>
            a +
            Math.min(
              l.qty,
              l.deliveries.reduce((x, d) => x + d.qty, 0),
            ) *
              l.unitNetFg,
          0,
        );
        return sum === r.totalSalesFg && sum === expected;
      }),
    );
  });
});
