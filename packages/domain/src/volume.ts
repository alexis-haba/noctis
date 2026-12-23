/** Volumes en millilitres entiers (S21). */
export class VolumeError extends Error {
  readonly code = 'VOLUME_INVALID';
}

export function ml(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new VolumeError(`Volume invalide : ${value}`);
  return value;
}

/** Reste théorique d'une bouteille ouverte après des doses servies (S21 : 750 − 5 × 30 = 600). */
export function theoreticalRemainder(
  initialMl: number,
  doses: readonly { doseMl: number; count: number }[],
): number {
  const used = doses.reduce((a, d) => a + ml(d.doseMl) * d.count, 0);
  const rest = ml(initialMl) - used;
  if (rest < 0)
    throw new VolumeError(`Doses servies (${used} ml) supérieures au volume (${initialMl} ml)`);
  return rest;
}

/** Écart de mesure (doc 03 : théorique 350, mesuré 320 → −30), signé ; positif = excédent. */
export function measureVariance(theoreticalMl: number, measuredMl: number, toleranceMl = 0) {
  const diff = ml(measuredMl) - ml(theoreticalMl);
  return { diffMl: diff, withinTolerance: Math.abs(diff) <= toleranceMl };
}

/**
 * D88 : prélèvement d'un volume sur les bouteilles entamées, les plus anciennes d'abord (les restes mesurés passent
 * avant toute nouvelle bouteille). Renvoie la part prise sur chaque bouteille et le manque éventuel.
 */
export function allocateFifo(
  bottles: readonly { id: string; ml: number }[],
  needMl: number,
): { allocations: { id: string; ml: number }[]; shortMl: number } {
  let rest = ml(needMl);
  const allocations: { id: string; ml: number }[] = [];
  for (const b of bottles) {
    if (rest === 0) break;
    const take = Math.min(ml(b.ml), rest);
    if (take > 0) {
      allocations.push({ id: b.id, ml: take });
      rest -= take;
    }
  }
  return { allocations, shortMl: rest };
}

/** Nombre de bouteilles neuves à ouvrir pour couvrir un manque (jamais de volume négatif). */
export function bottlesToOpen(shortMl: number, volumeMl: number): number {
  if (ml(volumeMl) === 0) throw new VolumeError('Volume de bouteille inconnu');
  return Math.ceil(ml(shortMl) / volumeMl);
}
