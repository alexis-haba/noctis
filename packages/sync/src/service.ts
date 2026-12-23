/**
 * Lot 1 : vue « service » d'une soirée, lue par l'API et gardée (chiffrée) sur l'appareil pour travailler
 * hors ligne. Montants en francs guinéens entiers ; quantités entières. Aucune donnée personnelle hors du
 * nom affiché des membres.
 */
import type { BillLine, LineStatus } from '@noctis/domain';

export type Role = 'owner' | 'partner' | 'head_manager' | 'manager' | 'waiter';

export interface ServiceNight {
  id: string;
  label: string;
  businessDate: string;
  status: 'operating' | 'service_ended' | 'closed_provisional' | 'closed_final';
  openedAt: string;
  openedByName: string;
  openingMode: 'manager' | 'designated_waiter' | 'exceptional';
  /** D54 : fin prévue (ne ferme rien ; fixe l'échéance du travail hors ligne). */
  plannedEndAt?: string | null;
}

export interface ServiceCounter {
  id: string;
  name: string;
  shift: { id: string; holderId: string; holderName: string; openedAt: string } | null;
}

export interface ServiceArea {
  id: string;
  name: string;
  sort: number;
  active: boolean;
  /** D59 : comptoir proposé par défaut pour les tables de cet espace. */
  defaultCounterId: string | null;
}

export interface ServiceTable {
  id: string;
  label: string;
  areaId: string;
  vipSectionId: string | null;
  capacity: number | null;
  active: boolean;
}

export interface PriceRule {
  scope: 'general' | 'area' | 'vip';
  scopeId: string | null;
  priceFg: number;
}

/** D66 : image d'un produit — photo du club, sinon illustration de la bibliothèque centrale. */
export interface PhotoRef {
  kind: 'club' | 'library';
  id: string;
}

export interface CatalogItem {
  formatId: string;
  productId: string;
  name: string;
  category: string;
  /** D73 : sous-catégorie facultative (recherche, filtres, rapports). */
  subcategory?: string;
  format: string;
  /** Absente : vignette typographique (initiales, teinte par catégorie). */
  photo?: PhotoRef | null;
  prices: PriceRule[];
  /** Unités libres à l'étagère du comptoir (null : comptoir inconnu). */
  freeUnits: number | null;
  /** Unités libres par comptoir ouvert ou non (rupture au comptoir choisi par le serveur). */
  freeByCounter: Record<string, number>;
  /** Planche 04 : stock du comptoir du gérant, en unités de stock (libre et réservé). */
  stockHere?: { free: number; reserved: number };
  /** Unités de stock sorties par format vendu (figé, D52). */
  unitsOut?: number;
  /** 3.4 (S21) : vente à la dose, en ml prélevés sur les bouteilles entamées. */
  doseMl?: number;
}

export interface ServiceLine extends BillLine {
  orderId: string;
  tabId: string | null;
  counterId: string;
  productId: string;
  formatId: string;
  name: string;
  status: LineStatus;
  reservedQty: number;
  deliveredQty: number;
  refuseReason: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
}

export interface ServiceOrder {
  id: string;
  number: number;
  kind: 'table' | 'direct';
  tabId: string | null;
  counterId: string;
  waiterId: string;
  waiterName: string;
  occurredAt: string;
  capturedOffline: boolean;
  /** Voie d'arrivée : application, ou QR relayé par un collègue. */
  source: 'app' | 'qr' | 'paper_backup' | 'server';
}

export interface ServiceTab {
  id: string;
  number: number;
  tableId: string | null;
  customerLabel: string | null;
  holderId: string;
  holderName: string;
  status: 'open' | 'closed';
  openedAt: string;
  /** Lignes visibles (titulaire, comptoir, supervision) ; sinon seulement l'occupation de la table. */
  detail: boolean;
  billedFg: number;
  pendingFg: number;
  paidFg: number;
  dueFg: number;
}

/** D50 (S66) : demande d'ajout à la facture d'un collègue ; seul le titulaire répond. */
export interface TabShareView {
  id: string;
  tabId: string;
  tabNumber: number;
  holderId: string;
  holderName: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  note: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn';
  decidedAt: string | null;
  declineReason: string | null;
  /** D85 : accord consigné hors ligne par ce gérant (témoin nommé). */
  recordedByName: string | null;
  withdrawnAt: string | null;
  withdrawnByName: string | null;
  withdrawReason: string | null;
}

/** D45/D51 : déclaration par code de secours (aucun effet financier), rapprochée ou « À vérifier ». */
export interface RescueDeclarationView {
  id: string;
  code: string;
  kind: 'order' | 'payment' | 'cash_handover' | 'other';
  amountFg: number | null;
  note: string | null;
  declaredBy: string;
  declaredByName: string;
  declaredAt: string;
  status: 'pending' | 'matched' | 'to_review';
  reviewReason: 'kind_mismatch' | 'amount_mismatch' | 'night_mismatch' | 'missing' | null;
  matchedType: string | null;
  matchedByName: string | null;
}

export interface CancelRequestView {
  id: string;
  lineId: string;
  qty: number;
  reason: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'declined';
  decidedByName: string | null;
  declineReason: string | null;
}

export interface TransferView {
  id: string;
  kind: 'cash_handover' | 'safe_deposit' | 'shift_handover';
  /** D74 : relève non encore recomptée : montant du sortant caché (0), révélé après les deux validations. */
  blind?: boolean;
  declaredBy: string;
  declaredByName: string;
  toShiftId: string | null;
  amountDeclaredFg: number;
  amountReceivedFg: number | null;
  varianceFg: number | null;
  status: 'declared' | 'received' | 'to_review';
  declaredAt: string;
  receivedAt: string | null;
  receivedByName: string | null;
  note: string | null;
}

export interface PaymentView {
  id: string;
  tabId: string | null;
  orderId: string | null;
  method: string;
  amountFg: number;
  receivedBy: string;
  receivedByName: string;
  shiftId: string | null;
  status: string;
  occurredAt: string;
  /** D58 : imputations par ligne et déjà remboursé (remboursement par moyen de paiement). */
  allocations?: { lineId: string; amountFg: number; refundedFg: number }[];
}

export interface WaiterSummary {
  memberId: string;
  name: string;
  /** Boissons acceptées ou remises des commandes de ce serveur (le serveur de la commande, D50). */
  billedFg: number;
  orders: number;
  /** Espèces encaissées et encore détenues par le serveur (S14). */
  heldFg: number;
  inTransitFg: number;
}

/** Étape 1.8 : synthèse d'un comptoir (provisoire tant que la soirée n'est pas clôturée). */
export interface CounterSummary {
  counterId: string;
  name: string;
  holderName: string | null;
  open: boolean;
  /** Ventes du comptoir (registre). */
  salesFg: number;
  /** Espèces dans la caisse du poste en cours. */
  drawerFg: number;
  /** Reste dû total sur les boissons de ce comptoir (servi + réservé). */
  dueFg: number;
  /** Reste à encaisser sur les boissons déjà remises. */
  servedDueFg: number;
  /** Accepté, pas encore remis : prévisionnel (stock réservé, aucune vente). */
  reservedFg: number;
  /** En attente de décision du comptoir : prévisionnel. */
  pendingFg: number;
  pendingLines: number;
  refusedLines: number;
  cancelledUnits: number;
}

export interface Supervision {
  /** D73 : boissons servies par catégorie et sous-catégorie (facultative). */
  byCategory: { category: string; subcategory: string | null; servedFg: number; units: number }[];
  /** Ventes du registre (boissons remises). */
  salesFg: number;
  /** Contrôle indépendant : boissons remises recalculées depuis les lignes (doit égaler salesFg). */
  servedFg: number;
  /** Reste à encaisser sur le servi ; réservé et en attente restent prévisionnels. */
  servedDueFg: number;
  reservedFg: number;
  pendingFg: number;
  /** Crédits clients accordés sur la soirée (dettes). */
  creditedFg: number;
  drawersFg: number;
  heldByWaitersFg: number;
  inTransitFg: number;
  cashVarianceFg: number;
  pendingLines: number;
  toDeliverLines: number;
  openTabs: number;
  occupiedTables: number;
  waiters: WaiterSummary[];
  counters: CounterSummary[];
  refusedLines: number;
  cancelledUnits: number;
  /** Remises d'argent déclarées, pas encore comptées ; remises reçues avec un écart. */
  transfersPending: number;
  transfersToReview: number;
}

/** Planche 08 : stock du comptoir tenu (emplacements, magasins, réceptions envoyées non confirmées). */
export interface CounterStock {
  /** D74 : en mode simple, le gérant affecté réceptionne lui-même ce qu'il a pris au magasin. */
  storeroomMode?: 'simple' | 'dual';
  locations: { id: string; name: string; kind: string }[];
  storerooms: { id: string; name: string }[];
  incoming: {
    transferId: string;
    productId: string;
    productName: string;
    qty: number;
    fromName: string;
    toLocationId: string;
    sentBy: string;
    sentByName: string;
    sentAt: string;
  }[];
}

/** Planche 09 : relève au comptoir ; le comptage de l'entrant arrive avec sa confirmation (D6). */
export interface HandoverView {
  id: string;
  counterId: string;
  kind: 'normal' | 'provisional' | 'forced';
  reason: string | null;
  outgoingName: string;
  outgoingId: string;
  incomingName: string;
  incomingId: string;
  /** D74 : comptages cachés tant que l'entrant n'a pas validé le sien. */
  blind: boolean;
  expectedFg: number;
  outgoingCountFg: number;
  incomingCountFg: number | null;
  status: string;
  at: string;
  /** D79 : entrants absents successifs (la caisse a été confiée à l'entrant actuel). */
  absentNames: string[];
}

export interface ServiceCaps {
  /** Ouvrir la soirée (gérant, patron, ou serveur désigné en mission d'ouverture). */
  openNight: boolean;
  /** Ouvrir un poste à un comptoir (« ouvrir sa caisse »). */
  openShift: boolean;
  /** S32 : ouvrir une caisse provisoire (serveur désigné sous mission de vente). */
  openTill?: boolean;
  takeOrders: boolean;
  /** Travailler au comptoir : file, acceptation, remise, vente directe, encaissement, remises d'argent. */
  counter: boolean;
  supervise: boolean;
  configure: boolean;
  /** D50 : demander l'ajout à la facture d'un collègue (serveur). */
  shareTabs: boolean;
}

export interface ServiceSnapshot {
  stamp: string;
  serverTime: string;
  me: {
    memberId: string;
    name: string;
    role: Role | null;
    missions: string[];
    /** D78 : comptoirs couverts par la mission de caisse provisoire. */
    tillCounterIds?: string[];
  };
  caps: ServiceCaps;
  night: ServiceNight | null;
  myShift: { id: string; counterId: string } | null;
  counters: ServiceCounter[];
  areas: ServiceArea[];
  tables: ServiceTable[];
  catalog: CatalogItem[];
  /** D60 : favoris du comptoir (par comptoir), favoris personnels, produits fréquents (ventes réelles). */
  favorites?: {
    counter: Record<string, string[]>;
    mine: string[];
    frequent: Record<string, string[]>;
  };
  tabs: ServiceTab[];
  orders: ServiceOrder[];
  lines: ServiceLine[];
  cancelRequests: CancelRequestView[];
  tabShares: TabShareView[];
  rescueDeclarations: RescueDeclarationView[];
  transfers: TransferView[];
  /** Planche 08 : seulement pour le titulaire d'un comptoir. */
  counterStock?: CounterStock;
  /** Planche 09 : relèves de la soirée (responsables et titulaires). */
  handovers?: HandoverView[];
  payments: PaymentView[];
  /** Serveur : espèces détenues et à remettre (D33). */
  position: { heldFg: number; inTransitFg: number } | null;
  supervision: Supervision | null;
  /** Gérant à son comptoir : ventes du comptoir, espèces de sa caisse, reste à encaisser (maquette 091). */
  /** toCollectFg : reste à encaisser sur le servi ; reservedFg : accepté non remis (prévisionnel). */
  myCounter: { salesFg: number; drawerFg: number; toCollectFg: number; reservedFg: number } | null;
  /** Remboursements dus au client que MA caisse (celle qui a encaissé) verse elle-même (Pro, D86–D97). */
  refundsDue?: {
    id: string;
    amountFg: number;
    product: string;
    counterName: string;
    reason: string;
  }[];
  /** Équipe active (nom et rôle) : supervision et comptoir seulement. */
  staff: { memberId: string; name: string; role: Role }[];
  /** D34 : demandes d'accord reçues ou envoyées (24 h), et responsables habilités par droit. */
  approvals?: ApprovalView[];
  approvers?: Record<string, { memberId: string; name: string; role: Role }[]>;
}

/** Droits soumis à l'accord d'un responsable (D34). */
export const APPROVAL_KEYS = {
  's22.autoriser_une_consommation_offerte': 'Consommation offerte',
  's25.accorder_un_credit': 'Crédit client',
  's35.accorder_une_remise': 'Remise',
  's28.valider_un_rapprochement': 'Rapprochement d’écarts de stock',
  's44.examiner_les_ecarts_de_stock': 'Recomptage d’un écart de stock',
} as const;

export type ApprovalStatus = 'pending' | 'granted' | 'used' | 'refused' | 'cancelled' | 'expired';
export interface ApprovalView {
  id: string;
  permissionKey: string;
  requesterId: string;
  requesterName: string;
  approverId: string;
  approverName: string;
  targetOperationId: string;
  targetType: string;
  /** Contenu exact de l'opération à autoriser (montré au responsable avant décision). */
  targetPayload: Record<string, unknown>;
  amountFg: number | null;
  note: string | null;
  createdAt: string;
  expiresAt: string;
  status: ApprovalStatus;
  decidedAt: string | null;
  reason: string | null;
  /** Opération autorisée reçue par le serveur : résultat (appliquée ou refusée avec son code). */
  targetResult: { status: string; errorCode: string | null } | null;
  /** Ligne visée (annulation), lue côté serveur : nom et prix net figé, même hors de la soirée affichée. */
  targetLine?: { name: string; unitFg: number };
  /** Détail lisible calculé par le serveur (ex. rapprochement S28 : produit, quantités, emplacements). */
  targetSummary?: string[];
}

/** Tarif affiché pour une table : carré VIP > espace > tarif général (même ordre que le moteur, S34). */
export function displayPrice(
  item: CatalogItem,
  table: Pick<ServiceTable, 'areaId' | 'vipSectionId'> | null,
): number | null {
  const pick = (scope: PriceRule['scope'], id: string | null) =>
    item.prices.find((p) => p.scope === scope && p.scopeId === id)?.priceFg;
  return (
    (table?.vipSectionId ? pick('vip', table.vipSectionId) : undefined) ??
    (table ? pick('area', table.areaId) : undefined) ??
    pick('general', null) ??
    null
  );
}
