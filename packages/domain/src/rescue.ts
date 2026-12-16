/**
 * D45 (précisé par D51) : code de secours `XXXX-XXXX` d'une saisie.
 *
 * Alphabet Crockford (ni I, ni L, ni O, ni U : aucune confusion avec 0 et 1) :
 * - 7 caractères = 35 bits de l'empreinte SHA-256 de l'IDENTITÉ de la saisie (club + UUIDv7 permanent, D12) ;
 * - 8ᵉ caractère = clé de contrôle Luhn mod 32 : toute faute sur un caractère est détectée, ainsi que presque
 *   toutes les inversions de deux caractères voisins.
 * Calculé à l'identique sur le téléphone et sur le serveur, quel que soit le format du QR (`NX1:` ou `NX2:`).
 * Le code n'est qu'une référence : il ne contient aucun secret et ne vaut jamais preuve (la preuve est la
 * saisie signée par l'appareil d'origine). Rapproché dans une portée étroite (soirée, nature, montant).
 */
export const RESCUE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const N = 32;

function luhnSum(values: readonly number[], first: 1 | 2): number {
  let factor: number = first;
  let sum = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    let addend = factor * (values[i] ?? 0);
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / N) + (addend % N);
    sum += addend;
  }
  return sum;
}

/** Code de secours d'un texte quelconque (empreinte SHA-256 → 7 symboles + clé). */
export async function rescueCode(text: string): Promise<string> {
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
  let bits = 0n;
  for (let i = 0; i < 5; i++) bits = (bits << 8n) | BigInt(digest[i] ?? 0);
  const values: number[] = [];
  for (let i = 0; i < 7; i++) values.push(Number((bits >> BigInt(35 - 5 * (i + 1))) & 31n));
  values.push((N - (luhnSum(values, 2) % N)) % N);
  const s = values.map((v) => RESCUE_ALPHABET[v]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Code de secours d'une saisie : ne dépend que de son identité, jamais de l'écriture du QR. */
export function operationRescueCode(clubId: string, operationId: string): Promise<string> {
  return rescueCode(`NXR1:${clubId.toLowerCase()}:${operationId.toLowerCase()}`);
}

/** Saisie au clavier : majuscules, tirets et espaces ignorés, O→0, I/L→1 (Crockford). */
export function normalizeRescue(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 8) return null;
  const values = Array.from({ length: s.length }, (_, i) => RESCUE_ALPHABET.indexOf(s.charAt(i)));
  if (values.some((v) => v < 0)) return null;
  if (luhnSum(values, 1) % N !== 0) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
