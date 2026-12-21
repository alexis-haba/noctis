// Réveil des appareils : une saisie appliquée par cette instance de l'API réveille aussitôt les attentes
// longues de son établissement (/club/service/wait). L'interrogation de la base reste le secours, pour les
// écritures faites par une autre instance.
const waiting = new Map<string, Set<() => void>>();

/** Réveille toutes les attentes en cours de l'établissement. */
export function wakeClub(clubId: string): void {
  const set = waiting.get(clubId);
  if (!set) return;
  waiting.delete(clubId);
  for (const done of set) done();
}

/** Attend un réveil de l'établissement, au plus `ms` millisecondes. */
export function nextWake(clubId: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    let set = waiting.get(clubId);
    if (!set) waiting.set(clubId, (set = new Set()));
    const own = set;
    const done = () => {
      clearTimeout(timer);
      own.delete(done);
      if (own.size === 0 && waiting.get(clubId) === own) waiting.delete(clubId);
      resolve();
    };
    const timer = setTimeout(done, ms);
    own.add(done);
  });
}
