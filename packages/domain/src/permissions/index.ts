/**
 * Droits effectifs (D14) : rôle (matrice Permissions v1) + missions + ajustements individuels bornés.
 * Ce module ne fait qu'**évaluer** ; le serveur l'appelle pour l'API ET pour les opérations synchronisées.
 */
import matrix from './matrix.json' with { type: 'json' };

export type Role = 'owner' | 'partner' | 'head_manager' | 'manager' | 'waiter';
export type Plan = 'standard' | 'pro';
export type Cell = 'Oui' | 'Non' | 'Personnel' | 'Affecté' | 'Origine' | 'Sur accord' | 'Mission';

export interface MatrixRow {
  readonly key: string;
  readonly fiche: string;
  readonly domain: string;
  readonly action: string;
  readonly roles: Readonly<
    Record<'super_admin' | 'owner' | 'head_manager' | 'manager' | 'waiter', string>
  >;
  readonly plan: string;
  readonly conditions: string;
}

export const MATRIX: readonly MatrixRow[] = matrix;
const BY_KEY = new Map(MATRIX.map((r) => [r.key, r]));
export type PermissionKey = string;

/** Faits établis par le serveur avant la décision (jamais fournis par le client). */
export interface PermissionContext {
  readonly plan: Plan;
  /** « Personnel » : l'objet appartient à la personne (sa facture, ses espèces, sa commande). */
  readonly ownRecord?: boolean;
  /** « Affecté » : la personne tient le comptoir / poste concerné (ou le remplace officiellement). */
  readonly assigned?: boolean;
  /** « Origine » : la personne a pris la décision d'origine (a accepté la ligne) ou remplace officiellement ce gérant. */
  readonly origin?: boolean;
  /** « Mission » : une mission en cours couvre l'action. */
  readonly missionCovers?: boolean;
  /** Ajustements individuels en vigueur pour cette clé. */
  readonly adjustment?: 'grant' | 'restrict';
}

export type Decision =
  | { readonly allowed: true; readonly basis: string }
  | { readonly allowed: false; readonly reason: string };

export function cell(role: Role, key: PermissionKey): Cell {
  const row = BY_KEY.get(key);
  if (!row) throw new Error(`Permission inconnue : ${key}`);
  const col = role === 'partner' ? 'owner' : role;
  return row.roles[col] as Cell;
}

export function decide(role: Role, key: PermissionKey, ctx: PermissionContext): Decision {
  const row = BY_KEY.get(key);
  if (!row) return { allowed: false, reason: `Permission inconnue : ${key}` };
  if (row.plan === 'Pro' && ctx.plan !== 'pro')
    return { allowed: false, reason: 'Fonction réservée à la formule Pro' };
  if (ctx.adjustment === 'restrict')
    return { allowed: false, reason: 'Droit restreint pour cette personne' };
  const c = cell(role, key);
  // Associé : variante du patron, droits uniquement délégués explicitement (S02).
  if (role === 'partner') {
    if (c === 'Non')
      return { allowed: false, reason: 'Non autorisé pour le patron, donc pour un associé' };
    return ctx.adjustment === 'grant'
      ? { allowed: true, basis: 'délégation du patron' }
      : { allowed: false, reason: 'Droit non délégué à cet associé' };
  }
  switch (c) {
    case 'Oui':
      return { allowed: true, basis: 'rôle' };
    case 'Non':
      return { allowed: false, reason: 'Non autorisé pour ce rôle' };
    case 'Personnel':
      return ctx.ownRecord
        ? { allowed: true, basis: 'personnel' }
        : { allowed: false, reason: 'Limité à ses propres dossiers' };
    case 'Affecté':
      return ctx.assigned
        ? { allowed: true, basis: 'affectation' }
        : { allowed: false, reason: "Limité au comptoir qu'il tient" };
    case 'Origine':
      return ctx.origin
        ? { allowed: true, basis: "décideur d'origine" }
        : { allowed: false, reason: "Seul le gérant d'origine ou son remplaçant officiel décide" };
    case 'Mission':
      return ctx.missionCovers
        ? { allowed: true, basis: 'mission' }
        : { allowed: false, reason: 'Mission requise' };
    case 'Sur accord':
      return ctx.adjustment === 'grant'
        ? { allowed: true, basis: 'accord du patron' }
        : { allowed: false, reason: "Nécessite l'accord du patron" };
  }
}

/** D14 : un ajustement « grant » n'est possible que sur une case « Sur accord » (jamais au-delà du plafond du rôle). */
export function canGrantAdjustment(role: Role, key: PermissionKey): boolean {
  if (role === 'partner') return cell('owner', key) !== 'Non';
  return cell(role, key) === 'Sur accord';
}
