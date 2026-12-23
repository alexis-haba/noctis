// D100 : règles de gestion configurables par le patron, avec valeurs recommandées.
// Hiérarchie : établissement → espace → comptoir → emplacement de stock ; un niveau hérite tant qu'il n'est pas
// personnalisé. Les invariants (montants, registre, droits, formule) ne sont jamais des règles configurables.

export type RuleScope = 'club' | 'area' | 'counter' | 'location';
export type RuleValue = string | number | boolean;

export type RuleType =
  | { kind: 'enum'; options: readonly { value: string; label: string; help: string }[] }
  | { kind: 'bool' }
  | { kind: 'int'; min: number; max: number; unit: string };

export interface RuleDef {
  key: string;
  domain: 'stock' | 'supply';
  label: string;
  /** Explication simple. */
  help: string;
  /** Conséquences d'un changement. */
  consequences: string;
  recommended: RuleValue;
  type: RuleType;
  scopes: readonly RuleScope[];
  /** Immédiat, ou à la prochaine soirée (une soirée ouverte garde ses règles, D22). */
  effect: 'immediate' | 'next_night';
}

const ALL: readonly RuleScope[] = ['club', 'area', 'counter', 'location'];

export const RULES: readonly RuleDef[] = [
  {
    key: 'stock.takeover.mode',
    domain: 'stock',
    label: 'Reprise du stock',
    help: 'Comment un responsable prend en charge le stock d’un comptoir ou d’un frigo au début de son service.',
    consequences:
      'Plus le contrôle est strict, plus la prise en charge est longue, mais plus les écarts sont rattachés à la bonne personne.',
    recommended: 'smart',
    type: {
      kind: 'enum',
      options: [
        {
          value: 'auto',
          label: 'Reprise automatique',
          help: 'Le dernier comptage de clôture est repris ; le responsable confirme ou signale une différence.',
        },
        {
          value: 'smart',
          label: 'Reprise intelligente',
          help: 'NOCTIS demande un contrôle seulement quand la situation l’exige, produit par produit si possible.',
        },
        {
          value: 'strict',
          label: 'Contrôle strict',
          help: 'Comptage à l’aveugle à chaque prise en charge ; ni vente ni approvisionnement avant validation.',
        },
      ],
    },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.takeover.recount_on_holder_change',
    domain: 'stock',
    label: 'Recompter quand le responsable change',
    help: 'Reprise intelligente : un nouveau responsable recompte à l’aveugle le stock de l’emplacement.',
    consequences:
      'Désactivé, le nouveau responsable reprend sans compter : un manquant ne pourra pas être situé.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.takeover.check_unresolved_variances',
    domain: 'stock',
    label: 'Contrôler les produits en écart',
    help: 'Reprise intelligente : les produits dont un écart n’est pas encore examiné sont recomptés.',
    consequences: 'Désactivé, un écart en cours peut s’aggraver sans être revu.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.takeover.check_closure_movements',
    domain: 'stock',
    label: 'Contrôler les mouvements pendant la fermeture',
    help: 'Reprise intelligente : un produit entré ou sorti depuis le dernier comptage est recompté.',
    consequences: 'Désactivé, un mouvement de nuit n’est pas vérifié à la reprise.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.takeover.full_recount_after_incident',
    domain: 'stock',
    label: 'Recompter tout après un incident',
    help: 'Reprise intelligente : un frigo signalé ouvert pendant la fermeture est entièrement recompté.',
    consequences: 'Désactivé, seul un contrôle ciblé est demandé après un incident.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.takeover.verify_after_late_sync',
    domain: 'stock',
    label: 'Vérifier après une synchronisation tardive',
    help: 'Reprise intelligente : un mouvement arrivé après le dernier comptage (téléphone resté hors ligne) est vérifié.',
    consequences: 'Désactivé, un mouvement tardif peut fausser la reprise automatique.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.takeover.count_validity_hours',
    domain: 'stock',
    label: 'Validité du dernier comptage',
    help: 'Au-delà de ce délai, le dernier comptage n’est plus jugé fiable et un recomptage est obligatoire.',
    consequences:
      'Un délai long évite des recomptages après une fermeture de quelques jours ; un délai court les impose.',
    recommended: 72,
    type: { kind: 'int', min: 6, max: 720, unit: 'h' },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.takeover.late_check',
    domain: 'stock',
    label: 'Contrôle tardif exceptionnel',
    help: 'Autorise un contrôle des restes après un premier mouvement, avec un motif ; l’écart reste « période indéterminée ».',
    consequences: 'Désactivé, le contrôle n’est possible qu’avant tout mouvement de l’emplacement.',
    recommended: false,
    type: { kind: 'bool' },
    scopes: ALL,
    effect: 'immediate',
  },
  {
    key: 'stock.pour_tolerance_ml',
    domain: 'stock',
    label: 'Tolérance de mesure des bouteilles',
    help: 'Écart de mesure d’une bouteille entamée accepté sans examen (un réglage par produit reste prioritaire).',
    consequences:
      'Au-delà, l’écart est à examiner ; en deçà, il est enregistré et expliqué d’office.',
    recommended: 0,
    type: { kind: 'int', min: 0, max: 200, unit: 'ml' },
    scopes: ALL,
    effect: 'next_night',
  },
  {
    key: 'stock.supply_mode',
    domain: 'stock',
    label: 'Approvisionnement depuis le magasin',
    help: 'Qui sort du magasin et qui réceptionne au comptoir (D74).',
    consequences: 'En mode simple, une seule personne fait les deux gestes (toujours journalisés).',
    recommended: 'dual',
    type: {
      kind: 'enum',
      options: [
        { value: 'dual', label: 'Double contrôle', help: 'Deux personnes distinctes.' },
        { value: 'simple', label: 'Simple', help: 'Le gérant affecté se sert lui-même.' },
      ],
    },
    scopes: ['club'],
    effect: 'immediate',
  },
  {
    key: 'supply.supplier_required',
    domain: 'supply',
    label: 'Fournisseur enregistré obligatoire',
    help: 'Chaque livraison doit indiquer un fournisseur du répertoire.',
    consequences:
      'Plus de traçabilité des achats ; une livraison sans fournisseur connu est refusée.',
    recommended: false,
    type: { kind: 'bool' },
    scopes: ['club'],
    effect: 'immediate',
  },
  {
    key: 'supply.occasional_allowed',
    domain: 'supply',
    label: 'Fournisseurs occasionnels autorisés',
    help: 'Un vendeur ponctuel peut être saisi par son seul nom, sans fiche complète.',
    consequences: 'Désactivé, tout achat passe par une fiche du répertoire.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ['club'],
    effect: 'immediate',
  },
  {
    key: 'supply.photo_required',
    domain: 'supply',
    label: 'Photo du document obligatoire',
    help: 'Une photo ou un PDF du document doit accompagner la livraison.',
    consequences:
      'Justificatif toujours disponible ; la livraison reste enregistrée hors ligne, la photo suit.',
    recommended: false,
    type: { kind: 'bool' },
    scopes: ['club'],
    effect: 'immediate',
  },
  {
    key: 'supply.cost_required',
    domain: 'supply',
    label: 'Prix d’achat obligatoire à la réception',
    help: 'Le prix d’achat de chaque produit est saisi à la réception.',
    consequences:
      'Désactivé, le prix peut être complété plus tard : le stock entre au dernier coût connu, marqué « à compléter ».',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ['club'],
    effect: 'immediate',
  },
  {
    key: 'supply.dual_check',
    domain: 'supply',
    label: 'Réception en double contrôle',
    help: 'Une seconde personne confirme les quantités reçues.',
    consequences: 'Moins d’erreurs et de fraudes, réception un peu plus longue.',
    recommended: false,
    type: { kind: 'bool' },
    scopes: ['club', 'location'],
    effect: 'immediate',
  },
  {
    key: 'supply.no_document_allowed',
    domain: 'supply',
    label: 'Livraison sans document autorisée',
    help: 'Une livraison peut être enregistrée sans facture ni bon.',
    consequences: 'Désactivé, un document (facture, bon, reçu) est exigé.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ['club'],
    effect: 'immediate',
  },
  {
    key: 'supply.credit_allowed',
    domain: 'supply',
    label: 'Achats à crédit autorisés',
    help: 'Une facture peut rester impayée ou payée en partie.',
    consequences: 'Désactivé, toute facture est payée en totalité à son enregistrement.',
    recommended: true,
    type: { kind: 'bool' },
    scopes: ['club'],
    effect: 'immediate',
  },
  {
    key: 'supply.approval_threshold_fg',
    domain: 'supply',
    label: 'Plafond d’achat sans validation',
    help: 'Au-delà de ce montant, une facture fournisseur exige l’accord du patron (0 : aucun plafond).',
    consequences: 'Les gros achats sont validés nommément ; en dessous, le gérant enregistre seul.',
    recommended: 0,
    type: { kind: 'int', min: 0, max: 10_000_000_000, unit: 'FG' },
    scopes: ['club'],
    effect: 'immediate',
  },
];

export const ruleDef = (key: string): RuleDef | undefined => RULES.find((r) => r.key === key);

/** Contrôle de forme d'une valeur ; renvoie un message en français si elle est invalide. */
export function ruleValueProblem(def: RuleDef, value: RuleValue): string | null {
  switch (def.type.kind) {
    case 'bool':
      return typeof value === 'boolean' ? null : 'Valeur oui/non attendue';
    case 'int':
      return Number.isSafeInteger(value) &&
        typeof value === 'number' &&
        value >= def.type.min &&
        value <= def.type.max
        ? null
        : `Nombre entier entre ${String(def.type.min)} et ${String(def.type.max)} attendu`;
    case 'enum':
      return def.type.options.some((o) => o.value === value) ? null : 'Valeur hors liste';
  }
}

export interface RuleVersion {
  scope: RuleScope;
  scopeId: string | null;
  /** null : retour à l'héritage (ou à la valeur recommandée au niveau de l'établissement). */
  value: RuleValue | null;
  validFrom: string;
}

/**
 * Valeur applicable d'une règle pour une chaîne de portées (de la plus précise à l'établissement), à l'instant t.
 * Pour chaque niveau, la dernière version en vigueur fait foi ; une remise à l'héritage renvoie au niveau supérieur.
 */
export function resolveRule(
  def: RuleDef,
  chain: readonly { scope: RuleScope; id: string | null }[],
  versions: readonly RuleVersion[],
  at: string,
): { value: RuleValue; source: RuleScope | 'recommended' } {
  const t = Date.parse(at);
  for (const level of chain) {
    if (!def.scopes.includes(level.scope)) continue;
    const latest = versions
      .filter(
        (v) =>
          v.scope === level.scope &&
          (v.scopeId ?? null) === (level.id ?? null) &&
          Date.parse(v.validFrom) <= t,
      )
      .sort((a, b) => Date.parse(b.validFrom) - Date.parse(a.validFrom))[0];
    if (latest && latest.value !== null) return { value: latest.value, source: level.scope };
  }
  return { value: def.recommended, source: 'recommended' };
}
