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

/**
 * Compléments décidés au registre (qui prime sur la matrice v1) : une ligne par décision, préfixée par son
 * numéro (Dxx). La matrice importée (matrix.json) reste intacte.
 */
export const SUPPLEMENT: readonly MatrixRow[] = [
  {
    key: 'd36.consulter_les_droits_d_un_membre',
    fiche: 'D36',
    domain: 'Équipe',
    action: "Consulter les droits effectifs d'un membre",
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Affecté',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions:
      'Chacun consulte les siens. Associé : sur délégation expresse du patron. Gérant principal : en lecture seule, pour son équipe (serveurs et gérants).',
  },
  {
    key: 'e012.ecrire_un_memo_de_soiree',
    fiche: 'D41',
    domain: 'Soirée',
    action: 'Écrire une consigne de soirée (ancien mémo, D41)',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Oui',
      waiter: 'Oui',
    },
    plan: 'Toutes',
    conditions:
      'D41 : consigne simple, visible par l’équipe. Aucune incidence sur l’argent ni le stock.',
  },
  {
    key: 'd41.ecrire_une_consigne_prioritaire',
    fiche: 'D41',
    domain: 'Soirée',
    action: 'Écrire une consigne prioritaire',
    roles: { super_admin: 'Non', owner: 'Oui', head_manager: 'Oui', manager: 'Oui', waiter: 'Non' },
    plan: 'Toutes',
    conditions: 'D41 : affichée en tête de l’accueil de chaque membre pendant la soirée.',
  },
  ...(
    [
      ['d41.suivre_les_accuses_de_lecture', 'Suivre les accusés de lecture des consignes'],
      ['d41.cibler_une_consigne', 'Cibler une consigne (équipe, comptoir, personne)'],
      ['d41.programmer_une_consigne', 'Programmer une consigne'],
      ['d41.joindre_une_piece_a_une_consigne', 'Joindre une pièce à une consigne'],
    ] as const
  ).map(([key, action]): MatrixRow => ({
    key,
    fiche: 'D41',
    domain: 'Soirée',
    action,
    roles: { super_admin: 'Non', owner: 'Oui', head_manager: 'Oui', manager: 'Oui', waiter: 'Non' },
    plan: 'Pro',
    conditions: 'D41 : fonction Pro, prévue dans les entitlements, développée plus tard.',
  })),
  {
    key: 'd46.configurer_les_espaces_et_les_tables',
    fiche: 'D46',
    domain: 'Service',
    action: 'Configurer les espaces et les tables (ordinaires et VIP)',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions:
      'D46 : créer, renommer, ordonner, activer ou désactiver un espace ou une table. Rien n’est supprimé ; une table qui porte une facture ouverte ne se désactive pas.',
  },
  {
    key: 'd68.gerer_le_catalogue',
    fiche: 'D68',
    domain: 'Service',
    action: 'Gérer le catalogue (produits, formats, bibliothèque, photos, mises à jour)',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Sur accord',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions:
      'D68 : patron et gérant principal ; gérant seulement sur délégation explicite. Les prix restent régis par S34.',
  },
  {
    key: 'd68.proposer_une_photo',
    fiche: 'D68',
    domain: 'Service',
    action: 'Proposer une photo de produit',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Oui',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions: 'D68 : la photo d’un gérant attend la validation d’un gestionnaire du catalogue.',
  },
  {
    key: 'd68.proposer_au_catalogue_central',
    fiche: 'D68',
    domain: 'Service',
    action: 'Proposer un produit au catalogue central NOCTIS',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Sur accord',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions:
      'D68 : volontaire, modéré par le Super Admin ; jamais de prix, de coût, de stock ni de vente.',
  },
  {
    key: 'd68.rechercher_par_code_barres',
    fiche: 'D68',
    domain: 'Service',
    action: 'Rechercher un produit par code-barres',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Sur accord',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions: 'D68 : préremplissage, confirmation humaine obligatoire.',
  },
  {
    key: 'd68.suggestions_de_photos_externes',
    fiche: 'D68',
    domain: 'Service',
    action: 'Suggestions de photos depuis des sources externes autorisées',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Sur accord',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions:
      'D68 : sources activées par le Super Admin (licence, liste blanche) ; confirmation humaine.',
  },
  {
    key: 'd101.gerer_les_fournisseurs',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Créer ou modifier un fournisseur',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Affecté',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions:
      'Répertoire propre à l’établissement ; doublons signalés ; désactivation sans perte d’historique.',
  },
  {
    key: 'd101.consulter_les_couts_d_achat',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Consulter les coûts d’achat et les dettes fournisseurs',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Affecté',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions: 'Jamais visibles du serveur ni de la vue client.',
  },
  {
    key: 'd101.enregistrer_une_facture_fournisseur',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Enregistrer une facture ou un justificatif fournisseur',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Affecté',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions: 'Une facture tardive ne crée aucune seconde entrée en stock.',
  },
  {
    key: 'd101.regler_un_fournisseur',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Payer un fournisseur',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Sur accord',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions:
      'D101 : remplace s57.regler_une_dette_fournisseur (Pro) ; auteur, provenance, date et justificatif.',
  },
  {
    key: 'd101.regulariser_une_facture_fournisseur',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Régulariser, mettre en litige ou annuler une facture fournisseur',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Sur accord',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions: 'Jamais de réduction de dette sans justificatif ni décision nommée.',
  },
  {
    key: 'd101.valider_un_achat_au_dela_du_plafond',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Valider un achat au-delà du plafond',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Non',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Toutes',
    conditions: 'Plafond fixé dans les règles de gestion (D100).',
  },
  {
    key: 'd101.catalogue_fournisseur',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Utiliser le catalogue par fournisseur (prix, préremplissage, duplication)',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Affecté',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions: 'Lot 7.7.',
  },
  {
    key: 'd101.lire_une_facture_automatiquement',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Lire une facture automatiquement (OCR)',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Affecté',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions: 'Lot 7.7 ; confirmation humaine obligatoire, aucun mouvement avant.',
  },
  {
    key: 'd101.gerer_les_avoirs_fournisseur',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Gérer réclamations, remplacements et avoirs fournisseur',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Sur accord',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions: 'Lot 7.7.',
  },
  {
    key: 'd101.analyser_les_achats',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Analyser les achats et les fournisseurs',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions: 'Lot 7.7.',
  },
  {
    key: 'd101.reapprovisionnement_assiste',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Préparer un réapprovisionnement assisté',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Oui',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions: 'Lot 7.7 ; aucune commande externe sans validation humaine.',
  },
  {
    key: 'd101.echeancier_fournisseur',
    fiche: 'D101',
    domain: 'Stock',
    action: 'Gérer les échéanciers fournisseurs',
    roles: {
      super_admin: 'Non',
      owner: 'Oui',
      head_manager: 'Sur accord',
      manager: 'Non',
      waiter: 'Non',
    },
    plan: 'Pro',
    conditions: 'Lot 7.7.',
  },
];

export const MATRIX: readonly MatrixRow[] = [...matrix, ...SUPPLEMENT];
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

// ---------------------------------------------------------------------------------------------
// Missions (D14, D32) et diagnostic des droits effectifs (étape 0.10).

export type MissionKind =
  | 'opening'
  | 'provisional_till'
  | 'replacement'
  | 'ticket_sale'
  | 'ticket_control'
  | 'storeroom'
  | 'payment_validator'
  | 'head_manager_replacement';

/**
 * Missions qui donnent un droit absent de la colonne du rôle. D32 : le remplaçant du gérant principal, désigné
 * par le patron parmi les gérants, consolide et clôture LA soirée de sa mission, et rien d'autre.
 */
export const MISSION_GRANTS: Readonly<
  Partial<
    Record<MissionKind, { readonly roles: readonly Role[]; readonly keys: readonly string[] }>
  >
> = {
  head_manager_replacement: {
    roles: ['manager', 'head_manager'],
    keys: ['s41.consolider_et_verrouiller_la_soiree'],
  },
};

export interface EffectiveContext extends PermissionContext {
  /** Missions en cours pour la personne, déjà filtrées par le serveur (date, soirée, comptoir). */
  readonly missions?: readonly MissionKind[];
}

/** Décision unique, utilisée par l'API et par l'application des opérations synchronisées. */
export function decideEffective(role: Role, key: PermissionKey, ctx: EffectiveContext): Decision {
  const d = decide(role, key, ctx);
  if (d.allowed) return d;
  const row = BY_KEY.get(key);
  if (!row || (row.plan === 'Pro' && ctx.plan !== 'pro') || ctx.adjustment === 'restrict') return d;
  for (const m of ctx.missions ?? []) {
    const g = MISSION_GRANTS[m];
    if (g?.keys.includes(key) && g.roles.includes(role))
      return { allowed: true, basis: `mission ${MISSION_LABELS[m]}` };
  }
  return d;
}

export const MISSION_LABELS: Readonly<Record<MissionKind, string>> = {
  opening: "d'ouverture",
  provisional_till: 'de caisse provisoire',
  replacement: 'de remplacement',
  ticket_sale: 'de vente de tickets',
  ticket_control: 'de contrôle des entrées',
  storeroom: 'de magasin',
  payment_validator: 'de validation des paiements',
  head_manager_replacement: 'de remplacement du gérant principal',
};

export type ExplainStatus = 'allowed' | 'conditional' | 'denied';
export interface Explanation {
  readonly key: string;
  readonly fiche: string;
  readonly domain: string;
  readonly action: string;
  readonly cell: Cell;
  readonly status: ExplainStatus;
  /** Origine du droit ou du refus, en français. */
  readonly origin: string;
}

const CONDITION: Partial<Record<Cell, string>> = {
  Personnel: 'sur ses propres dossiers',
  Affecté: "sur le comptoir ou l'emplacement qui lui est affecté",
  Origine: "sur les décisions qu'il a prises (ou en remplacement officiel)",
  Mission: 'pendant une mission qui couvre cette action',
};

/** Diagnostic pour le patron : droit effectif de la personne sur chaque action, et son origine. */
export function explain(
  role: Role,
  key: PermissionKey,
  ctx: Omit<EffectiveContext, 'ownRecord' | 'assigned' | 'origin' | 'missionCovers'>,
): Explanation {
  const row = BY_KEY.get(key);
  if (!row) throw new Error(`Permission inconnue : ${key}`);
  const c = cell(role, key);
  const base = { key, fiche: row.fiche, domain: row.domain, action: row.action, cell: c };
  if (row.plan === 'Pro' && ctx.plan !== 'pro')
    return { ...base, status: 'denied', origin: 'formule Standard (fonction Pro)' };
  if (ctx.adjustment === 'restrict')
    return { ...base, status: 'denied', origin: 'restriction individuelle' };
  const viaMission = decideEffective(role, key, { ...ctx, ownRecord: false, assigned: false });
  if (viaMission.allowed && viaMission.basis.startsWith('mission'))
    return { ...base, status: 'allowed', origin: viaMission.basis };
  if (role === 'partner')
    return c !== 'Non' && ctx.adjustment === 'grant'
      ? { ...base, status: 'allowed', origin: 'délégation du patron' }
      : { ...base, status: 'denied', origin: c === 'Non' ? 'rôle' : 'non délégué' };
  switch (c) {
    case 'Oui':
      return { ...base, status: 'allowed', origin: 'rôle' };
    case 'Non':
      return { ...base, status: 'denied', origin: 'rôle' };
    case 'Sur accord':
      return ctx.adjustment === 'grant'
        ? { ...base, status: 'allowed', origin: 'accord du patron' }
        : { ...base, status: 'denied', origin: "en attente de l'accord du patron" };
    default:
      return { ...base, status: 'conditional', origin: `rôle, ${CONDITION[c] ?? ''}`.trim() };
  }
}
