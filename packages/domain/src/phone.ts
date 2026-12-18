/**
 * Numéros de téléphone internationaux (D48). Règles partagées par tous les formulaires NOCTIS :
 * - la saisie libre (frappe, collage, remplissage automatique) est séparée en pays + numéro national ;
 * - un indicatif international (+, 00, 011 depuis l'Amérique du Nord) change le pays s'il est sans ambiguïté ;
 * - le numéro est enregistré une seule fois, au format E.164 (+224600000004) ;
 * - la validation suit les plans de numérotation mobiles de chaque pays (métadonnées libphonenumber,
 *   embarquées : tout fonctionne hors ligne).
 * Les zéros significatifs (Italie, Côte d'Ivoire…) sont conservés : seuls les préfixes nationaux de
 * numérotation sont retirés au passage en E.164, selon les règles du pays.
 */
import {
  AsYouType,
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  validatePhoneNumberLength,
  type CountryCode,
} from 'libphonenumber-js/mobile';

export type { CountryCode };

export interface PhoneValue {
  country: CountryCode;
  /** Chiffres nationaux tels que saisis (préfixe national éventuel compris). */
  national: string;
}

/** Guinée par défaut à la première utilisation (D48). */
export const DEFAULT_COUNTRY: CountryCode = 'GN';
/** Pays proposés en tête de liste : Guinée, voisins et diaspora fréquente. */
export const PRIORITY_COUNTRIES: readonly CountryCode[] = [
  'GN',
  'SN',
  'ML',
  'CI',
  'SL',
  'LR',
  'GW',
  'FR',
  'BE',
  'US',
  'CA',
  'GB',
];
/** Pays principal d'un indicatif partagé, quand le numéro ne permet pas de trancher. */
const MAIN: Record<string, CountryCode> = {
  '1': 'US',
  '7': 'RU',
  '44': 'GB',
  '47': 'NO',
  '39': 'IT',
  '61': 'AU',
  '212': 'MA',
  '262': 'RE',
  '290': 'SH',
  '358': 'FI',
  '590': 'GP',
  '599': 'CW',
};
const MAX_DIGITS = 17;

export const allCountries = (): CountryCode[] => getCountries();
export const callingCode = (c: CountryCode): string => getCountryCallingCode(c);
export const countriesForCode = (code: string): CountryCode[] =>
  getCountries().filter((c) => getCountryCallingCode(c) === code);

function pickCountry(code: string, found: CountryCode | undefined, current: CountryCode) {
  const list = countriesForCode(code);
  if (list.length === 1 && list[0]) return list[0];
  if (found) return found;
  if (list.includes(current)) return current;
  return MAIN[code] ?? list[0] ?? current;
}

/**
 * Sépare une saisie libre. Renvoie `null` tant qu'un indicatif international est commencé mais pas
 * encore reconnu (« + », « +2 ») : le champ garde alors le texte tel quel.
 */
export function splitPhone(raw: string, current: CountryCode): PhoneValue | null {
  const text = raw.trim();
  const digits = text.replace(/\D/g, '').slice(0, MAX_DIGITS + 4);
  const nanp = callingCode(current) === '1';
  let rest: string | null = null;
  // « + » avant le premier chiffre, même entouré de parenthèses ou d'espaces : « (+224) 600… ».
  if (/^[^\d]*\+/.test(text)) rest = digits;
  else if (digits.startsWith('00')) rest = digits.slice(2);
  else if (nanp && digits.startsWith('011')) rest = digits.slice(3);
  if (rest !== null) {
    const typer = new AsYouType();
    typer.input(`+${rest}`);
    const code = typer.getCallingCode();
    if (!code) return null;
    const country = pickCountry(code, typer.getCountry(), current);
    return { country, national: rest.slice(code.length).slice(0, MAX_DIGITS) };
  }
  // Indicatif collé sans « + » (224600000004) : retiré si le numéro n'a la bonne longueur que sans lui.
  const cc = callingCode(current);
  if (
    digits.startsWith(cc) &&
    parsePhoneNumberFromString(digits, current)?.nationalNumber === digits.slice(cc.length)
  )
    return { country: current, national: digits.slice(cc.length) };
  return { country: current, national: digits.slice(0, MAX_DIGITS) };
}

/**
 * Affichage progressif selon le pays (« 600 00 00 04 », « 06 12 34 56 78 »).
 * Un numéro complet collé depuis un E.164 n'a pas le préfixe national : on le reformate
 * avec le plan du pays pour qu'il reste lisible, sans jamais réafficher l'indicatif.
 */
export function formatNational(v: PhoneValue): string {
  if (!v.national) return '';
  const complete = parsePhoneNumberFromString(v.national, v.country);
  if (complete?.isValid()) return complete.formatNational();
  return new AsYouType(v.country).input(v.national);
}

export type PhoneCheck = 'empty' | 'too_short' | 'too_long' | 'invalid' | 'ok';
export function checkPhone(v: PhoneValue): PhoneCheck {
  if (!v.national) return 'empty';
  const len = validatePhoneNumberLength(v.national, v.country);
  if (len === 'TOO_SHORT' || len === 'NOT_A_NUMBER') return 'too_short';
  if (len === 'TOO_LONG') return 'too_long';
  const p = parsePhoneNumberFromString(v.national, v.country);
  return p?.isValid() ? 'ok' : 'invalid';
}

/** Format d'enregistrement unique : E.164, seulement pour un numéro valide. */
export function toE164(v: PhoneValue): string | null {
  if (checkPhone(v) !== 'ok') return null;
  return parsePhoneNumberFromString(v.national, v.country)?.number ?? null;
}

/** Relecture d'un numéro enregistré (dernier numéro utilisé, fiche d'un membre). */
export function fromE164(e164: string, fallback: CountryCode = DEFAULT_COUNTRY): PhoneValue {
  const split = splitPhone(e164.startsWith('+') ? e164 : `+${e164}`, fallback);
  return split ?? { country: fallback, national: '' };
}

/** Message d'erreur en français, au vocabulaire officiel. */
export function phoneMessage(c: PhoneCheck, countryName: string): string | null {
  switch (c) {
    case 'ok':
      return null;
    case 'empty':
      return 'Saisissez votre numéro de téléphone.';
    case 'too_short':
      return `Numéro incomplet pour ${countryName}.`;
    case 'too_long':
      return `Numéro trop long pour ${countryName}.`;
    case 'invalid':
      return `Ce numéro n’est pas un numéro mobile valide pour ${countryName}.`;
  }
}
