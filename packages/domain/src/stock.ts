/** Stock attendu d'un emplacement (cahier C1). Quantités entières, unité de stock. */
export interface StockMovements {
  readonly verifiedOpening: number;
  readonly receptionsAccepted?: number;
  readonly transfersIn?: number;
  readonly resaleableReturns?: number;
  readonly physicalExits?: number;
  readonly transfersOut?: number;
  readonly physicalLosses?: number;
  readonly reserved?: number;
  readonly blocked?: number;
}

export function expectedStock(m: StockMovements) {
  const n = (x: number | undefined) => {
    const v = x ?? 0;
    if (!Number.isSafeInteger(v) || v < 0) throw new Error(`Quantité invalide : ${v}`);
    return v;
  };
  const physical =
    n(m.verifiedOpening) +
    n(m.receptionsAccepted) +
    n(m.transfersIn) +
    n(m.resaleableReturns) -
    n(m.physicalExits) -
    n(m.transfersOut) -
    n(m.physicalLosses);
  const free = physical - n(m.reserved) - n(m.blocked);
  return { physical, free };
}

/** Écart constaté (S27/S28) : compté − attendu. Négatif = manquant, positif = excédent. Jamais imputé ici. */
export const stockVariance = (expected: number, counted: number) => counted - expected;
