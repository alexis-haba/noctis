// D66 : bibliothèque centrale NOCTIS côté établissement (adoption groupée, D67) et photo propre au club.
// Prix et stocks ne viennent jamais de la bibliothèque : chaque établissement fixe les siens.
import type { PhotoRef } from '@noctis/sync/service';
import {
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorText } from '../lib/api.ts';
import { uuidv7 } from '../lib/device.ts';
import { useOnline } from '../lib/online.ts';
import { compressPhoto } from '../lib/photo.ts';
import { useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { ProductThumb } from './product-thumb.tsx';

export interface LibraryItem {
  id: string;
  name: string;
  category: string;
  stockUnit: 'bottle' | 'can' | 'unit';
  volumeMl: number | null;
  formatLabel: string;
  unitsOut: number;
  imageId: string | null;
  active: boolean;
}

const volume = (ml: number | null) =>
  ml === null ? '' : ml % 10 === 0 ? ` · ${String(ml / 10)} cl` : ` · ${String(ml)} ml`;

/** Adoption groupée de fiches de la bibliothèque (une seule opération). */
export function LibraryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const online = useOnline();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [adopted, setAdopted] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPicked([]);
    setQuery('');
    setError(null);
    s.call<{ items: LibraryItem[]; adopted: string[] }>('/club/library')
      .then((r) => {
        setItems(r.items);
        setAdopted(r.adopted);
      })
      .catch((e: unknown) => {
        setError(errorText(e));
      });
  }, [open]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter(
      (i) => !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q),
    );
  }, [items, query]);

  async function adopt() {
    if (picked.length === 0) return;
    setBusy(true);
    try {
      await svc.capture('catalog.adopt', {
        items: picked.map((catalogItemId) => ({
          catalogItemId,
          productId: uuidv7(),
          formatId: uuidv7(),
        })),
      });
      toast(
        'pending',
        `${count(picked.length, 'produit ajouté', 'produits ajoutés')} · fixez leurs prix`,
      );
      onClose();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      icon="bottle"
      title="Bibliothèque NOCTIS"
      confirmLabel={
        picked.length ? `Ajouter ${count(picked.length, 'produit', 'produits')}` : 'Ajouter'
      }
      confirmDisabled={picked.length === 0}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void adopt()}
    >
      <div className="nx-stack" style={{ textAlign: 'left' }} data-library>
        <p className="nx-subtle">
          Fiches communes, personnalisables ensuite. Les prix et les stocks restent les vôtres.
        </p>
        {!online && (
          <Banner tone="offline" title="Hors ligne" icon="cloudOff">
            La bibliothèque se consulte en ligne.
          </Banner>
        )}
        {error && (
          <Banner tone="error" title="Bibliothèque indisponible">
            {error}
          </Banner>
        )}
        <TextField label="Rechercher" value={query} onValue={setQuery} />
        {items && shown.length === 0 && <EmptyState icon="bottle" title="Aucune fiche" />}
        <div className="nx-library">
          {shown.map((i) => {
            const done = adopted.includes(i.id);
            return (
              <div key={i.id} className="nx-library__row" data-adopted={done || undefined}>
                <ProductThumb
                  small
                  name={i.name}
                  category={i.category}
                  photo={i.imageId ? { kind: 'library', id: i.imageId } : null}
                />
                {done ? (
                  <span className="nx-check__text">
                    <strong>{i.name}</strong>
                    <span className="nx-subtle">Déjà dans votre catalogue</span>
                  </span>
                ) : (
                  <Checkbox
                    checked={picked.includes(i.id)}
                    onChange={(v) => {
                      setPicked((p) => (v ? [...p, i.id] : p.filter((x) => x !== i.id)));
                    }}
                    label={i.name}
                    description={`${i.category}${volume(i.volumeMl)} · ${i.formatLabel}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </ConfirmDialog>
  );
}

/** Photo propre au club : prise ou choisie, compressée sur l'appareil, envoyée même hors ligne. */
export function ProductPhotoField({
  product,
  canEdit,
}: {
  product: { id: string; name: string; category: string; photo: PhotoRef | null };
  canEdit: boolean;
}) {
  const svc = useService();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    setLocal(null);
  }, [product.id, product.photo?.id]);

  async function pick(file: File) {
    setBusy(true);
    try {
      const { data, bytes } = await compressPhoto(file);
      await svc.capture('product.photo', {
        productId: product.id,
        photo: { photoId: uuidv7(), mime: 'image/webp', data },
      });
      setLocal(`data:image/webp;base64,${data}`);
      toast('pending', `Photo envoyée (${String(Math.ceil(bytes / 1024))} Ko)`);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    setBusy(true);
    try {
      await svc.capture('product.photo', { productId: product.id });
      toast('pending', 'Retour à l’illustration par défaut envoyé');
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nx-row" style={{ gap: 14, alignItems: 'center' }} data-product-photo>
      <span className="nx-photo-field">
        {local ? (
          <span className="nx-ptile">
            <img src={local} alt="" />
          </span>
        ) : (
          <ProductThumb name={product.name} category={product.category} photo={product.photo} />
        )}
      </span>
      <div className="nx-stack nx-stack--sm">
        <span className="nx-subtle">
          {local
            ? 'Nouvelle photo · en attente de confirmation'
            : product.photo?.kind === 'club'
              ? 'Photo de l’établissement'
              : product.photo
                ? 'Illustration NOCTIS par défaut'
                : 'Vignette par défaut'}
        </span>
        {canEdit && (
          <div className="nx-row nx-row--wrap" style={{ gap: 8 }}>
            <Button
              variant="secondary"
              icon={product.photo?.kind === 'club' ? 'pencil' : 'plus'}
              busy={busy}
              onClick={() => input.current?.click()}
            >
              {product.photo?.kind === 'club' ? 'Changer la photo' : 'Ajouter une photo'}
            </Button>
            {product.photo?.kind === 'club' && (
              <Button variant="ghost" disabled={busy} onClick={() => void reset()}>
                Illustration par défaut
              </Button>
            )}
            <input
              ref={input}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              aria-label={`Photo · ${product.name}`}
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (f) void pick(f);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
