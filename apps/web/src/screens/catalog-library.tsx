// D66 · D68 : bibliothèque centrale NOCTIS côté établissement (recherche, sélection multiple, adoption groupée D67,
// prix rapides, doublons liés au lieu d'être recréés), photo propre au club (appareil, galerie, suggestion,
// illustration par défaut ; proposée par un gérant), code-barres (Pro, confirmation humaine) et proposition
// volontaire au catalogue central. Prix et stocks ne quittent jamais l'établissement.
import type { PhotoRef } from '@noctis/sync/service';
import {
  Banner,
  Button,
  Checkbox,
  Chips,
  ConfirmDialog,
  EmptyState,
  StatePill,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorText } from '../lib/api.ts';
import { uuidv7 } from '../lib/device.ts';
import { useOnline } from '../lib/online.ts';
import { compressPhoto, fetchImage, photoBase64, usePhoto } from '../lib/photo.ts';
import { fgText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { ProductThumb } from './product-thumb.tsx';

export interface LibraryItem {
  id: string;
  name: string;
  brand: string | null;
  category: string;
  stockUnit: 'bottle' | 'can' | 'unit';
  volumeMl: number | null;
  packaging: string | null;
  formatLabel: string;
  unitsOut: number;
  imageId: string | null;
  barcodes: string[];
  countries: string[];
  version: number;
  active: boolean;
}

export interface CatalogRights {
  catalog: boolean;
  prices: boolean;
  proposePhoto: boolean;
  proposeCentral: boolean;
  barcode: boolean;
  externalPhotos: boolean;
  schedulePrices: boolean;
}

/** Droits calculés par le serveur (l'interface masque seulement) ; hors ligne, repli sur le rôle. */
export function useCatalogRights(role: string | null): CatalogRights {
  const s = useSession();
  const online = useOnline();
  const lead = role === 'owner' || role === 'partner' || role === 'head_manager';
  const fallback: CatalogRights = {
    catalog: lead,
    prices: role === 'owner' || role === 'partner',
    proposePhoto: lead || role === 'manager',
    proposeCentral: lead,
    barcode: false,
    externalPhotos: false,
    schedulePrices: false,
  };
  const [rights, setRights] = useState<CatalogRights | null>(null);
  useEffect(() => {
    if (!online || !s.tokens) return;
    s.call<CatalogRights>('/club/catalog/rights')
      .then(setRights)
      .catch(() => undefined);
  }, [online, s.tokens?.accessToken]);
  return rights ?? fallback;
}

const volume = (ml: number | null) =>
  ml === null ? '' : ml % 10 === 0 ? ` · ${String(ml / 10)} cl` : ` · ${String(ml)} ml`;
const digits = (v: string) => v.replace(/\D/g, '');

interface Picked {
  catalogItemId: string;
  productId: string;
  formatId: string;
  name: string;
  price: string;
}

/** Recherche, sélection multiple et adoption groupée ; puis prix rapides (facultatifs) des formats créés. */
export function LibraryDialog({
  open,
  onClose,
  canPrice,
}: {
  open: boolean;
  onClose: () => void;
  canPrice: boolean;
}) {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const online = useOnline();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [adopted, setAdopted] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<Record<string, { productId: string; name: string }>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [prices, setPrices] = useState<Picked[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPicked([]);
    setPrices(null);
    setQuery('');
    setCategory('all');
    setError(null);
    s.call<{
      items: LibraryItem[];
      adopted: string[];
      duplicates: Record<string, { productId: string; name: string }>;
    }>('/club/library')
      .then((r) => {
        setItems(r.items);
        setAdopted(r.adopted);
        setDuplicates(r.duplicates);
      })
      .catch((e: unknown) => {
        setError(errorText(e));
      });
  }, [open]);

  const categories = useMemo(
    () =>
      [...new Set((items ?? []).map((i) => i.category))].sort((a, b) => a.localeCompare(b, 'fr')),
    [items],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const code = digits(q);
    return (items ?? []).filter(
      (i) =>
        (category === 'all' || i.category === category) &&
        (!q ||
          i.name.toLowerCase().includes(q) ||
          (i.brand ?? '').toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q) ||
          (code.length >= 4 && i.barcodes.some((b) => b.includes(code)))),
    );
  }, [items, query, category]);
  const selectable = shown.filter((i) => !adopted.includes(i.id) && !duplicates[i.id]);
  const allPicked = selectable.length > 0 && selectable.every((i) => picked.includes(i.id));

  async function adopt() {
    if (picked.length === 0) return;
    setBusy(true);
    try {
      const rows: Picked[] = picked.map((catalogItemId) => ({
        catalogItemId,
        productId: uuidv7(),
        formatId: uuidv7(),
        name: items?.find((i) => i.id === catalogItemId)?.name ?? '',
        price: '',
      }));
      await svc.capture('catalog.adopt', {
        items: rows.map(({ catalogItemId, productId, formatId }) => ({
          catalogItemId,
          productId,
          formatId,
        })),
      });
      setAdopted((a) => [...a, ...picked]);
      setPicked([]);
      toast('pending', count(rows.length, 'produit ajouté', 'produits ajoutés'));
      if (canPrice) setPrices(rows);
      else onClose();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function savePrices() {
    const set = (prices ?? []).filter((p) => Number(p.price) > 0);
    setBusy(true);
    try {
      for (const p of set)
        await svc.capture('price.set', {
          priceId: uuidv7(),
          saleFormatId: p.formatId,
          priceFg: Number(p.price),
        });
      if (set.length) toast('pending', count(set.length, 'prix envoyé', 'prix envoyés'));
      onClose();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function link(catalogItemId: string, productId: string, name: string) {
    setBusy(true);
    try {
      await svc.capture('catalog.link', { productId, catalogItemId });
      setAdopted((a) => [...a, catalogItemId]);
      toast('pending', `« ${name} » lié à la fiche NOCTIS`);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (prices)
    return (
      <ConfirmDialog
        open={open}
        icon="coins"
        title="Prix de vente"
        confirmLabel={
          prices.some((p) => Number(p.price) > 0) ? 'Enregistrer les prix' : 'Plus tard'
        }
        busy={busy}
        onCancel={onClose}
        onConfirm={() => void savePrices()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }} data-library-prices>
          <p className="nx-subtle">
            Vos prix, propres à l’établissement. Laissez vide pour les fixer plus tard.
          </p>
          {prices.map((p, i) => (
            <TextField
              key={p.formatId}
              label={p.name}
              inputMode="numeric"
              value={p.price}
              hint={Number(p.price) > 0 ? fgText(Number(p.price)) : 'Sans prix'}
              onValue={(v) => {
                setPrices(prices.map((x, j) => (j === i ? { ...x, price: digits(v) } : x)));
              }}
            />
          ))}
        </div>
      </ConfirmDialog>
    );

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
        <TextField
          label="Rechercher"
          icon="search"
          value={query}
          onValue={setQuery}
          placeholder="Nom, marque, catégorie ou code-barres"
        />
        {categories.length > 1 && (
          <Chips
            label="Catégorie"
            value={category}
            onChange={setCategory}
            items={[
              { value: 'all', label: 'Toutes', count: items?.length ?? 0 },
              ...categories.map((c) => ({
                value: c,
                label: c,
                count: (items ?? []).filter((i) => i.category === c).length,
              })),
            ]}
          />
        )}
        {selectable.length > 1 && (
          <Checkbox
            checked={allPicked}
            onChange={(v) => {
              const ids = selectable.map((i) => i.id);
              setPicked((p) =>
                v ? [...new Set([...p, ...ids])] : p.filter((x) => !ids.includes(x)),
              );
            }}
            label={`Tout sélectionner (${String(selectable.length)})`}
          />
        )}
        {items && shown.length === 0 && <EmptyState icon="bottle" title="Aucune fiche" />}
        <div className="nx-library">
          {shown.map((i) => {
            const done = adopted.includes(i.id);
            const dup = duplicates[i.id];
            const desc = [i.brand, `${i.category}${volume(i.volumeMl)}`, i.packaging]
              .filter(Boolean)
              .join(' · ');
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
                ) : dup ? (
                  <span
                    className="nx-row"
                    style={{ gap: 10, flex: 1, justifyContent: 'space-between' }}
                  >
                    <span className="nx-check__text">
                      <strong>{i.name}</strong>
                      <span className="nx-subtle">{`Doublon possible : «\u00a0${dup.name}\u00a0»`}</span>
                    </span>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void link(i.id, dup.productId, dup.name)}
                    >
                      Lier
                    </Button>
                  </span>
                ) : (
                  <Checkbox
                    checked={picked.includes(i.id)}
                    onChange={(v) => {
                      setPicked((p) => (v ? [...p, i.id] : p.filter((x) => x !== i.id)));
                    }}
                    label={i.name}
                    description={desc}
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

type Suggestion =
  | { kind: 'library'; id: string; label: string }
  | { kind: 'external'; url: string; label: string; source: string; licence: string };

function SuggestionTile({ s, onPick }: { s: Suggestion; onPick: () => void }) {
  const session = useSession();
  const lib = usePhoto(s.kind === 'library' ? { kind: 'library', id: s.id } : null);
  const [ext, setExt] = useState<string | null>(null);
  useEffect(() => {
    if (s.kind !== 'external') return;
    let url: string | null = null;
    fetchImage(
      `/api/club/catalog/external-image?u=${encodeURIComponent(s.url)}`,
      session.tokens?.accessToken ?? null,
    )
      .then((b) => {
        url = URL.createObjectURL(b);
        setExt(url);
      })
      .catch(() => undefined);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [s]);
  const src = s.kind === 'library' ? lib : ext;
  return (
    <button
      type="button"
      className="nx-suggest"
      onClick={onPick}
      aria-label={`Choisir · ${s.label}`}
    >
      <span className="nx-ptile">{src ? <img src={src} alt="" /> : null}</span>
      <span className="nx-subtle">{s.kind === 'library' ? 'NOCTIS' : s.source}</span>
    </button>
  );
}

/**
 * Photo du produit : appareil photo, galerie, suggestion (bibliothèque ; sources externes autorisées en Pro) ou
 * illustration par défaut. Recompressée sur l'appareil (métadonnées retirées), envoyée même hors ligne. Un gérant
 * propose ; le gestionnaire du catalogue accepte ou refuse.
 */
export function ProductPhotoField({
  product,
  rights,
}: {
  product: {
    id: string;
    name: string;
    category: string;
    photo: PhotoRef | null;
    proposedPhotos?: string[];
  };
  rights: CatalogRights;
}) {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const online = useOnline();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [refuse, setRefuse] = useState<{ photoId: string; reason: string } | null>(null);
  const can = rights.catalog || rights.proposePhoto;
  useEffect(() => {
    setLocal(null);
    setSuggestions(null);
  }, [product.id, product.photo?.id]);

  async function send(file: Blob) {
    setBusy(true);
    try {
      const { data, bytes } = await compressPhoto(file);
      await svc.capture('product.photo', {
        productId: product.id,
        photo: { photoId: uuidv7(), mime: 'image/webp', data },
      });
      setLocal(`data:image/webp;base64,${data}`);
      setSuggestions(null);
      toast(
        'pending',
        rights.catalog
          ? `Photo envoyée (${String(Math.ceil(bytes / 1024))} Ko)`
          : 'Photo proposée · en attente de validation',
      );
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function suggest() {
    setBusy(true);
    try {
      const r = await s.call<{ suggestions: Suggestion[] }>(
        `/club/catalog/photo-suggestions?q=${encodeURIComponent(product.name)}`,
      );
      setSuggestions(r.suggestions);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function pickSuggestion(x: Suggestion) {
    try {
      const path =
        x.kind === 'library'
          ? `/api/club/library/images/${x.id}`
          : `/api/club/catalog/external-image?u=${encodeURIComponent(x.url)}`;
      await send(await fetchImage(path, s.tokens?.accessToken ?? null));
    } catch (e) {
      toast('error', errorText(e));
    }
  }
  async function decide(photoId: string, reason?: string) {
    setBusy(true);
    try {
      if (reason === undefined)
        await svc.capture('product.photo', { productId: product.id, photo: { photoId } });
      else await svc.capture('product.photo_refuse', { photoId, reason });
      toast('pending', reason === undefined ? 'Photo acceptée' : 'Photo refusée');
      setRefuse(null);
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
  const fileInput = (
    ref: React.RefObject<HTMLInputElement | null>,
    label: string,
    cam: boolean,
  ) => (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      {...(cam ? { capture: 'environment' as const } : {})}
      hidden
      aria-label={`${label} · ${product.name}`}
      onChange={(e) => {
        const f = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (f) void send(f);
      }}
    />
  );

  return (
    <div className="nx-stack" data-product-photo>
      <div className="nx-row" style={{ gap: 14, alignItems: 'center' }}>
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
              ? rights.catalog
                ? 'Nouvelle photo · en attente de confirmation'
                : 'Photo proposée · en attente de validation'
              : product.photo?.kind === 'club'
                ? 'Photo de l’établissement'
                : product.photo
                  ? 'Illustration NOCTIS par défaut'
                  : 'Vignette par défaut'}
          </span>
          {can && (
            <div className="nx-row nx-row--wrap" style={{ gap: 8 }}>
              <Button
                variant="secondary"
                icon="plus"
                busy={busy}
                onClick={() => camera.current?.click()}
              >
                Prendre une photo
              </Button>
              <Button
                variant="secondary"
                icon="download"
                disabled={busy}
                onClick={() => gallery.current?.click()}
              >
                Galerie
              </Button>
              <Button
                variant="ghost"
                icon="sparkle"
                disabled={busy || !online}
                onClick={() => void suggest()}
              >
                Suggestions
              </Button>
              {rights.catalog && product.photo?.kind === 'club' && (
                <Button variant="ghost" disabled={busy} onClick={() => void reset()}>
                  Illustration par défaut
                </Button>
              )}
              {fileInput(camera, 'Prendre une photo', true)}
              {fileInput(gallery, 'Importer depuis la galerie', false)}
            </div>
          )}
        </div>
      </div>
      {suggestions && (
        <div className="nx-stack nx-stack--sm" data-photo-suggestions>
          {suggestions.length === 0 ? (
            <p className="nx-subtle">
              Aucune suggestion. Prenez une photo ou gardez l’illustration par défaut.
            </p>
          ) : (
            <>
              <p className="nx-subtle">
                Choisissez une image : elle est recompressée sur ce téléphone avant l’envoi.
              </p>
              <div className="nx-suggests">
                {suggestions.map((x) => (
                  <SuggestionTile
                    key={x.kind === 'library' ? x.id : x.url}
                    s={x}
                    onPick={() => void pickSuggestion(x)}
                  />
                ))}
              </div>
              {suggestions.some((x) => x.kind === 'external') && (
                <p className="nx-subtle">
                  Sources externes autorisées par NOCTIS ; licence indiquée par chaque source.
                </p>
              )}
            </>
          )}
        </div>
      )}
      {rights.catalog && (product.proposedPhotos?.length ?? 0) > 0 && (
        <div className="nx-stack nx-stack--sm" data-photo-proposals>
          <strong>Photos proposées par l’équipe</strong>
          {product.proposedPhotos?.map((photoId) => (
            <div key={photoId} className="nx-row" style={{ gap: 10, alignItems: 'center' }}>
              <ProductThumb
                small
                name={product.name}
                category={product.category}
                photo={{ kind: 'club', id: photoId }}
              />
              <Button
                variant="secondary"
                icon="check"
                disabled={busy}
                onClick={() => void decide(photoId)}
              >
                Accepter
              </Button>
              <Button
                variant="ghost"
                icon="x"
                disabled={busy}
                onClick={() => setRefuse({ photoId, reason: '' })}
              >
                Refuser
              </Button>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={refuse !== null}
        icon="x"
        tone="danger"
        title="Refuser la photo"
        confirmLabel="Refuser"
        busy={busy}
        confirmDisabled={(refuse?.reason.trim().length ?? 0) < 3}
        onCancel={() => setRefuse(null)}
        onConfirm={() => refuse && void decide(refuse.photoId, refuse.reason.trim())}
      >
        {refuse && (
          <TextField
            label="Motif"
            value={refuse.reason}
            maxLength={280}
            onValue={(v) => setRefuse({ ...refuse, reason: v })}
          />
        )}
      </ConfirmDialog>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ code-barres

interface BarcodeResult {
  match: 'local' | 'central' | 'external' | 'none';
  productId?: string;
  name?: string;
  item?: LibraryItem;
  source?: { name: string; licence: string };
  prefill?: {
    name: string;
    brand: string | null;
    volumeMl: number | null;
    barcode: string;
    imageUrl: string | null;
  };
}

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (o: { formats: string[] }) => Detector;
const detectorCtor = (): DetectorCtor | null =>
  (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector ?? null;

/** Lecture par la caméra (BarcodeDetector, si le navigateur le permet) ; sinon saisie manuelle. */
function ScanDialog({
  open,
  onCode,
  onClose,
}: {
  open: boolean;
  onCode: (c: string) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const Ctor = detectorCtor();
    if (!Ctor) {
      setError('Lecture par la caméra indisponible sur ce navigateur : saisissez les chiffres.');
      return;
    }
    const run = { stop: false };
    let stream: MediaStream | null = null;
    const det = new Ctor({ formats: ['ean_13', 'ean_8', 'upc_a'] });
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        while (!run.stop) {
          const found = await det.detect(video.current).catch(() => []);
          const code = found
            .map((f) => digits(f.rawValue))
            .find((c) => c.length >= 8 && c.length <= 14);
          if (code) {
            onCode(code);
            return;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        setError('Caméra indisponible : saisissez les chiffres sous le code-barres.');
      }
    })();
    return () => {
      run.stop = true;
      stream?.getTracks().forEach((t) => {
        t.stop();
      });
    };
  }, [open]);
  return (
    <ConfirmDialog
      open={open}
      icon="qr"
      title="Scanner un code-barres"
      confirmLabel="Fermer"
      onCancel={onClose}
      onConfirm={onClose}
    >
      {error ? (
        <p className="nx-subtle">{error}</p>
      ) : (
        <video ref={video} className="nx-scan" muted playsInline />
      )}
    </ConfirmDialog>
  );
}

/**
 * Code-barres du produit : saisie libre (toutes formules) ; recherche et lecture par la caméra en Pro. Le résultat
 * préremplit seulement : l'utilisateur vérifie puis enregistre.
 */
export function BarcodeField({
  value,
  onValue,
  lookup,
  onPrefill,
  onAdopted,
}: {
  value: string;
  onValue: (v: string) => void;
  lookup: boolean;
  onPrefill: (p: { name: string; volumeMl: number | null; brand: string | null }) => void;
  onAdopted: () => void;
}) {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const online = useOnline();
  const [scan, setScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BarcodeResult | null>(null);

  async function search(code: string) {
    if (code.length < 8) return;
    setBusy(true);
    try {
      setResult(await s.call<BarcodeResult>(`/club/catalog/barcode/${code}`));
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function adopt(item: LibraryItem) {
    setBusy(true);
    try {
      await svc.capture('catalog.adopt', {
        items: [{ catalogItemId: item.id, productId: uuidv7(), formatId: uuidv7() }],
      });
      toast('pending', `« ${item.name} » ajouté depuis la bibliothèque`);
      onAdopted();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nx-stack nx-stack--sm" data-barcode>
      <div className="nx-row" style={{ gap: 8, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <TextField
            label="Code-barres (facultatif)"
            inputMode="numeric"
            value={value}
            maxLength={14}
            onValue={(v) => {
              onValue(digits(v));
              setResult(null);
            }}
          />
        </div>
        {lookup && (
          <>
            <Button
              variant="secondary"
              icon="qr"
              aria-label="Scanner"
              disabled={!online}
              onClick={() => setScan(true)}
            />
            <Button
              variant="secondary"
              icon="search"
              busy={busy}
              disabled={!online || value.length < 8}
              onClick={() => void search(value)}
            >
              Rechercher
            </Button>
          </>
        )}
      </div>
      {result?.match === 'local' && (
        <Banner tone="info" title="Déjà dans votre catalogue">
          Ce code-barres appartient à « {result.name} ».
        </Banner>
      )}
      {result?.match === 'central' && result.item && (
        <Banner tone="info" title="Fiche NOCTIS disponible">
          <span className="nx-stack nx-stack--sm">
            <span>
              {result.item.name}
              {volume(result.item.volumeMl)} · {result.item.category}
            </span>
            <Button
              variant="secondary"
              busy={busy}
              onClick={() => result.item && void adopt(result.item)}
            >
              Ajouter depuis la bibliothèque
            </Button>
          </span>
        </Banner>
      )}
      {result?.match === 'external' && result.prefill && (
        <Banner tone="pending" title="Informations trouvées · à vérifier">
          <span className="nx-stack nx-stack--sm">
            <span>
              {result.prefill.name}
              {result.prefill.brand ? ` · ${result.prefill.brand}` : ''}
              {volume(result.prefill.volumeMl)} — source : {result.source?.name} (
              {result.source?.licence})
            </span>
            <Button
              variant="secondary"
              onClick={() => {
                if (result.prefill) onPrefill(result.prefill);
                setResult(null);
              }}
            >
              Utiliser ces informations
            </Button>
          </span>
        </Banner>
      )}
      {result?.match === 'none' && (
        <p className="nx-subtle">Aucune information trouvée : complétez la fiche.</p>
      )}
      <ScanDialog
        open={scan}
        onClose={() => setScan(false)}
        onCode={(c) => {
          setScan(false);
          onValue(c);
          void search(c);
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------- mise à jour et proposition au catalogue central

/** Fiche centrale mise à jour : les personnalisations locales sont conservées. */
export function CatalogUpdate({
  productId,
  overrides,
}: {
  productId: string;
  overrides: string[];
}) {
  const svc = useService();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Banner tone="info" title="Mise à jour de la fiche NOCTIS">
      <span className="nx-stack nx-stack--sm">
        <span>
          {overrides.length
            ? 'Vos personnalisations (nom, catégorie) seront conservées.'
            : 'Le nom et la catégorie suivront la fiche commune.'}
        </span>
        <Button
          variant="secondary"
          icon="refresh"
          busy={busy}
          onClick={() => {
            setBusy(true);
            svc
              .capture('catalog.refresh', { productId })
              .then(() => {
                toast('pending', 'Mise à jour envoyée');
              })
              .catch((e: unknown) => {
                toast('error', errorText(e));
              })
              .finally(() => {
                setBusy(false);
              });
          }}
        >
          Appliquer la mise à jour
        </Button>
      </span>
    </Banner>
  );
}

interface Proposal {
  id: string;
  name: string;
  status: 'pending' | 'accepted' | 'rejected';
  reason: string | null;
}

/** Proposition volontaire d'un produit local au catalogue NOCTIS : identité seule, jamais de prix ni de stock. */
export function ProposeCentral({
  product,
}: {
  product: {
    id: string;
    name: string;
    category: string;
    stockUnit: 'bottle' | 'can' | 'unit';
    volumeMl: number | null;
    barcode: string | null;
    photo: PhotoRef | null;
  };
}) {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [brand, setBrand] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<Proposal[]>([]);
  useEffect(() => {
    if (!online) return;
    s.call<{ proposals: Proposal[] }>('/club/catalog/proposals')
      .then((r) => setMine(r.proposals))
      .catch(() => undefined);
  }, [online, open]);
  const sent = mine.find((p) => p.name === product.name);

  async function propose() {
    setBusy(true);
    try {
      const image =
        product.photo?.kind === 'club'
          ? await photoBase64(product.photo, s.tokens?.accessToken ?? null)
          : null;
      await svc.capture('catalog.propose', {
        proposalId: uuidv7(),
        name: product.name,
        category: product.category,
        stockUnit: product.stockUnit,
        ...(product.volumeMl ? { volumeMl: product.volumeMl } : {}),
        ...(brand.trim() ? { brand: brand.trim() } : {}),
        ...(product.barcode ? { barcode: product.barcode } : {}),
        ...(image ? { image } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      toast('pending', 'Proposition envoyée à NOCTIS');
      setOpen(false);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nx-stack nx-stack--sm" data-propose>
      {sent ? (
        <span className="nx-row" style={{ gap: 8 }}>
          <span className="nx-subtle">Proposé au catalogue NOCTIS</span>
          <StatePill
            tone={
              sent.status === 'accepted'
                ? 'ready'
                : sent.status === 'rejected'
                  ? 'alert'
                  : 'progress'
            }
          >
            {sent.status === 'accepted'
              ? 'Accepté'
              : sent.status === 'rejected'
                ? 'Refusé'
                : 'En attente'}
          </StatePill>
        </span>
      ) : (
        <Button variant="ghost" icon="send" onClick={() => setOpen(true)}>
          Proposer au catalogue NOCTIS
        </Button>
      )}
      {sent?.status === 'rejected' && sent.reason && (
        <p className="nx-subtle">Motif : {sent.reason}</p>
      )}
      <ConfirmDialog
        open={open}
        icon="send"
        title="Proposer au catalogue NOCTIS"
        confirmLabel="Envoyer la proposition"
        busy={busy}
        onCancel={() => setOpen(false)}
        onConfirm={() => void propose()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          <p className="nx-subtle">
            Seules l’identité du produit et sa photo sont envoyées ; vos prix, stocks et ventes
            restent privés. NOCTIS vérifie avant toute publication.
          </p>
          <p>
            <strong>{product.name}</strong>
            {volume(product.volumeMl)} · {product.category}
            {product.barcode ? ` · ${product.barcode}` : ''}
          </p>
          <TextField label="Marque (facultatif)" value={brand} maxLength={60} onValue={setBrand} />
          <TextField label="Remarque (facultatif)" value={note} maxLength={280} onValue={setNote} />
        </div>
      </ConfirmDialog>
    </div>
  );
}
