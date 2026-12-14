import { fg, MoneyError, type Fg } from './money.ts';

/**
 * Répartit `total` selon des poids entiers positifs, en entiers, **sans jamais perdre ni créer un franc**
 * (S16 : « les arrondis doivent préserver le total »). Méthode du plus fort reste ; à égalité,
 * l'ordre d'origine départage (résultat déterministe).
 */
export function allocate(total: Fg, weights: readonly number[]): Fg[] {
  if (weights.length === 0) throw new MoneyError('Aucune part');
  if (weights.some((w) => !Number.isSafeInteger(w) || w < 0))
    throw new MoneyError('Poids invalides');
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW === 0) throw new MoneyError('Somme des poids nulle');
  const sign = total < 0 ? -1n : 1n;
  const t = BigInt(total) * sign;
  const W = BigInt(sumW);
  const base = weights.map((w) => (t * BigInt(w)) / W);
  const rest = weights.map((w, i) => ({ i, r: (t * BigInt(w)) % W }));
  let left = t - base.reduce((a, b) => a + b, 0n);
  rest.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (const { i } of rest) {
    if (left === 0n) break;
    if (weights[i] === 0) continue;
    base[i] = (base[i] ?? 0n) + 1n;
    left--;
  }
  return base.map((b) => fg(b * sign));
}

/** Parts égales (le reste va aux premières parts). */
export const splitEqual = (total: Fg, parts: number): Fg[] =>
  allocate(
    total,
    Array.from({ length: parts }, () => 1),
  );
