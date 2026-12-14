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

/**
 * D33 : position d'un serveur pendant la soirée, par comptoir.
 * - encaissé : espèces confirmées à son nom, imputées sur des lignes du comptoir (le client a payé) ;
 * - remis (déclaré) : remises d'argent déclarées vers une caisse du comptoir ;
 * - en transit : déclarées mais pas encore comptées par le gérant (toujours au nom du serveur) ;
 * - reste à remettre : encaissé − déclaré ;
 * - écart : compté − déclaré sur les remises reçues ; il est examiné au nom du serveur et ne rétablit
 *   jamais une dette du client.
 */
export interface HandoverInput {
  readonly counterId: string;
  readonly declared: Fg;
  /** Montant compté par le gérant ; absent tant que la remise est en transit. */
  readonly received?: Fg;
}

export interface CounterPosition {
  readonly counterId: string;
  readonly collected: Fg;
  readonly declared: Fg;
  readonly inTransit: Fg;
  readonly received: Fg;
  readonly variance: Fg;
  readonly toHandOver: Fg;
}

export interface WaiterPosition {
  readonly counters: readonly CounterPosition[];
  /** Espèces encore dans la main du serveur (tous comptoirs). */
  readonly held: Fg;
  readonly inTransit: Fg;
}

export function waiterPosition(
  collected: readonly { readonly counterId: string; readonly amount: Fg }[],
  handovers: readonly HandoverInput[],
): WaiterPosition {
  const ids = [...new Set([...collected, ...handovers].map((x) => x.counterId))].sort();
  const counters = ids.map((counterId): CounterPosition => {
    const c = sum(collected.filter((x) => x.counterId === counterId).map((x) => x.amount));
    const hs = handovers.filter((h) => h.counterId === counterId);
    const declared = sum(hs.map((h) => h.declared));
    const done = hs.filter((h) => h.received !== undefined);
    const received = sum(done.map((h) => h.received ?? fg(0)));
    return {
      counterId,
      collected: c,
      declared,
      inTransit: sum(hs.filter((h) => h.received === undefined).map((h) => h.declared)),
      received,
      variance: sub(received, sum(done.map((h) => h.declared))),
      toHandOver: sub(c, declared),
    };
  });
  return {
    counters,
    held: sum(counters.map((c) => c.toHandOver)),
    inTransit: sum(counters.map((c) => c.inTransit)),
  };
}
