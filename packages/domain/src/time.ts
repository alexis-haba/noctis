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

/**
 * D42/D54 : fin prévue d'une soirée encore ouverte = heure limite (06 h) du lendemain de sa date métier.
 * Africa/Conakry est à UTC+0 toute l'année (sans heure d'été) : l'heure locale vaut l'heure UTC.
 */
export function expectedNightEnd(businessDate: string, cutoffHour = DEFAULT_DAY_CUTOFF_HOUR): Date {
  const d = new Date(`${businessDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(cutoffHour);
  return d;
}

/** Décalage (ms) d'un fuseau à un instant donné (Intl, sans dépendance). */
function zoneOffset(instant: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  const n = (k: string) => Number(parts[k]);
  const local = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return local - instant.getTime();
}

/** Heure « HH:MM » valide (00:00 à 23:59). */
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * D54 : fin prévisionnelle d'une soirée, dans le fuseau de l'établissement. Une heure du matin (avant midi)
 * tombe le lendemain de la date métier ; une heure de l'après-midi ou du soir, le jour même.
 */
export function plannedNightEnd(
  businessDate: string,
  hhmm = '06:00',
  timeZone: string = BUSINESS_TIMEZONE,
): Date {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const d = new Date(`${businessDate}T00:00:00Z`);
  if (h < 12) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(h, m);
  return new Date(d.getTime() - zoneOffset(d, timeZone));
}

/**
 * D42/D54 : échéance du travail hors ligne, recalculée à chaque contact avec le serveur. Elle est distincte
 * de la clôture métier : aucune soirée ne se ferme d'elle-même.
 * - Soirée en cours : fin de la soirée (fin de service, sinon fin prévue, jamais avant maintenant : une
 *   soirée qui se prolonge n'est pas interrompue, D22 ; chaque contact prolonge) + `afterNightHours` (D10 : 8 h).
 * - Sinon (ou si cette échéance est déjà passée) : dernier contact + `maxHours`.
 * Au-delà : lecture seule et envoi ; rien n'est supprimé (D21).
 */
export function offlineDeadline(
  now: number,
  night: { businessDate: string; serviceEndedAt: Date | null; plannedEndAt?: Date | null } | null,
  policy: { offlineMaxHours: number; offlineAfterNightHours: number },
): number {
  const H = 3_600_000;
  if (night) {
    const end =
      night.serviceEndedAt?.getTime() ??
      Math.max((night.plannedEndAt ?? expectedNightEnd(night.businessDate)).getTime(), now);
    const until = end + policy.offlineAfterNightHours * H;
    if (until > now) return until;
  }
  return now + policy.offlineMaxHours * H;
}
