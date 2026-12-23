// Lot 3 · 3.1 : formules du cahier central (C1 à C4, FIN-01 à FIN-05). Fonctions pures, partagées par le serveur
// (rapports, contrôles) et l'appareil (affichage hors ligne). Montants FG entiers, quantités entières, volumes ml.
// Aucune imputation ici : un écart est un constat, examiné par une personne nommée (D18, D75).
import { expectedStock, stockVariance, type StockMovements } from './stock.ts';
import { fg, type Fg } from './money.ts';

// ---------- C2 / FIN-02 : caisse physique ----------

/** Mouvements d'espèces d'une caisse, par nature (D94 : fonds, réapprovisionnement, recettes, restitution distincts). */
export const DRAWER_IN = [
  'float', // fonds initial, sorti du coffre (D94)
  'float_refill', // réapprovisionnement en espèces
  'cash_sale', // espèces reçues pour des ventes (montant brut reçu)
  'credit_recovery', // recouvrement d'une créance antérieure (FIN-02, D86) : pas une vente
  'tip', // pourboire collecté (D90) : isolé, à remettre à son bénéficiaire
  'handover_in', // remise d'argent reçue (serveur, autre caisse, relève)
  'late_in', // espèces arrivées après comptage (D74, D77)
  'correction_in', // contre-passation d'une sortie (auteur et motif au journal)
] as const;
export const DRAWER_OUT = [
  'change', // monnaie rendue (si le brut reçu est compté à part)
  'refund', // remboursement en espèces versé au client
  'expense', // dépense payée
  'advance', // avance de frais (D95)
  'withdrawal', // retrait (patron, D23)
  'safe_deposit', // collecte au coffre
  'handover_out', // remise d'argent déclarée (en transit au nom de l'émetteur)
  'float_return', // restitution du fonds au coffre (D94)
  'tip_paid', // pourboire collecté remis à son bénéficiaire (D90)
  'correction_out', // contre-passation d'une entrée
] as const;
export type DrawerIn = (typeof DRAWER_IN)[number];
export type DrawerOut = (typeof DRAWER_OUT)[number];
export type DrawerFlowKind = DrawerIn | DrawerOut;

export interface DrawerFlow {
  readonly kind: DrawerFlowKind;
  readonly amountFg: Fg;
}

export interface DrawerReport {
  /** Attendu (C2) = entrées − sorties. */
  readonly expectedFg: Fg;
  readonly inFg: Fg;
  readonly outFg: Fg;
  /** Total par nature, toujours ≥ 0 (une nature absente vaut 0). */
  readonly byKind: Readonly<Record<DrawerFlowKind, Fg>>;
  /** Pourboires collectés encore dans la caisse (D90) : compris dans l'attendu, mais pas à la maison. */
  readonly tipsHeldFg: Fg;
  /** Compté, s'il existe ; écart = compté − attendu (FIN-02), jamais imputé ici. */
  readonly countedFg: Fg | null;
  readonly varianceFg: Fg | null;
}


export function drawerReport(flows: readonly DrawerFlow[], counted?: Fg | null): DrawerReport {
  const byKind = Object.fromEntries([...DRAWER_IN, ...DRAWER_OUT].map((k) => [k, 0])) as Record<
    DrawerFlowKind,
    number
  >;
  for (const f of flows) {
    const a = fg(f.amountFg);
    if (a < 0) throw new Error(`Mouvement de caisse négatif : ${f.kind}`);
    byKind[f.kind] += a;
  }
  const inFg = DRAWER_IN.reduce((s, k) => s + byKind[k], 0);
  const outFg = DRAWER_OUT.reduce((s, k) => s + byKind[k], 0);
  const expectedFg = fg(inFg - outFg);
  const has = counted !== undefined && counted !== null;
  return {
    expectedFg,
    inFg: fg(inFg),
    outFg: fg(outFg),
    byKind: byKind as Record<DrawerFlowKind, Fg>,
    tipsHeldFg: fg(Math.max(0, byKind.tip - byKind.tip_paid)),
    countedFg: has ? fg(counted) : null,
    varianceFg: has ? fg(counted - expectedFg) : null,
  };
}

/** Une sortie ne dépasse jamais le contenu de la caisse (doc 03 : 200 000 demandés sur 150 000 → refus). */
export function canDisburse(heldFg: Fg, amountFg: Fg): boolean {
  return fg(amountFg) > 0 && amountFg <= heldFg;
}

/** Natures d'entrée et de sortie pour l'affichage (libellés officiels). */
export const DRAWER_LABELS: Readonly<Record<DrawerFlowKind, string>> = {
  float: 'Fonds de caisse',
  float_refill: 'Réapprovisionnement',
  cash_sale: 'Espèces reçues (ventes)',
  credit_recovery: 'Recouvrements de créances',
  tip: 'Pourboires collectés',
  handover_in: 'Remises reçues',
  late_in: 'Arrivé après comptage',
  change: 'Monnaie rendue',
  refund: 'Remboursements',
  expense: 'Dépenses',
  advance: 'Avances de frais',
  withdrawal: 'Retraits',
  safe_deposit: 'Dépôts au coffre',
  handover_out: 'Remises déclarées',
  float_return: 'Restitution du fonds',
  tip_paid: 'Pourboires remis',
  correction_in: 'Contre-passations (entrées)',
  correction_out: 'Contre-passations (sorties)',
};

// ---------- C1 / FIN-01 : stock par emplacement ----------

export interface StockReport {
  readonly physical: number;
  readonly free: number;
  readonly counted: number | null;
  readonly variance: number | null;
  /** FIN-01 / S43 : le reste confirmé (compté) devient la base de la soirée suivante ; sinon l'attendu. */
  readonly carryForward: number;
}

export function stockReport(m: StockMovements, counted?: number | null): StockReport {
  const { physical, free } = expectedStock(m);
  const has = counted !== undefined && counted !== null;
  if (has && (!Number.isSafeInteger(counted) || counted < 0))
    throw new Error(`Comptage invalide : ${String(counted)}`);
  return {
    physical,
    free,
    counted: has ? counted : null,
    variance: has ? stockVariance(physical, counted) : null,
    carryForward: has ? counted : physical,
  };
}

/**
 * S33 : reprise d'un emplacement avant les nouveaux apports. L'écart de reprise (clôture d'hier − constat
 * d'aujourd'hui) reste sur l'ancienne soirée ; le physique d'aujourd'hui part du constaté (S43).
 */
export function carryOver(closedAt: number, foundAt: number, arrivals = 0) {
  for (const x of [closedAt, foundAt, arrivals])
    if (!Number.isSafeInteger(x) || x < 0) throw new Error(`Quantité invalide : ${String(x)}`);
  return {
    /** Écart isolé, imputé à personne, rattaché à la soirée précédente. */
    previousNightVariance: foundAt - closedAt,
    opening: foundAt,
    physical: foundAt + arrivals,
  };
}

// ---------- C3 / FIN-03, FIN-04 : consolidation ----------

export type Channel = 'cash' | 'mobile_money' | 'card' | 'bank';
export const CHANNELS: readonly Channel[] = ['cash', 'mobile_money', 'card', 'bank'];

/** Chiffres d'un comptoir pour une soirée (montants nets, ≥ 0). */
export interface CounterFigures {
  readonly counterId: string;
  /** Ventes nettes remises (après réductions, D89) : le chiffre d'affaires du comptoir. */
  readonly salesFg: Fg;
  /** Règlements confirmés imputés sur ces ventes, par canal. */
  readonly settled: Readonly<Partial<Record<Channel, Fg>>>;
  /** Crédits accordés ce soir (S25), impayés qualifiés (D83), reste à encaisser. */
  readonly creditFg: Fg;
  readonly unpaidFg: Fg;
  readonly outstandingFg: Fg;
  /** Recouvrements de créances antérieures (FIN-03 : jamais une nouvelle vente). */
  readonly recovered?: Readonly<Partial<Record<Channel, Fg>>>;
  /** Paiements déclarés, à vérifier (D87) : présentés à part, jamais comptés comme encaissés. */
  readonly toVerifyFg?: Fg;
  /** Consommations offertes et internes, au coût et en valeur commerciale (D89) : hors ventes. */
  readonly offeredCostFg?: Fg;
  readonly offeredValueFg?: Fg;
}

/** Mouvement interne (comptoir ↔ comptoir, caisse ↔ coffre) : éliminé de la consolidation (C3). */
export interface InternalMove {
  readonly from: string;
  readonly to: string;
  readonly amountFg: Fg;
}

export interface Consolidation {
  readonly salesFg: Fg;
  readonly settled: Readonly<Record<Channel, Fg>>;
  readonly settledFg: Fg;
  readonly recovered: Readonly<Record<Channel, Fg>>;
  readonly recoveredFg: Fg;
  readonly creditFg: Fg;
  readonly unpaidFg: Fg;
  readonly outstandingFg: Fg;
  readonly toVerifyFg: Fg;
  readonly offeredCostFg: Fg;
  readonly offeredValueFg: Fg;
  /** Entrées réelles de trésorerie de la soirée, par canal (règlements + recouvrements). */
  readonly receipts: Readonly<Record<Channel, Fg>>;
  /** S70 : seules les espèces alimentent la caisse physique. */
  readonly physicalCashFg: Fg;
  /** Mouvements internes éliminés (somme), pour mémoire. */
  readonly internalFg: Fg;
  /** Comptoirs dont ventes ≠ réglé + crédit + impayé + reste : écarts à présenter à part (jamais masqués). */
  readonly unbalanced: readonly { counterId: string; gapFg: Fg }[];
}

const zeros = (): Record<Channel, number> => ({ cash: 0, mobile_money: 0, card: 0, bank: 0 });

export function consolidate(
  counters: readonly CounterFigures[],
  internal: readonly InternalMove[] = [],
): Consolidation {
  const settled = zeros();
  const recovered = zeros();
  let sales = 0;
  let credit = 0;
  let unpaid = 0;
  let outstanding = 0;
  let toVerify = 0;
  let offeredCost = 0;
  let offeredValue = 0;
  const unbalanced: { counterId: string; gapFg: Fg }[] = [];
  for (const c of counters) {
    let paid = 0;
    for (const ch of CHANNELS) {
      const s = fg(c.settled[ch] ?? 0);
      const r = fg(c.recovered?.[ch] ?? 0);
      if (s < 0 || r < 0) throw new Error('Règlement négatif');
      settled[ch] += s;
      recovered[ch] += r;
      paid += s;
    }
    sales += fg(c.salesFg);
    credit += fg(c.creditFg);
    unpaid += fg(c.unpaidFg);
    outstanding += fg(c.outstandingFg);
    toVerify += fg(c.toVerifyFg ?? 0);
    offeredCost += fg(c.offeredCostFg ?? 0);
    offeredValue += fg(c.offeredValueFg ?? 0);
    const gap = c.salesFg - (paid + c.creditFg + c.unpaidFg + c.outstandingFg);
    if (gap !== 0) unbalanced.push({ counterId: c.counterId, gapFg: fg(gap) });
  }
  const receipts = zeros();
  for (const ch of CHANNELS) receipts[ch] = settled[ch] + recovered[ch];
  const total = (r: Record<Channel, number>) => fg(CHANNELS.reduce((s, ch) => s + r[ch], 0));
  return {
    salesFg: fg(sales),
    settled: settled as Record<Channel, Fg>,
    settledFg: total(settled),
    recovered: recovered as Record<Channel, Fg>,
    recoveredFg: total(recovered),
    creditFg: fg(credit),
    unpaidFg: fg(unpaid),
    outstandingFg: fg(outstanding),
    toVerifyFg: fg(toVerify),
    offeredCostFg: fg(offeredCost),
    offeredValueFg: fg(offeredValue),
    receipts: receipts as Record<Channel, Fg>,
    physicalCashFg: fg(receipts.cash),
    internalFg: fg(internal.reduce((s, m) => s + fg(m.amountFg), 0)),
    unbalanced,
  };
}

// ---------- C4 : traçabilité ----------

/** C4 : ce que porte chaque mouvement pour remonter du rapport à la ligne et à ses opérations. */
export interface MovementTrace {
  readonly id: string;
  readonly clubId: string;
  readonly nightId: string | null;
  readonly authorId: string;
  readonly occurredAt: string;
  readonly receivedAt: string;
  readonly sourceRef: string;
}

/** Champs C4 manquants (vide = traçable). */
export function missingTrace(t: Partial<MovementTrace>): string[] {
  const need: (keyof MovementTrace)[] = [
    'id',
    'clubId',
    'authorId',
    'occurredAt',
    'receivedAt',
    'sourceRef',
  ];
  return need.filter((k) => t[k] === undefined || t[k] === null || t[k] === '');
}
