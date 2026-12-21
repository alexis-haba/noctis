// État d'une liste (recherche, filtres, tri, page, taille) gardé dans l'adresse de l'écran : le retour depuis
// une fiche (bouton Retour du navigateur ou du téléphone) retrouve exactement les mêmes filtres et la même page.
import { go, useRoute } from './router.tsx';

export type ListState<K extends string> = Record<K, string> & { page: number; size: number };

export function useListState<K extends string>(
  defaults: Record<K, string>,
  sizeDefault = 10,
): [ListState<K>, (patch: Partial<Record<K, string>> & { page?: number; size?: number }) => void] {
  const { path, params } = useRoute();
  const state = { ...defaults } as ListState<K>;
  for (const k of Object.keys(defaults) as K[]) {
    const v = params.get(k);
    if (v !== null) (state as Record<K, string>)[k] = v;
  }
  const page = Number(params.get('page') ?? '1');
  const size = Number(params.get('size') ?? String(sizeDefault));
  state.page = Number.isInteger(page) && page > 0 ? page : 1;
  state.size = [10, 20, 50].includes(size) ? size : sizeDefault;
  const set = (patch: Partial<Record<K, string>> & { page?: number; size?: number }) => {
    const next = { ...state, ...patch };
    // Un filtre ou une taille qui change ramène à la première page.
    const filtersChanged = Object.keys(patch).some((k) => k !== 'page');
    if (filtersChanged && patch.page === undefined) next.page = 1;
    const qs = new URLSearchParams();
    for (const k of Object.keys(defaults) as K[]) {
      const v = next[k];
      if (v && v !== defaults[k]) qs.set(k, v);
    }
    if (next.page > 1) qs.set('page', String(next.page));
    if (next.size !== sizeDefault) qs.set('size', String(next.size));
    const q = qs.toString();
    go(q ? `${path}?${q}` : path, { replace: true });
  };
  return [state, set];
}
