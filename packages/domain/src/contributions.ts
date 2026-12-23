// S67 (part Lot 2, D84) : contributions individuelles d'une soirée. Chaque vente est créditée une seule fois à son
// véritable auteur (qui a pris la commande), quels que soient les reprises de facture, les ajouts chez un collègue,
// les relèves de comptoir ou les remises partielles. Le partage paramétrable (70/30…) relève du Lot 7.10 Pro.
import { fg, type Fg } from './money.ts';

export interface ContributionLine {
  lineId: string;
  /** Auteur de la commande (jamais modifié par une reprise ou un ajout partagé). */
  takerId: string;
  /** Vente directe du comptoir : comptée dans les ventes, exclue du classement (S45). */
  direct: boolean;
  /** Quantité vendable : ni annulée ni refusée. */
  qty: number;
  /** Prix figé net de remise, par unité. */
  unitNetFg: Fg;
  /** Remises physiques, chacune au nom de qui a remis (conservées après la relève). */
  deliveries: readonly { memberId: string; qty: number }[];
}

export interface ContributionPayment {
  receivedBy: string;
  amountFg: Fg;
}

export interface Contribution {
  memberId: string;
  /** Ventes remises, créditées à l'auteur de la commande. */
  salesFg: Fg;
  /** Ventes directes du comptoir (hors classement). */
  directSalesFg: Fg;
  /** Commandes acceptées pas encore remises (non comptées dans les ventes). */
  pendingFg: Fg;
  /** Unités remises physiquement par la personne (comptoir). */
  deliveredQty: number;
  /** Argent reçu par la personne (responsabilité financière, distincte de la vente). */
  collectedFg: Fg;
}

export interface Contributions {
  members: Contribution[];
  /** Ventes remises de la soirée : somme exacte des contributions (aucune double comptabilisation). */
  totalSalesFg: Fg;
}

export function contributions(
  lines: readonly ContributionLine[],
  payments: readonly ContributionPayment[],
): Contributions {
  const by = new Map<string, Contribution>();
  const of = (memberId: string) => {
    let c = by.get(memberId);
    if (!c) {
      c = {
        memberId,
        salesFg: fg(0),
        directSalesFg: fg(0),
        pendingFg: fg(0),
        deliveredQty: 0,
        collectedFg: fg(0),
      };
      by.set(memberId, c);
    }
    return c;
  };
  let total = 0;
  for (const l of lines) {
    const delivered = Math.min(
      Math.max(0, l.qty),
      l.deliveries.reduce((a, d) => a + d.qty, 0),
    );
    const sold = delivered * l.unitNetFg;
    const taker = of(l.takerId);
    if (l.direct) taker.directSalesFg = fg(taker.directSalesFg + sold);
    else taker.salesFg = fg(taker.salesFg + sold);
    taker.pendingFg = fg(taker.pendingFg + (Math.max(0, l.qty) - delivered) * l.unitNetFg);
    total += sold;
    for (const d of l.deliveries) of(d.memberId).deliveredQty += d.qty;
  }
  for (const p of payments) {
    const c = of(p.receivedBy);
    c.collectedFg = fg(c.collectedFg + p.amountFg);
  }
  return {
    members: [...by.values()].sort(
      (a, b) => b.salesFg - a.salesFg || a.memberId.localeCompare(b.memberId),
    ),
    totalSalesFg: fg(total),
  };
}
