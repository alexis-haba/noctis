import { fg, type Fg } from './money.ts';

/**
 * Coût moyen pondéré (D17, S56) conservé sous forme exacte : quantité totale + valeur totale.
 * Le coût d'une sortie est la part entière de la valeur ; la dernière unité emporte le reste,
 * donc la somme des coûts sortis égale toujours la valeur entrée (aucun franc perdu).
 */
export interface CostState {
  readonly qty: number;
  readonly valueFg: Fg;
}

export const EMPTY_COST: CostState = { qty: 0, valueFg: fg(0) };

export function receive(state: CostState, qty: number, valueFg: Fg): CostState {
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Quantité reçue invalide');
  if (valueFg < 0) throw new Error('Valeur reçue négative');
  return { qty: state.qty + qty, valueFg: fg(state.valueFg + valueFg) };
}

export function exit(state: CostState, qty: number): { costFg: Fg; state: CostState } {
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Quantité sortie invalide');
  if (qty > state.qty) throw new Error('Sortie supérieure au stock valorisé');
  const cost =
    qty === state.qty
      ? BigInt(state.valueFg)
      : (BigInt(state.valueFg) * BigInt(qty)) / BigInt(state.qty);
  const costFg = fg(cost);
  return { costFg, state: { qty: state.qty - qty, valueFg: fg(state.valueFg - costFg) } };
}

/** Coût moyen unitaire affiché (arrondi à l'entier inférieur) — affichage uniquement. */
export const unitCost = (s: CostState): Fg => fg(s.qty === 0 ? 0 : Math.floor(s.valueFg / s.qty));
