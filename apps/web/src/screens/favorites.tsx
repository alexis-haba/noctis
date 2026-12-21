// Lot 2 · étape 2.0 (D60) : favoris du comptoir (ordre choisi), favoris personnels du serveur et produits
// fréquents tirés des ventes réellement remises. Une saisie en attente fait foi sur ce téléphone jusqu'à
// sa confirmation (local d'abord) ; chaque modification écrit une nouvelle version complète.
import type { CatalogItem } from '@noctis/sync/service';
import { Button, ConfirmDialog, Icon, useToast } from '@noctis/ui';
import { useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { useService } from '../lib/service.tsx';

export const FAV = 'Favoris';
export const FREQ = 'Fréquents';

interface FavSet {
  scope: 'counter' | 'member';
  counterId?: string;
  formatIds: string[];
}

/** Lecture et écriture des favoris ; à appeler en tête de composant (règle des crochets React). */
export function useFavorites() {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap;
  const pendingOf = (match: (p: FavSet) => boolean): string[] | undefined =>
    svc.pending
      .filter((o) => o.type === 'favorite.set' && (o.status === 'local' || o.status === 'sent'))
      .map((o) => o.env.payload as FavSet)
      .filter(match)
      .at(-1)?.formatIds;
  const mine = pendingOf((p) => p.scope === 'member') ?? snap?.favorites?.mine ?? [];
  function lists(counterId: string | null | undefined) {
    const counterFavs = counterId
      ? (pendingOf((p) => p.scope === 'counter' && p.counterId === counterId) ??
        snap?.favorites?.counter[counterId] ??
        [])
      : [];
    const known = new Set((snap?.catalog ?? []).map((i) => i.formatId));
    const favIds = [...new Set([...counterFavs, ...mine])].filter((id) => known.has(id));
    const freqIds = (counterId ? (snap?.favorites?.frequent[counterId] ?? []) : []).filter((id) =>
      known.has(id),
    );
    return { favIds, freqIds, counterFavs };
  }
  async function setList(p: FavSet, label: string) {
    try {
      await svc.capture('favorite.set', { listId: uuidv7(), ...p });
      toast('pending', label);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    }
  }
  const toggleMine = (formatId: string) =>
    setList(
      {
        scope: 'member',
        formatIds: mine.includes(formatId)
          ? mine.filter((x) => x !== formatId)
          : [...mine, formatId].slice(-24),
      },
      mine.includes(formatId) ? 'Retiré de vos favoris' : 'Ajouté à vos favoris',
    );
  const saveCounter = (counterId: string, formatIds: string[]) =>
    setList({ scope: 'counter', counterId, formatIds }, 'Favoris du comptoir envoyés');
  return { mine, lists, toggleMine, saveCounter };
}

/** Catégories proposées : Favoris et Fréquents en tête quand ils existent. */
export function categoriesOf(items: CatalogItem[], favIds: string[], freqIds: string[]): string[] {
  return [
    ...(favIds.length ? [FAV] : []),
    ...(freqIds.length ? [FREQ] : []),
    'Tout',
    ...new Set(items.map((i) => i.category)),
  ];
}

/** Produits d'une catégorie ; Favoris et Fréquents gardent leur ordre. */
export function itemsOf(
  items: CatalogItem[],
  category: string,
  favIds: string[],
  freqIds: string[],
): CatalogItem[] {
  const byId = (ids: string[]) =>
    ids.flatMap((id) => {
      const it = items.find((i) => i.formatId === id);
      return it ? [it] : [];
    });
  if (category === FAV) return byId(favIds);
  if (category === FREQ) return byId(freqIds);
  return items.filter((i) => category === 'Tout' || i.category === category);
}

/** Étoile des favoris personnels (préférence du serveur, aucune règle métier). */
export function FavStar({
  on,
  name,
  onToggle,
}: {
  on: boolean;
  name: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="nx-favstar"
      aria-pressed={on}
      aria-label={on ? `Retirer ${name} de mes favoris` : `Ajouter ${name} à mes favoris`}
      onClick={onToggle}
    >
      <Icon name="sparkle" size={20} />
    </button>
  );
}

/** Éditeur des favoris du comptoir : ajouter, retirer, réordonner (la liste entière est versionnée). */
export function CounterFavoritesEditor({
  items,
  current,
  onSave,
}: {
  items: CatalogItem[];
  current: string[];
  onSave: (ids: string[]) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) => items.find((i) => i.formatId === id)?.name ?? '—';
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const n = [...l];
      const j = i + d;
      if (j < 0 || j >= n.length) return l;
      [n[i], n[j]] = [n[j] ?? '', n[i] ?? ''];
      return n;
    });
  return (
    <>
      <Button
        variant="secondary"
        icon="sparkle"
        onClick={() => {
          setList(current);
          setOpen(true);
        }}
      >
        Favoris du comptoir
      </Button>
      <ConfirmDialog
        open={open}
        icon="sparkle"
        title="Favoris du comptoir"
        confirmLabel="Enregistrer l’ordre"
        busy={busy}
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          setBusy(true);
          void onSave(list).finally(() => {
            setBusy(false);
            setOpen(false);
          });
        }}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          {list.length === 0 && <p className="nx-subtle">Aucun favori : ajoutez-en ci-dessous.</p>}
          <ol className="nx-favlist">
            {list.map((id, i) => (
              <li key={id}>
                <span>{nameOf(id)}</span>
                <span className="nx-row">
                  <Button
                    variant="ghost"
                    icon="chevronUp"
                    className="nx-favlist__up"
                    aria-label={`Monter ${nameOf(id)}`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  />
                  <Button
                    variant="ghost"
                    icon="chevronDown"
                    className="nx-favlist__down"
                    aria-label={`Descendre ${nameOf(id)}`}
                    disabled={i === list.length - 1}
                    onClick={() => move(i, 1)}
                  />
                  <Button
                    variant="ghost"
                    icon="x"
                    aria-label={`Retirer ${nameOf(id)}`}
                    onClick={() => setList((l) => l.filter((x) => x !== id))}
                  />
                </span>
              </li>
            ))}
          </ol>
          <label className="nx-field">
            <span className="nx-field__label">Ajouter un produit</span>
            <select
              className="nx-input"
              value=""
              disabled={list.length >= 24}
              onChange={(e) => {
                const v = e.target.value;
                if (v) setList((l) => (l.includes(v) ? l : [...l, v]));
              }}
            >
              <option value="">Choisir…</option>
              {items
                .filter((i) => !list.includes(i.formatId))
                .map((i) => (
                  <option key={i.formatId} value={i.formatId}>
                    {i.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      </ConfirmDialog>
    </>
  );
}
