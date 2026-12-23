// D101 : approvisionnement. Calculs purs partagés (téléphone et serveur) : conditionnements, contrôle d'une livraison,
// dette fournisseur, normalisation des noms (doublons). Montants en francs entiers ; un total n'est jamais perdu.
import { allocate } from './allocate.ts';
import { fg } from './money.ts';

export const PACKAGING_KINDS = [
  'bottle',
  'can',
  'crate',
  'carton',
  'pack',
  'lot',
  'other',
] as const;
export type PackagingKind = (typeof PACKAGING_KINDS)[number];
export const PACKAGING_LABELS: Record<PackagingKind, string> = {
  bottle: 'Bouteille',
  can: 'Canette',
  crate: 'Casier',
  carton: 'Carton',
  pack: 'Pack',
  lot: 'Lot',
  other: 'Autre',
};

export const SUPPLIER_DOCS = [
  'invoice',
  'delivery_note',
  'receipt',
  'handwritten',
  'none',
] as const;
export type SupplierDoc = (typeof SUPPLIER_DOCS)[number];
export const SUPPLIER_DOC_LABELS: Record<SupplierDoc, string> = {
  invoice: 'Facture',
  delivery_note: 'Bon de livraison',
  receipt: 'Reçu',
  handwritten: 'Facture manuscrite',
  none: 'Sans document',
};

/** Nom normalisé : casse, accents, ponctuation et formes juridiques courantes ignorés (« SARL Brakina » = « brakina »). */
export function supplierNameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\b(sarl|sa|sas|suarl|ets|etablissements?|societe|ste|group(e)?)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Référence de document normalisée (« FAC-001 » = « fac 001 ») : une même facture ne s'enregistre qu'une fois. */
export const referenceKey = (ref: string): string =>
  ref
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export interface PackagedInput {
  /** Conditionnements complets (casiers, cartons…) et unités par conditionnement. */
  packQty?: number;
  packUnits?: number;
  /** Prix d'achat d'un conditionnement complet. */
  packPriceFg?: number;
  /** Unités isolées (bouteilles hors casier) et leur prix unitaire. */
  looseQty?: number;
  unitPriceFg?: number;
}

export interface PackagedLine {
  units: number;
  totalFg: number;
  /** Coût unitaire affiché (arrondi) ; le total exact est conservé par la répartition. */
  unitCostFg: number;
}

/** Recette : casier de 12 × 10 → 120 bouteilles ; montant = conditionnements + unités isolées. */
export function packagedLine(i: PackagedInput): PackagedLine {
  const packs = i.packQty ?? 0;
  const per = i.packUnits ?? 1;
  const loose = i.looseQty ?? 0;
  if (![packs, per, loose].every((n) => Number.isSafeInteger(n) && n >= 0) || per < 1)
    throw new RangeError('Quantités invalides');
  const units = packs * per + loose;
  const packPrice = i.packPriceFg ?? (i.unitPriceFg ?? 0) * per;
  const totalFg = packs * packPrice + loose * (i.unitPriceFg ?? Math.round(packPrice / per));
  return { units, totalFg, unitCostFg: units > 0 ? Math.round(totalFg / units) : 0 };
}

/** Valeur exacte de chaque part (vendable, endommagée…) : la somme est toujours le total de la ligne. */
export function splitValue(totalFg: number, parts: readonly number[]): number[] {
  if (parts.every((p) => p === 0)) return parts.map(() => 0);
  return allocate(fg(totalFg), parts).map(Number);
}

export interface ReceiptQuantities {
  invoiced?: number;
  accepted: number;
  damaged?: number;
  quarantine?: number;
  toReturn?: number;
  refused?: number;
}

export interface ReceiptControl {
  /** Reçues physiquement (acceptées + endommagées + quarantaine + à retourner + refusées). */
  received: number;
  /** Facturées non reçues. */
  missing: number;
  /** Facturées non acceptées : à régulariser avec le fournisseur (jamais déduit automatiquement de la dette). */
  toRegularize: number;
  /** Reçues au-delà du facturé. */
  surplus: number;
}

/** Recette : 120 facturées, 118 reçues dont 3 cassées → 115 disponibles, 3 endommagées, 2 manquantes, 5 à régulariser. */
export function receiptControl(q: ReceiptQuantities): ReceiptControl {
  const received =
    q.accepted + (q.damaged ?? 0) + (q.quarantine ?? 0) + (q.toReturn ?? 0) + (q.refused ?? 0);
  if (q.invoiced === undefined) return { received, missing: 0, toRegularize: 0, surplus: 0 };
  return {
    received,
    missing: Math.max(0, q.invoiced - received),
    toRegularize: Math.max(0, q.invoiced - q.accepted),
    surplus: Math.max(0, received - q.invoiced),
  };
}

export type InvoiceStatus = 'unpaid' | 'partial' | 'paid' | 'disputed' | 'cancelled';
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  unpaid: 'Non payée',
  partial: 'Partiellement payée',
  paid: 'Payée',
  disputed: 'En litige',
  cancelled: 'Annulée',
};

/** Reste dû d'une facture : montant + régularisations signées − paiements. Recette : 3 000 000 − 1 000 000 − 500 000. */
export function invoiceDue(amountFg: number, adjustmentsFg: number, paidFg: number): number {
  return amountFg + adjustmentsFg - paidFg;
}

export function invoiceStatus(s: {
  amountFg: number;
  adjustmentsFg: number;
  paidFg: number;
  disputed: boolean;
  cancelled: boolean;
}): InvoiceStatus {
  if (s.cancelled) return 'cancelled';
  if (s.disputed) return 'disputed';
  const due = invoiceDue(s.amountFg, s.adjustmentsFg, s.paidFg);
  if (due <= 0) return 'paid';
  return s.paidFg > 0 ? 'partial' : 'unpaid';
}
