/** Temps métier : stockage UTC, date métier = date de la soirée en Africa/Conakry (invariant 9). */
export const BUSINESS_TIMEZONE = 'Africa/Conakry';

/**
 * Heure limite : une soirée ouverte avant cette heure locale appartient à la date de la veille
 * (ex. ouverture exceptionnelle à 01 h 00 après une soirée d'après-midi). Défaut : 06 h 00.
 */
export const DEFAULT_DAY_CUTOFF_HOUR = 6;

function localParts(instant: Date, timeZone = BUSINESS_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** Date métier (AAAA-MM-JJ) d'une soirée ouverte à `openedAt`. */
export function businessDateForOpening(
  openedAt: Date,
  cutoffHour = DEFAULT_DAY_CUTOFF_HOUR,
): string {
  const { date, hour } = localParts(openedAt);
  if (hour >= cutoffHour) return date;
  const prev = new Date(`${date}T12:00:00Z`);
  prev.setUTCDate(prev.getUTCDate() - 1);
  return prev.toISOString().slice(0, 10);
}

/**
 * Une opération est rattachée à la soirée **qu'elle désigne** (identifiant porté par l'opération),
 * jamais à l'heure de réception (D28 : soirée qui traverse minuit, opérations tardives).
 * Cette fonction ne sert qu'à l'affichage de l'heure locale.
 */
export const localTime = (instant: Date) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: BUSINESS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
  }).format(instant);
