import { fg, sub, sum, type Fg } from './money.ts';

/** Caisse physique attendue (cahier C2). Montants bruts reçus ; la monnaie rendue est déduite à part. */
export interface CashMovements {
  readonly openingFloat: Fg;
  readonly cashReceived?: readonly Fg[];
  readonly fundsIn?: readonly Fg[];
  readonly changeGiven?: readonly Fg[];
  readonly refunds?: readonly Fg[];
  readonly disbursed?: readonly Fg[]; // dépenses, avances, transferts sortis (coffre…)
}

export function expectedCash(m: CashMovements): Fg {
  const s = (xs?: readonly Fg[]) => sum(xs ?? []);
  return fg(
    m.openingFloat +
      s(m.cashReceived) +
      s(m.fundsIn) -
      s(m.changeGiven) -
      s(m.refunds) -
      s(m.disbursed),
  );
}

/** Écart = compté − attendu (FIN-02 : 720 000 − 730 000 = −10 000), sans imputation. */
export const cashVariance = (expected: Fg, counted: Fg): Fg => sub(counted, expected);
