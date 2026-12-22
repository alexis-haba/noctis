/**
 * Facture (tab) : montants d'une ligne et d'une facture, imputation d'un règlement sur les lignes.
 * Règle unique partagée par l'API (lectures) et l'appareil (saisie hors ligne). Mêmes bornes que la base :
 * payé + crédit ≤ (quantité − annulée − refusée) × (prix − remise), figés sur la ligne (D17).
 */
import { fg, MoneyError, type Fg } from './money.ts';

export type LineStatus = 'pending' | 'accepted' | 'refused' | 'delivered' | 'cancelled';

export interface BillLine {
  lineId: string;
  status: LineStatus;
  qty: number;
  cancelledQty: number;
  /** D56 : quantité refusée par le comptoir (stock insuffisant ou refus) ; jamais facturée. */
  refusedQty?: number;
  unitPriceFg: number;
  unitDiscountFg: number;
  paidFg: number;
  creditedFg: number;
}

/** Montant net de la ligne (quantité ni annulée ni refusée × prix figé net de remise). */
export const lineNet = (l: BillLine): Fg =>
  fg((l.qty - l.cancelledQty - (l.refusedQty ?? 0)) * (l.unitPriceFg - l.unitDiscountFg));

/** Une ligne est réglable dès qu'elle est acceptée par le comptoir (jamais en attente ni refusée). */
export const billable = (l: BillLine): boolean =>
  l.status === 'accepted' || l.status === 'delivered';

/** Reste dû d'une ligne réglable ; 0 pour une ligne en attente, refusée ou annulée. */
export const lineDue = (l: BillLine): Fg =>
  billable(l) ? fg(Math.max(0, lineNet(l) - l.paidFg - l.creditedFg)) : fg(0);

export interface TabTotals {
  /** Lignes acceptées ou remises (net des annulations). */
  billedFg: Fg;
  /** Commandé, en attente de décision du comptoir. */
  pendingFg: Fg;
  paidFg: Fg;
  creditedFg: Fg;
  dueFg: Fg;
}

export function tabTotals(lines: readonly BillLine[]): TabTotals {
  let billed = 0;
  let pending = 0;
  let paid = 0;
  let credited = 0;
  let due = 0;
  for (const l of lines) {
    if (l.status === 'pending') pending += lineNet(l);
    if (!billable(l)) continue;
    billed += lineNet(l);
    paid += l.paidFg;
    credited += l.creditedFg;
    due += lineDue(l);
  }
  return {
    billedFg: fg(billed),
    pendingFg: fg(pending),
    paidFg: fg(paid),
    creditedFg: fg(credited),
    dueFg: fg(due),
  };
}

/**
 * S15 : impute un règlement sur les lignes, dans l'ordre donné (les plus anciennes d'abord), sans jamais
 * dépasser le dû d'une ligne. Le montant doit être couvert : un trop-perçu est rendu en monnaie, pas imputé.
 */
export function allocatePayment(
  amount: Fg,
  lines: readonly BillLine[],
): { lineId: string; amountFg: number }[] {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new MoneyError('Montant invalide');
  let left: number = amount;
  const out: { lineId: string; amountFg: number }[] = [];
  for (const l of lines) {
    if (left === 0) break;
    const due = lineDue(l);
    if (due <= 0) continue;
    const take = Math.min(due, left);
    out.push({ lineId: l.lineId, amountFg: take });
    left -= take;
  }
  if (left > 0) throw new MoneyError('Montant supérieur au reste dû');
  return out;
}

/** Monnaie à rendre au client qui paie en espèces (jamais négative). */
export function changeDue(dueFg: Fg, receivedFg: Fg): Fg {
  if (receivedFg < dueFg) throw new MoneyError('Montant reçu insuffisant');
  return fg(receivedFg - dueFg);
}

/** Ligne avec la quantité déjà remise (sortie de stock, D16). */
export type ServedLine = BillLine & { deliveredQty: number };

/**
 * Position d'argent d'un ensemble de lignes (comptoir, établissement), sans jamais mélanger :
 * - servedFg : boissons remises (doit égaler les ventes du registre) ;
 * - servedDueFg : reste à encaisser sur ce qui est servi (les règlements s'imputent d'abord sur le servi) ;
 * - reservedFg : accepté, pas encore remis (prévisionnel ; stock réservé, aucune vente) ;
 * - pendingFg : en attente de décision du comptoir (prévisionnel) ;
 * - paidFg / creditedFg : réglé et porté en crédit sur les lignes facturables.
 * Identité : servedDueFg + reservedDueFg = dueFg de tabTotals.
 */
export interface MoneyPosition {
  servedFg: Fg;
  servedDueFg: Fg;
  reservedFg: Fg;
  reservedDueFg: Fg;
  pendingFg: Fg;
  paidFg: Fg;
  creditedFg: Fg;
}

export function moneyPosition(lines: readonly ServedLine[]): MoneyPosition {
  let served = 0;
  let servedDue = 0;
  let reserved = 0;
  let reservedDue = 0;
  let pending = 0;
  let paid = 0;
  let credited = 0;
  for (const l of lines) {
    if (l.status === 'pending') {
      pending += lineNet(l);
      continue;
    }
    if (!billable(l)) continue;
    const unit = l.unitPriceFg - l.unitDiscountFg;
    const net = lineNet(l);
    const s = Math.min(net, l.deliveredQty * unit);
    const settled = l.paidFg + l.creditedFg;
    served += s;
    reserved += net - s;
    servedDue += Math.max(0, s - settled);
    reservedDue += lineDue(l) - Math.max(0, s - settled);
    paid += l.paidFg;
    credited += l.creditedFg;
  }
  return {
    servedFg: fg(served),
    servedDueFg: fg(servedDue),
    reservedFg: fg(reserved),
    reservedDueFg: fg(reservedDue),
    pendingFg: fg(pending),
    paidFg: fg(paid),
    creditedFg: fg(credited),
  };
}
