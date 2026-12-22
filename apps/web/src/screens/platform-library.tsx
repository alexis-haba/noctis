// D66 : bibliothèque centrale de produits, administrée par le Super Admin. Ni prix, ni coût, ni stock :
// ils restent propres à chaque établissement. Illustration compressée sur l'appareil (WebP ≤ 60 Ko).
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ListItem,
  Segmented,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useRef, useState } from 'react';
import { errorText } from '../lib/api.ts';
import { compressPhoto } from '../lib/photo.ts';
import { useSession } from '../lib/session.tsx';
import type { LibraryItem } from './catalog-library.tsx';
import { ProductThumb } from './product-thumb.tsx';

type Unit = LibraryItem['stockUnit'];
interface Draft {
  id?: string;
  name: string;
  category: string;
  stockUnit: Unit;
  volume: string;
  formatLabel: string;
  units: string;
  imageId: string | null;
  active: boolean;
}
const blank: Draft = {
  name: '',
  category: '',
  stockUnit: 'bottle',
  volume: '',
  formatLabel: 'Bouteille',
  units: '1',
  imageId: null,
  active: true,
};
const UNITS: { value: Unit; label: string }[] = [
  { value: 'bottle', label: 'Bouteille' },
  { value: 'can', label: 'Canette' },
  { value: 'unit', label: 'Unité' },
];
const digits = (v: string) => v.replace(/\D/g, '');
const volumeText = (ml: number | null) =>
  ml === null ? '' : ml % 10 === 0 ? `${String(ml / 10)} cl` : `${String(ml)} ml`;

export function LibraryCard() {
  const s = useSession();
  const toast = useToast();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  async function load() {
    try {
      setItems((await s.call<{ items: LibraryItem[] }>('/platform/catalog')).items);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    void load();
  }, [s.tokens?.accessToken]);

  const valid =
    draft !== null &&
    draft.name.trim().length > 0 &&
    draft.category.trim().length > 0 &&
    draft.formatLabel.trim().length > 0 &&
    Number(draft.units) >= 1 &&
    Number(draft.units) <= 48;

  async function upload(f: File) {
    if (!draft) return;
    setBusy(true);
    try {
      const { data } = await compressPhoto(f);
      const r = await s.call<{ id: string }>('/platform/catalog/images', { data });
      setDraft({ ...draft, imageId: r.id });
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!draft || !valid) return;
    setBusy(true);
    try {
      const vol = Number(digits(draft.volume));
      await s.call('/platform/catalog', {
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name.trim(),
        category: draft.category.trim(),
        stockUnit: draft.stockUnit,
        ...(vol > 0 ? { volumeMl: vol } : {}),
        formatLabel: draft.formatLabel.trim(),
        unitsOut: Number(draft.units),
        imageId: draft.imageId,
        active: draft.active,
      });
      toast('confirmed', draft.id ? 'Fiche modifiée' : 'Fiche ajoutée à la bibliothèque');
      setDraft(null);
      await load();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const frozen = draft?.id !== undefined;
  return (
    <Card
      title="Bibliothèque de produits"
      action={
        <Button icon="plus" onClick={() => setDraft({ ...blank })}>
          Nouvelle fiche
        </Button>
      }
    >
      <div className="nx-stack" data-platform-library>
        <p className="nx-subtle">
          Fiches communes proposées aux établissements, qui les adoptent et les personnalisent.
          Aucun prix ni stock : ils restent propres à chaque établissement.
        </p>
        {error && (
          <Banner tone="error" title="Bibliothèque indisponible">
            {error}
          </Banner>
        )}
        {items && items.length === 0 && <EmptyState icon="bottle" title="Aucune fiche" />}
        <ul className="nx-list">
          {(items ?? []).map((i) => (
            <li key={i.id}>
              <ListItem
                icon={
                  <ProductThumb
                    small
                    name={i.name}
                    category={i.category}
                    photo={i.imageId ? { kind: 'platform', id: i.imageId } : null}
                  />
                }
                title={i.name}
                subtitle={`${i.category}${i.volumeMl ? ` · ${volumeText(i.volumeMl)}` : ''} · ${i.formatLabel}`}
                end={
                  <span className="nx-row" style={{ gap: 8 }}>
                    {!i.active && <Badge tone="neutral">Retirée</Badge>}
                    <Button
                      variant="ghost"
                      icon="pencil"
                      aria-label={`Modifier · ${i.name}`}
                      onClick={() =>
                        setDraft({
                          id: i.id,
                          name: i.name,
                          category: i.category,
                          stockUnit: i.stockUnit,
                          volume: i.volumeMl ? String(i.volumeMl) : '',
                          formatLabel: i.formatLabel,
                          units: String(i.unitsOut),
                          imageId: i.imageId,
                          active: i.active,
                        })
                      }
                    />
                  </span>
                }
              />
            </li>
          ))}
        </ul>
      </div>
      <ConfirmDialog
        open={draft !== null}
        icon="bottle"
        title={frozen ? 'Modifier la fiche' : 'Nouvelle fiche'}
        confirmLabel="Enregistrer"
        confirmDisabled={!valid}
        busy={busy}
        onCancel={() => setDraft(null)}
        onConfirm={() => void save()}
      >
        {draft && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <div className="nx-row" style={{ gap: 14, alignItems: 'center' }}>
              <span className="nx-photo-field">
                <ProductThumb
                  name={draft.name || '?'}
                  category={draft.category}
                  photo={draft.imageId ? { kind: 'platform', id: draft.imageId } : null}
                />
              </span>
              <Button
                variant="secondary"
                icon={draft.imageId ? 'pencil' : 'plus'}
                busy={busy}
                onClick={() => file.current?.click()}
              >
                {draft.imageId ? 'Changer l’illustration' : 'Ajouter une illustration'}
              </Button>
              <input
                ref={file}
                type="file"
                accept="image/*"
                hidden
                aria-label="Illustration de la fiche"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (f) void upload(f);
                }}
              />
            </div>
            <TextField
              label="Nom"
              value={draft.name}
              onValue={(v) => setDraft({ ...draft, name: v.slice(0, 80) })}
            />
            <TextField
              label="Catégorie"
              value={draft.category}
              onValue={(v) => setDraft({ ...draft, category: v.slice(0, 40) })}
            />
            <Segmented
              label="Unité de stock"
              value={draft.stockUnit}
              onChange={(v) => {
                if (!frozen) setDraft({ ...draft, stockUnit: v });
              }}
              options={UNITS}
            />
            <TextField
              label="Contenance (ml)"
              inputMode="numeric"
              value={draft.volume}
              disabled={frozen}
              onValue={(v) => setDraft({ ...draft, volume: digits(v).slice(0, 5) })}
            />
            <TextField
              label="Format de vente proposé"
              value={draft.formatLabel}
              onValue={(v) => setDraft({ ...draft, formatLabel: v.slice(0, 80) })}
            />
            <TextField
              label="Unités sorties par vente"
              inputMode="numeric"
              value={draft.units}
              disabled={frozen}
              onValue={(v) => setDraft({ ...draft, units: digits(v).slice(0, 2) })}
            />
            {frozen && (
              <p className="nx-subtle">
                Unité, contenance et unités sorties sont figées : créez une nouvelle fiche pour les
                changer.
              </p>
            )}
            <Checkbox
              checked={draft.active}
              onChange={(v) => setDraft({ ...draft, active: v })}
              label="Proposée aux établissements"
            />
          </div>
        )}
      </ConfirmDialog>
    </Card>
  );
}
