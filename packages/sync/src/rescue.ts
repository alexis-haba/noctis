/**
 * D45 : code de secours et QR découpé.
 *
 * Code `XXXX-XXXX` (alphabet Crockford : ni I, ni L, ni O, ni U — aucune confusion avec 0 et 1) :
 * - 7 caractères = 35 bits de l'empreinte SHA-256 de la saisie SIGNÉE (texte du QR) ;
 * - 8ᵉ caractère = clé de contrôle Luhn mod 32 : toute faute sur un caractère est détectée, ainsi que presque
 *   toutes les inversions de deux caractères voisins.
 * Le code n'est qu'une référence : il ne contient aucun secret et ne vaut jamais preuve (la preuve est la
 * signature de l'appareil d'origine). Rapproché dans une portée étroite (appareil, soirée, nature, montant).
 *
 * QR découpé : un contenu dense est réparti en 2 à 4 QR plus gros, lus l'un après l'autre, dans n'importe
 * quel ordre : `NXP:<rang>/<total>:<groupe>:<morceau>`.
 */
import { QR_PREFIX } from './protocol.ts';

export const RESCUE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const N = 32;

function luhnCheck(values: readonly number[]): number {
  let factor = 2;
  let sum = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    let addend = factor * (values[i] ?? 0);
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / N) + (addend % N);
    sum += addend;
  }
  return (N - (sum % N)) % N;
}

function luhnValid(values: readonly number[]): boolean {
  let factor = 1;
  let sum = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    let addend = factor * (values[i] ?? 0);
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / N) + (addend % N);
    sum += addend;
  }
  return sum % N === 0;
}

/** Code de secours d'un texte de QR (saisie signée). */
export async function rescueCode(qrText: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(qrText)),
  );
  // 35 premiers bits → 7 symboles de 5 bits.
  let bits = 0n;
  for (let i = 0; i < 5; i++) bits = (bits << 8n) | BigInt(digest[i] ?? 0);
  const values: number[] = [];
  for (let i = 0; i < 7; i++) values.push(Number((bits >> BigInt(35 - 5 * (i + 1))) & 31n));
  values.push(luhnCheck(values));
  const s = values.map((v) => RESCUE_ALPHABET[v]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Saisie au clavier : majuscules, tirets et espaces ignorés, O→0, I/L→1 (Crockford). */
export function normalizeRescue(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 8) return null;
  // Saisie ASCII uniquement (alphabet Crockford) : découpage caractère par caractère.
  const values = Array.from({ length: s.length }, (_, i) => RESCUE_ALPHABET.indexOf(s.charAt(i)));
  if (values.some((v) => v < 0)) return null;
  if (!luhnValid(values)) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

// ---------------------------------------------------------------------------------------- QR découpé
export const PART_PREFIX = 'NXP:';
/** Au-delà, le QR est découpé (lisibilité dans le noir, écran fissuré, appareil photo modeste). */
export const QR_SPLIT_ABOVE = 700;

/** Texte de QR → 1 à 4 morceaux. Un contenu court reste un seul QR `NX1:`. */
export function splitQr(text: string, groupId: string, maxPart = 560): string[] {
  if (text.length <= QR_SPLIT_ABOVE) return [text];
  const total = Math.min(4, Math.ceil(text.length / maxPart));
  const size = Math.ceil(text.length / total);
  const g = groupId.replace(/[^0-9a-f]/gi, '').slice(-8);
  return Array.from(
    { length: total },
    (_, i) =>
      `${PART_PREFIX}${String(i + 1)}/${String(total)}:${g}:${text.slice(i * size, (i + 1) * size)}`,
  );
}

/** Assemble les morceaux lus (dans n'importe quel ordre) ; renvoie le texte complet quand tout est lu. */
export class QrAssembler {
  private group: string | null = null;
  private parts = new Map<number, string>();
  private total = 0;

  /** Texte lu → texte complet (`NX1:…`), ou progression, ou null si ce n'est pas un morceau. */
  push(text: string): { done: string } | { got: number; total: number } | null {
    const t = text.trim();
    if (t.startsWith(QR_PREFIX)) return { done: t };
    const m = /^NXP:([1-4])\/([1-4]):([0-9a-f]{1,8}):(.+)$/is.exec(t);
    if (!m) return null;
    const [, rank, total, group, chunk] = m;
    if (this.group !== group) {
      this.group = group ?? null;
      this.parts.clear();
    }
    this.total = Number(total);
    this.parts.set(Number(rank), chunk ?? '');
    if (this.parts.size < this.total) return { got: this.parts.size, total: this.total };
    const full = Array.from({ length: this.total }, (_, i) => this.parts.get(i + 1) ?? '').join('');
    this.parts.clear();
    this.group = null;
    return { done: full };
  }
}
