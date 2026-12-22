/**
 * D45 : QR découpé (le code de secours est calculé dans @noctis/domain).
 *
 * QR découpé : un contenu dense est réparti en 2 à 4 QR plus gros, lus l'un après l'autre, dans n'importe
 * quel ordre : `NXP:<rang>/<total>:<groupe>:<morceau>`.
 */
import { QR2_PREFIX, scannedText } from './compact.ts';
import { QR_PREFIX } from './protocol.ts';

// Code de secours : calcul partagé avec le serveur (packages/domain, D51).
export { normalizeRescue, operationRescueCode, RESCUE_ALPHABET, rescueCode } from '@noctis/domain';

// ---------------------------------------------------------------------------------------- QR découpé
export const PART_PREFIX = 'NXP:';
/**
 * Au-delà de ce poids (en octets équivalents du mode « octet »), le QR est découpé : lisibilité dans le noir,
 * écran fissuré, appareil photo modeste. Un QR `NX2:` est codé en mode alphanumérique (5,5 bits par
 * caractère) : à densité égale, il porte 8 / 5,5 fois plus de caractères.
 */
export const QR_SPLIT_ABOVE = 700;
const weight = (text: string) =>
  text.startsWith(QR2_PREFIX) ? Math.ceil((text.length * 5.5) / 8) : text.length;

/** Texte de QR → 1 à 4 morceaux. Une saisie courante reste un seul QR. */
export function splitQr(text: string, groupId: string, maxPart = 560): string[] {
  const w = weight(text);
  if (w <= QR_SPLIT_ABOVE) return [text];
  const total = Math.min(4, Math.ceil(w / maxPart));
  const size = Math.ceil(text.length / total);
  // Groupe en majuscules : un morceau de `NX2:` reste entièrement alphanumérique.
  const g = groupId
    .replace(/[^0-9a-f]/gi, '')
    .slice(-8)
    .toUpperCase();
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
    const t = scannedText(text);
    if (t.startsWith(QR_PREFIX) || t.startsWith(QR2_PREFIX)) return { done: t };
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
