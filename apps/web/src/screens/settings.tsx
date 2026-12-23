// Lot 1, étape 1.7 — réglages de l'établissement : comptoirs, magasins et frigos (S10), catalogue (S21, S34 ;
// maquette 134), équipe et invitations (maquette 163), lien de procédure assistée (06f). Écritures par le
// journal d'opérations (hors ligne possible) ; rien n'est supprimé, on désactive. Espaces et tables : /salle.
import {
  DEFAULT_COUNTRY,
  checkPhone,
  toE164,
  type OperationType,
  type Payload,
} from '@noctis/domain';
import { BusinessRulesCard } from './rules.tsx';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  Chips,
  ConfirmDialog,
  EmptyState,
  Icon,
  ListItem,
  ListToolbar,
  SelectField,
  Pagination,
  pageOf,
  PhoneField,
  Segmented,
  Skeleton,
  StatePill,
  Tabs,
  TextAreaField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useState } from 'react';
import { ApiFailure, errorText } from '../lib/api.ts';
import { uuidv7 } from '../lib/device.ts';
import { useListState } from '../lib/list-state.ts';
import { go } from '../lib/router.tsx';
import { count } from '../lib/text.ts';
import { categoryChips, categoryLabel, categoryText, inCategory } from '../lib/categories.ts';
import { fgText, useService } from '../lib/service.tsx';
import type { PhotoRef } from '@noctis/sync/service';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import {
  BarcodeField,
  CatalogUpdate,
  LibraryDialog,
  ProductPhotoField,
  ProposeCentral,
  useCatalogRights,
  type CatalogRights,
} from './catalog-library.tsx';
import { AppShell, useGuard } from './home.tsx';
import { ProductThumb } from './product-thumb.tsx';
import { PageHead, PendingStrip } from './service-ui.tsx';

interface Config {
  role: string | null;
  storeroomMode?: 'simple' | 'dual';
  remainderMode?: 'strict' | 'flexible';
  counters: { id: string; name: string; defaultAreaId: string | null; active: boolean }[];
  locations: {
    id: string;
    kind: 'storeroom' | 'fridge' | 'counter_shelf';
    counterId: string | null;
    name: string;
    active: boolean;
  }[];
  products: {
    id: string;
    name: string;
    category: string;
    subcategory: string | null;
    stockUnit: 'bottle' | 'can' | 'unit';
    volumeMl: number | null;
    active: boolean;
    catalogItemId: string | null;
    photo: PhotoRef | null;
    barcode: string | null;
    overrides: string[];
    catalogUpdate: boolean;
    proposedPhotos: string[];
  }[];
  formats: {
    id: string;
    productId: string;
    label: string;
    kind: string;
    unitsOut: number | null;
    doseMl: number | null;
    active: boolean;
    priceFg: number | null;
    priceSince: string | null;
    specialPrices: number;
  }[];
  team: { memberId: string; name: string; status: string; role: string | null }[];
  invitations: { id: string; role: string; name: string | null; expiresAt: string }[];
}

type Tab = 'places' | 'catalog';
const CONFIG_OPS = [
  'counter.save',
  'location.save',
  'product.save',
  'format.save',
  'price.set',
  'catalog.adopt',
  'product.photo',
  'club.storeroom_mode',
  'club.remainder_mode',
] as const;
const UNIT_LABEL = { bottle: 'Bouteille', can: 'Canette', unit: 'Unité' } as const;

/** Lecture de la configuration, rechargée dès qu'une saisie de réglage est confirmée par le serveur. */
function useConfig() {
  const s = useSession();
  const sync = useSync();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [error, setError] = useState<string | null>(null);
  const confirmed = sync.items.filter(
    (o) => o.status === 'received' && (CONFIG_OPS as readonly string[]).includes(o.type),
  ).length;
  const load = () =>
    s
      .call<Config>('/club/config')
      .then((c) => {
        setCfg(c);
        setError(null);
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiFailure && e.offline ? 'offline' : errorText(e)),
      );
  useEffect(() => {
    if (s.tokens) void load();
  }, [s.tokens?.accessToken, confirmed]);
  return { cfg, error, reload: load };
}

export function SettingsScreen() {
  useGuard();
  const { cfg, error } = useConfig();
  const [tab, setTab] = useState<Tab>('places');
  const canEdit = cfg?.role === 'owner' || cfg?.role === 'partner';
  const rights = useCatalogRights(cfg?.role ?? null);
  return (
    <AppShell title="Réglages">
      <div className="nx-stack nx-stack--lg">
        <PageHead
          eyebrow="Établissement"
          title="Réglages"
          action={
            <Button variant="secondary" icon="table" onClick={() => go('/salle')}>
              Espaces et tables
            </Button>
          }
        />
        <PendingStrip types={CONFIG_OPS} />
        {error ? (
          <Banner
            tone={error === 'offline' ? 'offline' : 'error'}
            title={error === 'offline' ? 'Hors ligne' : 'Lecture impossible'}
          >
            {error === 'offline'
              ? 'Les réglages s’affichent avec le réseau. Vos saisies restent sur ce téléphone.'
              : error}
          </Banner>
        ) : !cfg ? (
          <div className="nx-stack">
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </div>
        ) : (
          <>
            {!canEdit && (
              <Banner tone="info" title={rights.catalog ? 'Gestion du catalogue' : 'Lecture seule'}>
                {rights.catalog
                  ? 'Vous gérez le catalogue ; les autres réglages sont modifiés par le patron.'
                  : rights.proposePhoto
                    ? 'Vous pouvez proposer des photos de produits ; le reste est modifié par le patron.'
                    : 'Les réglages sont modifiés par le patron. L’équipe se gère dans « Équipe ».'}
              </Banner>
            )}
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'places', label: 'Comptoirs et stockage' },
                { value: 'catalog', label: 'Catalogue' },
              ]}
            />
            {tab === 'places' && <Places cfg={cfg} canEdit={canEdit} />}
            {tab === 'catalog' && <Catalog cfg={cfg} rights={rights} />}
          </>
        )}
      </div>
    </AppShell>
  );
}

/** Saisie par le journal d'opérations, avec retour à l'utilisateur. */
function useCapture() {
  const svc = useService();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function run<T extends OperationType>(type: T, payload: Payload<T>, done: string) {
    setBusy(true);
    try {
      await svc.capture(type, payload);
      toast('pending', done);
      return true;
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

// ============================================================================ comptoirs et stockage (S10)
interface PlaceDraft {
  what: 'counter' | 'storeroom' | 'fridge';
  id: string;
  counterId?: string;
  name: string;
  active: boolean;
  isNew: boolean;
}

function Places({ cfg, canEdit }: { cfg: Config; canEdit: boolean }) {
  const [draft, setDraft] = useState<PlaceDraft | null>(null);
  const { busy, run } = useCapture();
  const storerooms = cfg.locations.filter((l) => l.kind === 'storeroom');
  async function save() {
    if (!draft?.name.trim()) return;
    const name = draft.name.trim();
    const okay =
      draft.what === 'counter'
        ? await run(
            'counter.save',
            {
              counterId: draft.id,
              name,
              active: draft.active,
              ...(draft.isNew ? { shelfId: uuidv7() } : {}),
            },
            `Comptoir « ${name} » envoyé`,
          )
        : await run(
            'location.save',
            {
              locationId: draft.id,
              kind: draft.what,
              ...(draft.counterId ? { counterId: draft.counterId } : {}),
              name,
              active: draft.active,
            },
            `${draft.what === 'fridge' ? 'Frigo' : 'Magasin'} « ${name} » envoyé`,
          );
    if (okay) setDraft(null);
  }
  const edit = (d: Omit<PlaceDraft, 'isNew'>) => setDraft({ ...d, isNew: false });
  return (
    <div className="nx-stack nx-stack--lg">
      <div className="nx-grid">
        {cfg.counters.map((c) => {
          const fridges = cfg.locations.filter((l) => l.kind === 'fridge' && l.counterId === c.id);
          const shelf = cfg.locations.find(
            (l) => l.kind === 'counter_shelf' && l.counterId === c.id,
          );
          return (
            <Card
              key={c.id}
              title={c.name}
              action={
                canEdit ? (
                  <Button
                    variant="ghost"
                    icon="pencil"
                    onClick={() =>
                      edit({ what: 'counter', id: c.id, name: c.name, active: c.active })
                    }
                  >
                    Modifier
                  </Button>
                ) : undefined
              }
            >
              <div className="nx-stack">
                {!c.active && <Badge tone="neutral">Désactivé</Badge>}
                <ul className="nx-list">
                  {shelf && (
                    <li>
                      <ListItem
                        icon={<Icon name="bottle" />}
                        title={shelf.name}
                        subtitle="Étagère"
                      />
                    </li>
                  )}
                  {fridges.map((f) => (
                    <li key={f.id}>
                      <ListItem
                        icon={<Icon name="box" />}
                        title={f.name}
                        subtitle={f.active ? 'Frigo' : 'Frigo désactivé'}
                        {...(canEdit
                          ? {
                              onClick: () =>
                                edit({
                                  what: 'fridge',
                                  id: f.id,
                                  counterId: c.id,
                                  name: f.name,
                                  active: f.active,
                                }),
                            }
                          : {})}
                      />
                    </li>
                  ))}
                </ul>
                {canEdit && (
                  <Button
                    variant="secondary"
                    icon="plus"
                    disabled={!c.active}
                    onClick={() =>
                      setDraft({
                        what: 'fridge',
                        id: uuidv7(),
                        counterId: c.id,
                        name: `Frigo · ${c.name}`,
                        active: true,
                        isNew: true,
                      })
                    }
                  >
                    Ajouter un frigo
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
        {/* D100 : règles de gestion (remplace les réglages « Approvisionnement » et « Contrôle des restes »). */}
        {(cfg.role === 'owner' || cfg.role === 'partner' || cfg.role === 'head_manager') && (
          <BusinessRulesCard />
        )}
        <Card title="Magasins">
          {storerooms.length === 0 ? (
            <p className="nx-subtle">Aucun magasin.</p>
          ) : (
            <ul className="nx-list">
              {storerooms.map((l) => (
                <li key={l.id}>
                  <ListItem
                    icon={<Icon name="building" />}
                    title={l.name}
                    subtitle={l.active ? 'Magasin' : 'Magasin désactivé'}
                    {...(canEdit
                      ? {
                          onClick: () =>
                            edit({ what: 'storeroom', id: l.id, name: l.name, active: l.active }),
                        }
                      : {})}
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {canEdit && (
        <div className="nx-row nx-row--wrap" style={{ gap: 12 }}>
          <Button
            size="lg"
            icon="plus"
            onClick={() =>
              setDraft({ what: 'counter', id: uuidv7(), name: '', active: true, isNew: true })
            }
          >
            Ajouter un comptoir
          </Button>
          <Button
            size="lg"
            variant="secondary"
            icon="plus"
            onClick={() =>
              setDraft({ what: 'storeroom', id: uuidv7(), name: '', active: true, isNew: true })
            }
          >
            Ajouter un magasin
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={draft !== null}
        icon={
          draft?.what === 'counter' ? 'register' : draft?.what === 'fridge' ? 'box' : 'building'
        }
        title={
          draft
            ? `${draft.isNew ? 'Nouveau' : 'Modifier le'} ${
                draft.what === 'counter'
                  ? 'comptoir'
                  : draft.what === 'fridge'
                    ? 'frigo'
                    : 'magasin'
              }`
            : ''
        }
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={!draft?.name.trim()}
        onCancel={() => setDraft(null)}
        onConfirm={() => void save()}
      >
        {draft && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Nom"
              value={draft.name}
              onValue={(v) => setDraft({ ...draft, name: v })}
              maxLength={60}
              placeholder={draft.what === 'counter' ? 'Ex. : Bar terrasse' : undefined}
            />
            {draft.what === 'counter' && draft.isNew && (
              <p className="nx-field__hint">Son étagère est créée avec lui.</p>
            )}
            {!draft.isNew && (
              <Checkbox
                checked={draft.active}
                onChange={(v) => setDraft({ ...draft, active: v })}
                label="Actif"
                description="Rien n’est supprimé. Un comptoir dont la caisse est ouverte, ou un emplacement qui contient du stock, reste actif."
              />
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

// ============================================================================ catalogue (S21, S34 ; maquette 134)
interface ProductDraft {
  id: string;
  name: string;
  category: string;
  subcategory: string;
  stockUnit: 'bottle' | 'can' | 'unit';
  volume: string;
  barcode: string;
  barcode0: string;
  active: boolean;
  isNew: boolean;
}
const doseKind = (k: string): FormatDraft['kind'] =>
  k === 'shot' || k === 'double' || k === 'custom' ? k : 'glass';

interface FormatDraft {
  id: string;
  productId: string;
  label: string;
  units: string;
  /** 3.4 (S21) : vente à la dose ('' = vente à l'unité). */
  sale: 'unit' | 'dose';
  kind: 'glass' | 'shot' | 'double' | 'custom';
  dose: string;
  volumeMl: number | null;
  price: string;
  active: boolean;
  isNew: boolean;
}

const DOSE_KINDS = [
  { value: 'glass', label: 'Verre' },
  { value: 'shot', label: 'Shot' },
  { value: 'double', label: 'Double' },
  { value: 'custom', label: 'Libre' },
] as const;

const amountOf = (v: string) => Number(v.replace(/\D/g, '') || '0');

function Catalog({ cfg, rights }: { cfg: Config; rights: CatalogRights }) {
  const canEdit = rights.catalog;
  const canPrice = rights.prices;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [sel, setSel] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [product, setProduct] = useState<ProductDraft | null>(null);
  const [library, setLibrary] = useState(false);
  const [format, setFormat] = useState<FormatDraft | null>(null);
  const [price, setPrice] = useState<{
    formatId: string;
    label: string;
    value: string;
    from: string;
  } | null>(null);
  const { busy, run } = useCapture();
  const categories = useMemo(
    () =>
      [...new Set(cfg.products.map((p) => p.category))].sort((a, b) => a.localeCompare(b, 'fr')),
    [cfg.products],
  );
  const list = cfg.products.filter(
    (p) =>
      inCategory(p, category) &&
      (p.name.toLowerCase().includes(query.trim().toLowerCase()) ||
        categoryText(p).includes(query.trim().toLowerCase())),
  );
  const shown = pageOf(list, page, size);
  const current = cfg.products.find((p) => p.id === sel) ?? shown[0] ?? null;
  const formatsOf = (id: string) => cfg.formats.filter((f) => f.productId === id);

  async function saveProduct() {
    if (!product?.name.trim() || !product.category.trim()) return;
    const vol = amountOf(product.volume);
    const okay = await run(
      'product.save',
      {
        productId: product.id,
        name: product.name.trim(),
        category: product.category.trim(),
        subcategory: product.subcategory.trim() || null,
        stockUnit: product.stockUnit,
        ...(vol > 0 ? { volumeMl: vol } : {}),
        ...(product.barcode !== product.barcode0
          ? { barcode: product.barcode.length >= 8 ? product.barcode : null }
          : {}),
        active: product.active,
      },
      `Produit « ${product.name.trim()} » envoyé`,
    );
    if (okay) {
      setSel(product.id);
      setProduct(null);
    }
  }
  async function saveFormat() {
    if (!format?.label.trim()) return;
    const okay = await run(
      'format.save',
      {
        formatId: format.id,
        productId: format.productId,
        label: format.label.trim(),
        ...(format.sale === 'dose'
          ? { doseMl: amountOf(format.dose), kind: format.kind }
          : { unitsOut: Math.max(1, Math.min(48, amountOf(format.units) || 1)) }),
        active: format.active,
      },
      `Format « ${format.label.trim()} » envoyé`,
    );
    if (okay && format.isNew && amountOf(format.price) > 0)
      await run(
        'price.set',
        { priceId: uuidv7(), saleFormatId: format.id, priceFg: amountOf(format.price) },
        `Prix de « ${format.label.trim()} » envoyé`,
      );
    if (okay) setFormat(null);
  }
  async function savePrice() {
    if (!price || amountOf(price.value) <= 0) return;
    const okay = await run(
      'price.set',
      {
        priceId: uuidv7(),
        saleFormatId: price.formatId,
        priceFg: amountOf(price.value),
        ...(price.from ? { validFrom: new Date(price.from).toISOString() } : {}),
      },
      price.from
        ? `Prix de « ${price.label} » programmé`
        : `Nouveau prix de « ${price.label} » envoyé`,
    );
    if (okay) setPrice(null);
  }

  return (
    <div className="nx-stack nx-stack--lg">
      <div className="nx-row nx-row--wrap" style={{ gap: 12 }}>
        <div style={{ flex: '1 1 260px' }}>
          <TextField
            label="Rechercher une boisson"
            icon="search"
            value={query}
            onValue={(v) => {
              setQuery(v);
              setPage(1);
            }}
            placeholder="Nom du produit"
          />
        </div>
        {canEdit && (
          <Button
            size="lg"
            icon="plus"
            onClick={() =>
              setProduct({
                id: uuidv7(),
                name: '',
                category: category === 'all' ? '' : (category.split(' / ')[0] ?? ''),
                subcategory: category.split(' / ')[1] ?? '',
                stockUnit: 'bottle',
                volume: '',
                barcode: '',
                barcode0: '',
                active: true,
                isNew: true,
              })
            }
          >
            Ajouter une boisson
          </Button>
        )}
        {canEdit && (
          <Button size="lg" variant="secondary" icon="bottle" onClick={() => setLibrary(true)}>
            Bibliothèque NOCTIS
          </Button>
        )}
        <LibraryDialog open={library} canPrice={canPrice} onClose={() => setLibrary(false)} />
      </div>
      <Chips
        label="Catégorie"
        value={category}
        onChange={(c) => {
          setCategory(c);
          setPage(1);
        }}
        items={[
          { value: 'all', label: 'Toutes', count: cfg.products.length },
          ...categoryChips(cfg.products, category, categories),
        ]}
      />
      <div className="nx-split">
        <Card title="Produits">
          {list.length === 0 ? (
            <EmptyState icon="bottle" title="Aucun produit" />
          ) : (
            <div className="nx-rows" data-catalog="products">
              {shown.map((p) => {
                const base = formatsOf(p.id).find((f) => f.active && f.priceFg !== null);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="nx-orow"
                    aria-current={current?.id === p.id || undefined}
                    onClick={() => setSel(p.id)}
                  >
                    <ProductThumb small name={p.name} category={p.category} photo={p.photo} />
                    <span>
                      <span className="nx-orow__title">{p.name}</span>
                      <span className="nx-orow__sub" style={{ display: 'block' }}>
                        {categoryLabel(p)}
                        {p.volumeMl ? ` · ${volumeText(p.volumeMl)}` : ''}
                        {p.active ? '' : ' · désactivé'}
                      </span>
                    </span>
                    <span className="nx-orow__end">
                      {base && base.priceFg !== null ? (
                        <StatePill tone="ready">{fgText(base.priceFg)}</StatePill>
                      ) : (
                        <StatePill tone="alert">Sans prix</StatePill>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {list.length > 10 && (
            <div style={{ marginTop: 16 }}>
              <Pagination
                page={Math.min(page, Math.max(1, Math.ceil(list.length / size)))}
                size={size}
                total={list.length}
                onPage={setPage}
                onSize={(n) => {
                  setSize(n);
                  setPage(1);
                }}
                noun={['produit', 'produits']}
              />
            </div>
          )}
        </Card>
        <div className="nx-split__detail">
          {current && (
            <Card
              title={`${current.name}${current.volumeMl ? ` · ${volumeText(current.volumeMl)}` : ''}`}
              action={current.active ? undefined : <Badge tone="neutral">Désactivé</Badge>}
            >
              <div className="nx-stack">
                <ProductPhotoField product={current} rights={rights} />
                {canEdit && current.catalogUpdate && (
                  <CatalogUpdate productId={current.id} overrides={current.overrides} />
                )}
                <p className="nx-muted">
                  {current.category} · stock en {UNIT_LABEL[current.stockUnit].toLowerCase()}s
                  {current.catalogItemId
                    ? ' · fiche de la bibliothèque NOCTIS'
                    : ' · produit local'}
                  {current.barcode ? ` · code-barres ${current.barcode}` : ''}
                </p>
                {!current.catalogItemId && rights.proposeCentral && (
                  <ProposeCentral product={current} />
                )}
                <ul className="nx-list" data-catalog="formats">
                  {formatsOf(current.id).map((f) => (
                    <li key={f.id}>
                      <ListItem
                        icon={<Icon name="bottle" />}
                        title={f.label}
                        subtitle={[
                          f.doseMl
                            ? `dose de ${String(f.doseMl)} ml`
                            : f.unitsOut && f.unitsOut > 1
                              ? `${String(f.unitsOut)} unités sorties`
                              : '',
                          f.specialPrices > 0
                            ? `${String(f.specialPrices)} tarif${f.specialPrices > 1 ? 's' : ''} par espace ou carré VIP`
                            : '',
                          f.active ? '' : 'désactivé',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        end={
                          canEdit || canPrice ? (
                            <span className="nx-row" style={{ gap: 8 }}>
                              <Button
                                variant="secondary"
                                icon="coins"
                                disabled={!canPrice}
                                aria-label={`Nouveau prix · ${f.label}`}
                                onClick={() =>
                                  setPrice({
                                    formatId: f.id,
                                    label: f.label,
                                    value: f.priceFg ? String(f.priceFg) : '',
                                    from: '',
                                  })
                                }
                              >
                                {f.priceFg !== null ? fgText(f.priceFg) : 'Fixer le prix'}
                              </Button>
                              {canEdit && (
                                <Button
                                  variant="ghost"
                                  icon="pencil"
                                  aria-label={`Modifier le format ${f.label}`}
                                  onClick={() =>
                                    setFormat({
                                      id: f.id,
                                      productId: current.id,
                                      label: f.label,
                                      units: String(f.unitsOut ?? 1),
                                      sale: f.doseMl ? 'dose' : 'unit',
                                      kind: doseKind(f.kind),
                                      dose: f.doseMl ? String(f.doseMl) : '',
                                      volumeMl: current.volumeMl,
                                      price: '',
                                      active: f.active,
                                      isNew: false,
                                    })
                                  }
                                />
                              )}
                            </span>
                          ) : (
                            <span className="nx-orow__amount">
                              {f.priceFg !== null ? fgText(f.priceFg) : '—'}
                            </span>
                          )
                        }
                      />
                    </li>
                  ))}
                </ul>
                {canEdit && (
                  <div className="nx-row nx-row--wrap" style={{ gap: 10 }}>
                    <Button
                      variant="secondary"
                      icon="plus"
                      disabled={!current.active}
                      onClick={() =>
                        setFormat({
                          id: uuidv7(),
                          productId: current.id,
                          label: current.volumeMl
                            ? `${current.name} ${volumeText(current.volumeMl)}`
                            : current.name,
                          units: '1',
                          sale: 'unit',
                          kind: 'glass',
                          dose: '',
                          volumeMl: current.volumeMl,
                          price: '',
                          active: true,
                          isNew: true,
                        })
                      }
                    >
                      Ajouter un format
                    </Button>
                    <Button
                      block
                      icon="pencil"
                      onClick={() =>
                        setProduct({
                          id: current.id,
                          name: current.name,
                          category: current.category,
                          subcategory: current.subcategory ?? '',
                          stockUnit: current.stockUnit,
                          volume: current.volumeMl ? String(current.volumeMl) : '',
                          barcode: current.barcode ?? '',
                          barcode0: current.barcode ?? '',
                          active: current.active,
                          isNew: false,
                        })
                      }
                    >
                      Modifier la fiche
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={product !== null}
        icon="bottle"
        title={product?.isNew ? 'Nouvelle boisson' : 'Modifier la fiche'}
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={!product?.name.trim() || !product.category.trim()}
        onCancel={() => setProduct(null)}
        onConfirm={() => void saveProduct()}
      >
        {product && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Nom"
              value={product.name}
              onValue={(v) => setProduct({ ...product, name: v })}
              maxLength={80}
            />
            <TextField
              label="Catégorie"
              value={product.category}
              onValue={(v) => setProduct({ ...product, category: v })}
              maxLength={40}
              list="nx-categories"
              placeholder="Ex. : Bières"
            />
            <TextField
              label="Sous-catégorie (facultatif)"
              value={product.subcategory}
              onValue={(v) => setProduct({ ...product, subcategory: v })}
              maxLength={40}
              list="nx-subcategories"
              placeholder="Ex. : Vermouth"
            />
            <datalist id="nx-subcategories">
              {[
                ...new Set(
                  cfg.products
                    .filter((p) => p.category === product.category.trim() && p.subcategory)
                    .map((p) => p.subcategory ?? ''),
                ),
              ].map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
            <datalist id="nx-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <Segmented
              label="Unité de stock"
              value={product.stockUnit}
              onChange={(v) => product.isNew && setProduct({ ...product, stockUnit: v })}
              options={(['bottle', 'can', 'unit'] as const).map((u) => ({
                value: u,
                label: UNIT_LABEL[u],
              }))}
            />
            <TextField
              label="Volume (ml, facultatif)"
              inputMode="numeric"
              value={product.volume}
              disabled={!product.isNew}
              onValue={(v) => setProduct({ ...product, volume: v.replace(/\D/g, '') })}
              hint={
                product.isNew
                  ? 'Unité et volume sont figés après la création.'
                  : 'Figés : pour les changer, désactivez ce produit et créez-en un nouveau.'
              }
            />
            <BarcodeField
              value={product.barcode}
              onValue={(v) => setProduct({ ...product, barcode: v })}
              lookup={rights.barcode}
              onPrefill={(p) =>
                setProduct({
                  ...product,
                  name: product.name || p.name,
                  volume: product.isNew && p.volumeMl ? String(p.volumeMl) : product.volume,
                })
              }
              onAdopted={() => setProduct(null)}
            />
            {!product.isNew && (
              <Checkbox
                checked={product.active}
                onChange={(v) => setProduct({ ...product, active: v })}
                label="Produit actif"
                description="Désactivé, il n’apparaît plus à la prise de commande. Les lignes déjà commandées ne changent pas."
              />
            )}
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={format !== null}
        icon="bottle"
        title={format?.isNew ? 'Nouveau format de vente' : 'Modifier le format'}
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={
          !format?.label.trim() ||
          (format.sale === 'dose' &&
            !(amountOf(format.dose) > 0 && amountOf(format.dose) <= (format.volumeMl ?? 0)))
        }
        onCancel={() => setFormat(null)}
        onConfirm={() => void saveFormat()}
      >
        {format && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Libellé"
              value={format.label}
              onValue={(v) => setFormat({ ...format, label: v })}
              maxLength={80}
            />
            {format.isNew && format.volumeMl !== null && (
              <Segmented
                label="Mode de vente"
                value={format.sale}
                onChange={(v) => setFormat({ ...format, sale: v })}
                options={[
                  { value: 'unit', label: 'À l’unité' },
                  { value: 'dose', label: 'À la dose' },
                ]}
              />
            )}
            {format.sale === 'unit' ? (
              <TextField
                label="Unités sorties du stock par vente"
                inputMode="numeric"
                value={format.units}
                disabled={!format.isNew}
                onValue={(v) => setFormat({ ...format, units: v.replace(/\D/g, '') })}
                hint={
                  format.volumeMl === null
                    ? 'Pour vendre au verre ou au shot, indiquez d’abord le volume de la bouteille.'
                    : undefined
                }
              />
            ) : (
              <>
                <Chips
                  label="Type de dose"
                  value={format.kind}
                  onChange={(v) => setFormat({ ...format, kind: doseKind(v) })}
                  items={DOSE_KINDS}
                />
                <TextField
                  label="Dose servie (ml)"
                  inputMode="numeric"
                  value={format.dose}
                  disabled={!format.isNew}
                  onValue={(v) => setFormat({ ...format, dose: v.replace(/\D/g, '') })}
                  hint={`Prélevée sur la bouteille entamée (${String(format.volumeMl ?? 0)} ml). ${
                    amountOf(format.dose) > 0
                      ? `${String(Math.floor((format.volumeMl ?? 0) / amountOf(format.dose)))} doses par bouteille.`
                      : ''
                  }`}
                />
              </>
            )}
            {format.isNew && (
              <TextField
                label="Prix de vente standard (FG)"
                inputMode="numeric"
                value={format.price}
                onValue={(v) => setFormat({ ...format, price: v.replace(/\D/g, '') })}
              />
            )}
            {!format.isNew && (
              <Checkbox
                checked={format.active}
                onChange={(v) => setFormat({ ...format, active: v })}
                label="Format actif"
              />
            )}
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={price !== null}
        icon="coins"
        title={`Nouveau prix · ${price?.label ?? ''}`}
        confirmLabel="Appliquer"
        busy={busy}
        confirmDisabled={!price || amountOf(price.value) <= 0}
        onCancel={() => setPrice(null)}
        onConfirm={() => void savePrice()}
      >
        {price && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Prix de vente standard (FG)"
              inputMode="numeric"
              value={price.value}
              onValue={(v) => setPrice({ ...price, value: v.replace(/\D/g, '') })}
              hint={amountOf(price.value) > 0 ? fgText(amountOf(price.value)) : undefined}
            />
            {rights.schedulePrices && (
              <TextField
                label="À partir de (facultatif, formule Pro)"
                type="datetime-local"
                value={price.from}
                onValue={(v) => setPrice({ ...price, from: v })}
              />
            )}
            <p className="nx-field__hint">
              {price.from
                ? 'Prix programmé : l’ancien prix reste en vigueur jusqu’à cette heure.'
                : 'En vigueur dès l’enregistrement.'}{' '}
              Les boissons déjà commandées gardent leur prix.
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

const volumeText = (ml: number) => (ml % 10 === 0 ? `${String(ml / 10)} cl` : `${String(ml)} ml`);

const dateTimeText = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

// ============================================================================ plateforme : création d'un club (S80)
/** Super Admin : crée l'établissement, puis transmet au patron son lien d'invitation personnel. */
export function CreateClubCard() {
  const s = useSession();
  const toast = useToast();
  const empty = {
    name: '',
    entryRegime: 'free' as 'free' | 'paid',
    plan: 'standard' as 'standard' | 'pro',
    ownerName: '',
    ownerPhone: { country: DEFAULT_COUNTRY, national: '' },
    reason: '',
  };
  const [f, setF] = useState(empty);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ name: string; link: string; expiresAt: string } | null>(null);
  const phoneOk = checkPhone(f.ownerPhone) === 'ok';
  const valid = f.name.trim() && f.ownerName.trim() && f.reason.trim().length >= 3 && phoneOk;
  async function create() {
    setTouched(true);
    if (!valid) return;
    setBusy(true);
    try {
      const r = await s.call<{ name: string; invitation: { token: string; expiresAt: string } }>(
        '/platform/clubs',
        {
          name: f.name.trim(),
          entryRegime: f.entryRegime,
          plan: f.plan,
          ownerName: f.ownerName.trim(),
          ownerPhone: toE164(f.ownerPhone) ?? '',
          reason: f.reason.trim(),
        },
      );
      setDone({
        name: r.name,
        link: `${location.origin}${location.pathname}#/activer?code=${encodeURIComponent(r.invitation.token)}`,
        expiresAt: r.invitation.expiresAt,
      });
      setF(empty);
      setTouched(false);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Créer un établissement (S80)">
      {done ? (
        <div className="nx-stack">
          <Banner tone="confirmed" title={`« ${done.name} » est créé`}>
            En préparation. Transmettez ce lien au patron seulement : valable jusqu’au{' '}
            {dateTimeText(done.expiresAt)}, à usage unique.
          </Banner>
          <code className="nx-link-box" data-link>
            {done.link}
          </code>
          <div className="nx-row nx-row--wrap" style={{ gap: 10 }}>
            <Button
              icon="clipboard"
              onClick={() =>
                void navigator.clipboard
                  .writeText(done.link)
                  .then(() => toast('confirmed', 'Lien copié'))
                  .catch(() => toast('error', 'Copie impossible : sélectionnez le lien'))
              }
            >
              Copier le lien
            </Button>
            <Button variant="secondary" icon="plus" onClick={() => setDone(null)}>
              Créer un autre établissement
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="nx-stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <TextField
            label="Nom de l’établissement"
            icon="building"
            value={f.name}
            onValue={(v) => setF({ ...f, name: v })}
            maxLength={120}
            error={touched && !f.name.trim() ? 'Nom obligatoire.' : null}
          />
          <Segmented
            label="Régime d’entrée"
            value={f.entryRegime}
            onChange={(v) => setF({ ...f, entryRegime: v })}
            options={[
              { value: 'free', label: 'Entrée libre' },
              { value: 'paid', label: 'Entrée payante' },
            ]}
          />
          <Segmented
            label="Formule"
            value={f.plan}
            onChange={(v) => setF({ ...f, plan: v })}
            options={[
              { value: 'standard', label: 'Standard' },
              { value: 'pro', label: 'Pro' },
            ]}
          />
          <TextField
            label="Nom du patron"
            icon="user"
            value={f.ownerName}
            onValue={(v) => setF({ ...f, ownerName: v })}
            maxLength={120}
            error={touched && !f.ownerName.trim() ? 'Nom obligatoire.' : null}
          />
          <PhoneField
            label="Téléphone du patron"
            value={f.ownerPhone}
            onValue={(v) => setF({ ...f, ownerPhone: v })}
            error={touched && !phoneOk ? 'Numéro incomplet ou invalide.' : null}
          />
          <TextAreaField
            label="Motif"
            value={f.reason}
            onValue={(v) => setF({ ...f, reason: v })}
            maxLength={500}
            placeholder="Ex. : contrat signé le 20/12"
            error={touched && f.reason.trim().length < 3 ? 'Motif obligatoire.' : null}
          />
          <Button type="submit" size="lg" icon="send" busy={busy}>
            Créer et inviter le patron
          </Button>
        </form>
      )}
    </Card>
  );
}

// ============================================================================ plateforme : établissements
const CLUB_STATUS: Record<string, string> = {
  setup: 'En préparation',
  active: 'Actif',
  dormant: 'En sommeil',
  suspended: 'Suspendu',
  archived: 'Archivé',
};
const PHASE: Record<string, string> = {
  trial: 'Essai',
  active: 'Actif',
  grace: 'Période de grâce',
  read_only: 'Lecture seule',
  archived: 'Archivé',
};
type Phase = 'trial' | 'active' | 'grace' | 'read_only' | 'archived';
interface ClubRow {
  id: string;
  name: string;
  status: string;
  plan: string;
  phase: Phase;
  phaseEndsAt: string | null;
  demo: boolean;
}

/** D52 : établissements paginés côté serveur ; abonnement propre à chacun (phase et échéance). */
export function ClubsCard() {
  const s = useSession();
  const toast = useToast();
  const [st, set] = useListState({ q: '', status: '' }, 20);
  const [data, setData] = useState<{ total: number; rows: ClubRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<{
    row: ClubRow;
    phase: Phase;
    endsAt: string;
    reason: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const qs = new URLSearchParams({ page: String(st.page), size: String(st.size) });
  if (st.q) qs.set('q', st.q);
  if (st.status) qs.set('status', st.status);
  const load = () =>
    s
      .call<{ total: number; rows: ClubRow[] }>(`/platform/clubs?${qs.toString()}`)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, [qs.toString()]);
  async function save() {
    if (!edit || edit.reason.trim().length < 3) return;
    setBusy(true);
    try {
      await s.call(`/platform/clubs/${edit.row.id}/subscription/phase`, {
        phase: edit.phase,
        endsAt: edit.endsAt ? `${edit.endsAt}T23:59:59.000Z` : null,
        reason: edit.reason.trim(),
      });
      toast('confirmed', `Abonnement de « ${edit.row.name} » enregistré`);
      setEdit({ ...edit, reason: '' });
      void load();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const rows = data?.rows ?? [];
  const cur = rows.find((r) => r.id === edit?.row.id) ?? null;
  const pick = (r: ClubRow) =>
    setEdit({ row: r, phase: r.phase, endsAt: r.phaseEndsAt?.slice(0, 10) ?? '', reason: '' });
  useEffect(() => {
    // Planche 12 : le premier établissement est ouvert par défaut ; la sélection suit la liste affichée.
    const first = rows[0];
    if (first && !rows.some((r) => r.id === edit?.row.id)) pick(first);
  }, [data]);
  const statusOf = (r: ClubRow) => (
    <span className="nx-status" data-tone={r.status === 'active' ? 'confirmed' : 'pending'}>
      {CLUB_STATUS[r.status] ?? r.status}
    </span>
  );
  const planOf = (r: ClubRow) => (
    <Badge tone={r.plan === 'pro' ? 'violet' : 'vip'} icon={r.plan === 'pro' ? 'sparkle' : 'box'}>
      {r.plan === 'pro' ? 'Pro' : 'Standard'}
    </Badge>
  );
  return (
    <div className="nx-stack">
      <div className="nx-split">
        <Card
          title={
            <span className="nx-row" style={{ gap: 10 }}>
              <Icon name="building" />
              Clubs
            </span>
          }
        >
          <div className="nx-stack">
            {error && (
              <Banner tone="error" title="Lecture impossible">
                {error}
              </Banner>
            )}
            <ListToolbar
              search={st.q}
              onSearch={(q) => set({ q })}
              searchLabel="Rechercher un établissement"
              placeholder="Rechercher un club"
              activeFilters={st.status ? 1 : 0}
              count={
                data
                  ? count(data.total, 'établissement', 'établissements', 'Aucun établissement')
                  : 'Lecture…'
              }
              filters={
                <SelectField
                  label="Statut"
                  value={st.status}
                  onChange={(status) => set({ status })}
                  options={[
                    { value: '', label: 'Tous les statuts' },
                    ...Object.entries(CLUB_STATUS).map(([value, label]) => ({ value, label })),
                  ]}
                />
              }
            />
            {!data && !error && <Skeleton />}
            {data && rows.length === 0 && (
              <EmptyState icon="building" title="Aucun établissement" />
            )}
            <ul className="nx-clublist" aria-label="Établissements">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="nx-clubrow"
                    aria-current={cur?.id === r.id || undefined}
                    onClick={() => pick(r)}
                  >
                    <span className="nx-clubrow__icon">
                      <Icon name="building" />
                    </span>
                    <strong className="nx-clubrow__name">{r.name}</strong>
                    {planOf(r)}
                    {statusOf(r)}
                    <Icon name="chevronRight" />
                  </button>
                </li>
              ))}
            </ul>
            {data && (
              <Pagination
                page={st.page}
                size={st.size}
                total={data.total}
                onPage={(page) => set({ page })}
                onSize={(size) => set({ size })}
                noun={['établissement', 'établissements']}
              />
            )}
          </div>
        </Card>
        {edit && cur && (
          <Card
            title={
              <span className="nx-stack nx-stack--sm">
                <span>{cur.name}</span>
                <span className="nx-subtle" style={{ fontWeight: 500 }}>
                  {CLUB_STATUS[cur.status] ?? cur.status}
                  {cur.demo ? ' · démonstration' : ''}
                </span>
              </span>
            }
          >
            <div className="nx-stack">
              <h3 className="nx-h2 nx-row" style={{ gap: 10, margin: 0 }}>
                <Icon name="receipt" />
                Abonnement du club
              </h3>
              <dl className="nx-kv nx-kv--boxed">
                <dt>Formule</dt>
                <dd>{planOf(cur)}</dd>
                <dt>Phase</dt>
                <dd>
                  <Badge tone={cur.phase === 'active' ? 'confirmed' : 'pending'}>
                    {PHASE[cur.phase] ?? cur.phase}
                  </Badge>
                </dd>
                <dt>Échéance</dt>
                <dd className="nx-num">
                  {cur.phaseEndsAt ? dateTimeText(cur.phaseEndsAt) : 'Sans échéance'}
                </dd>
              </dl>
              <SelectField
                label="Nouvelle phase"
                value={edit.phase}
                onChange={(phase) => setEdit({ ...edit, phase })}
                options={(Object.keys(PHASE) as Phase[]).map((p) => ({
                  value: p,
                  label: PHASE[p] ?? p,
                }))}
              />
              <TextField
                label="Échéance (facultatif)"
                type="date"
                value={edit.endsAt}
                onValue={(endsAt) => setEdit({ ...edit, endsAt })}
                hint="Sans échéance, la phase dure jusqu’à la prochaine modification."
              />
              <TextAreaField
                label="Motif obligatoire"
                value={edit.reason}
                onValue={(reason) => setEdit({ ...edit, reason })}
                maxLength={500}
              />
              <p className="nx-field__hint">
                Une soirée déjà ouverte n’est jamais interrompue (D22). La modification est tracée.
              </p>
              <Button
                block
                size="lg"
                icon="check"
                busy={busy}
                disabled={edit.reason.trim().length < 3}
                onClick={() => void save()}
              >
                Enregistrer
              </Button>
            </div>
          </Card>
        )}
      </div>
      {/* D8/D19 : la plateforme ne lit pas les données métier sans l'autorisation du patron. */}
      <div className="nx-lockline" role="note">
        <Icon name="lock" />
        Accès aux données métier verrouillé
      </div>
    </div>
  );
}
