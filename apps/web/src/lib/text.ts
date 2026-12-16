// Formulations de l'interface : salutation selon l'heure locale, prénom réel, accords au pluriel.

/** Nom affiché sans la mention des données fictives (D31). */
export const plainName = (name: string) => name.replace(/\s*\(fictif\)\s*/g, ' ').trim();

/** Prénom réel : premier mot du nom affiché. */
export const firstName = (name: string) => plainName(name).split(/\s+/)[0] ?? '';

/** « Bonjour » de 5 h à 17 h 59, « Bonsoir » ensuite (heure de l'appareil). */
export function greeting(now: Date = new Date()): 'Bonjour' | 'Bonsoir' {
  const h = now.getHours();
  return h >= 5 && h < 18 ? 'Bonjour' : 'Bonsoir';
}

/**
 * Nombre et nom accordés, à la française (0 et 1 au singulier) : count(2, 'table occupée',
 * 'tables occupées') → « 2 tables occupées ». `none` remplace « 0 … » (« Aucune facture »).
 */
export function count(n: number, one: string, many: string, none?: string): string {
  if (n === 0 && none) return none;
  return `${String(n)} ${n > 1 ? many : one}`;
}
