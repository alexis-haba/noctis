/**
 * Montants en francs guinéens (FG) : toujours des entiers (CLAUDE.md, invariant 1).
 * En JavaScript, un entier « sûr » (|n| ≤ 2^53 − 1 ≈ 9 × 10^15 FG) ; en base, `bigint`.
 */
declare const FG: unique symbol;
export type Fg = number & { readonly [FG]: true };

export class MoneyError extends Error {
  readonly code = 'MONEY_INVALID';
}

/** Valide et marque un montant FG. Refuse flottants, NaN et valeurs hors plage sûre. */
export function fg(value: number | bigint | string): Fg {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(n)) throw new MoneyError(`Montant FG invalide : ${String(value)}`);
  return n as Fg;
}

export const ZERO = 0 as Fg;
export const add = (...xs: readonly Fg[]): Fg => fg(xs.reduce<number>((a, b) => a + b, 0));
export const sub = (a: Fg, b: Fg): Fg => fg(a - b);
export const neg = (a: Fg): Fg => fg(-(a as number));
export const sum = (xs: readonly Fg[]): Fg => add(...xs);
export const isPositive = (a: Fg) => a > 0;
export const min = (a: Fg, b: Fg): Fg => (a < b ? a : b);
export const max = (a: Fg, b: Fg): Fg => (a > b ? a : b);

/** Multiplication par une quantité entière (prix unitaire × quantité). */
export function times(unit: Fg, qty: number): Fg {
  if (!Number.isSafeInteger(qty)) throw new MoneyError(`Quantité invalide : ${qty}`);
  return fg(unit * qty);
}

const nf = new Intl.NumberFormat('fr-FR');
/** Affichage : « 1 300 000 FG ». */
export const formatFg = (a: Fg) => `${nf.format(a)} FG`;
