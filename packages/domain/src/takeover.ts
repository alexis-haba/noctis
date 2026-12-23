// D99 : reprise du stock à la prise en charge d'un emplacement. Fonction pure : à partir de la situation et des
// règles de gestion (D100), elle décide du contrôle exigé — aucun, ciblé (produits concernés) ou complet — et dit
// pourquoi. Le comptage exigé est toujours à l'aveugle : les quantités théoriques ne sont jamais montrées avant.

export type TakeoverMode = 'auto' | 'smart' | 'strict';

export interface TakeoverRules {
  mode: TakeoverMode;
  recountOnHolderChange: boolean;
  checkUnresolvedVariances: boolean;
  checkClosureMovements: boolean;
  fullRecountAfterIncident: boolean;
  verifyAfterLateSync: boolean;
  countValidityHours: number;
}

export interface TakeoverSituation {
  now: string;
  actor: string;
  /** Dernier comptage physique de l'emplacement (clôture, reprise ou ponctuel). */
  lastCount: { at: string; by: string } | null;
  /** Dernier responsable connu du stock de l'emplacement. */
  previousHolder: string | null;
  /** Produits présents (stock vendable ou réservé). */
  products: readonly string[];
  /** Produits avec un écart encore à examiner. */
  unresolved: readonly string[];
  /** Produits entrés ou sortis depuis le dernier comptage. */
  moved: readonly string[];
  /** Produits touchés par un mouvement arrivé après le dernier comptage mais daté d'avant (synchronisation tardive). */
  late: readonly string[];
  /** Incident signalé pendant la fermeture (ex. frigo resté ouvert). */
  incident: boolean;
  /** Contrôle demandé par le patron (éventuellement surprise). */
  ownerRequest: boolean;
}

export type TakeoverReasonCode =
  | 'strict'
  | 'no_reliable_count'
  | 'owner_request'
  | 'incident'
  | 'holder_change'
  | 'unresolved_variance'
  | 'closure_movement'
  | 'late_sync';

export const TAKEOVER_REASONS: Record<TakeoverReasonCode, string> = {
  strict: 'Contrôle strict : comptage à l’aveugle à chaque prise en charge',
  no_reliable_count: 'Aucun comptage précédent fiable',
  owner_request: 'Contrôle demandé par le patron',
  incident: 'Incident signalé pendant la fermeture',
  holder_change: 'Changement de responsable du stock',
  unresolved_variance: 'Écart précédent non résolu',
  closure_movement: 'Mouvement depuis le dernier comptage',
  late_sync: 'Mouvement synchronisé après le dernier comptage',
};

export interface TakeoverPlan {
  required: 'none' | 'targeted' | 'full';
  /** Produits à compter à l'aveugle (tous si complet). */
  products: string[];
  reasons: { code: TakeoverReasonCode; label: string; products?: string[] }[];
}

const uniq = (xs: readonly string[]) => [...new Set(xs)];

export function takeoverPlan(rules: TakeoverRules, s: TakeoverSituation): TakeoverPlan {
  const full = (code: TakeoverReasonCode): TakeoverPlan => ({
    required: 'full',
    products: uniq(s.products),
    reasons: [{ code, label: TAKEOVER_REASONS[code] }],
  });
  if (rules.mode === 'strict') return full('strict');
  if (rules.mode === 'auto') return { required: 'none', products: [], reasons: [] };
  const reliable =
    s.lastCount !== null &&
    Date.parse(s.now) - Date.parse(s.lastCount.at) <= rules.countValidityHours * 3_600_000;
  const fullReasons: TakeoverReasonCode[] = [];
  if (!reliable) fullReasons.push('no_reliable_count');
  if (s.ownerRequest) fullReasons.push('owner_request');
  if (s.incident && rules.fullRecountAfterIncident) fullReasons.push('incident');
  if (rules.recountOnHolderChange && s.previousHolder !== null && s.previousHolder !== s.actor)
    fullReasons.push('holder_change');
  if (fullReasons.length > 0)
    return {
      required: 'full',
      products: uniq(s.products),
      reasons: fullReasons.map((code) => ({ code, label: TAKEOVER_REASONS[code] })),
    };
  const targeted: TakeoverPlan['reasons'] = [];
  const add = (code: TakeoverReasonCode, on: boolean, ps: readonly string[]) => {
    if (on && ps.length > 0)
      targeted.push({ code, label: TAKEOVER_REASONS[code], products: uniq(ps) });
  };
  add('unresolved_variance', rules.checkUnresolvedVariances, s.unresolved);
  add('closure_movement', rules.checkClosureMovements, s.moved);
  add('late_sync', rules.verifyAfterLateSync, s.late);
  // Incident avec recomptage complet désactivé : contrôle ciblé sur tout le stock présent (jamais ignoré).
  add('incident', s.incident && !rules.fullRecountAfterIncident, s.products);
  if (targeted.length === 0) return { required: 'none', products: [], reasons: [] };
  return {
    required: 'targeted',
    products: uniq(targeted.flatMap((r) => r.products ?? [])),
    reasons: targeted,
  };
}
