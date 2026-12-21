// Lot 1, étape 1.7 — réglages de l'établissement : comptoirs, magasins et frigos (S10), catalogue (S21, S34 ;
// maquette 134), équipe et invitations (maquette 163), lien de procédure assistée (06f). Écritures par le
// journal d'opérations (hors ligne possible) ; rien n'est supprimé, on désactive. Espaces et tables : /salle.
import {
  DEFAULT_COUNTRY,
  checkPhone,
  toE164,
  type OperationType,
  type Payload,
  type PhoneValue,
} from '@noctis/domain';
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
import { ROLE_LABEL, uuidv7 } from '../lib/device.ts';
import { go } from '../lib/router.tsx';
import { fgText, plainName, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import { AppShell, useGuard } from './home.tsx';
import { PageHead, PendingStrip } from './service-ui.tsx';

interface Config {
  role: string | null;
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
    stockUnit: 'bottle' | 'can' | 'unit';
    volumeMl: number | null;
    active: boolean;
  }[];
  formats: {
    id: string;
    productId: string;
    label: string;
    kind: string;
    unitsOut: number | null;
    active: boolean;
    priceFg: number | null;
    priceSince: string | null;
    specialPrices: number;
  }[];
  team: { memberId: string; name: string; status: string; role: string | null }[];
  invitations: { id: string; role: string; name: string | null; expiresAt: string }[];
}

type Tab = 'places' | 'catalog' | 'team';
const CONFIG_OPS = [
  'counter.save',
  'location.save',
  'product.save',
  'format.save',
  'price.set',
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
  const { cfg, error, reload } = useConfig();
  const [tab, setTab] = useState<Tab>('places');
  const canEdit = cfg?.role === 'owner' || cfg?.role === 'partner';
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
              <Banner tone="info" title="Lecture seule">
                Les réglages sont modifiés par le patron. Vous pouvez inviter votre équipe.
              </Banner>
            )}
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'places', label: 'Comptoirs et stockage' },
                { value: 'catalog', label: 'Catalogue' },
                { value: 'team', label: 'Équipe' },
              ]}
            />
            {tab === 'places' && <Places cfg={cfg} canEdit={canEdit} />}
            {tab === 'catalog' && <Catalog cfg={cfg} canEdit={canEdit} />}
            {tab === 'team' && <Team cfg={cfg} onChange={() => void reload()} />}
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
  stockUnit: 'bottle' | 'can' | 'unit';
  volume: string;
  active: boolean;
  isNew: boolean;
}
interface FormatDraft {
  id: string;
  productId: string;
  label: string;
  units: string;
  price: string;
  active: boolean;
  isNew: boolean;
}

const amountOf = (v: string) => Number(v.replace(/\D/g, '') || '0');

function Catalog({ cfg, canEdit }: { cfg: Config; canEdit: boolean }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [sel, setSel] = useState<string | null>(null);
  const [product, setProduct] = useState<ProductDraft | null>(null);
  const [format, setFormat] = useState<FormatDraft | null>(null);
  const [price, setPrice] = useState<{ formatId: string; label: string; value: string } | null>(
    null,
  );
  const { busy, run } = useCapture();
  const categories = useMemo(
    () =>
      [...new Set(cfg.products.map((p) => p.category))].sort((a, b) => a.localeCompare(b, 'fr')),
    [cfg.products],
  );
  const list = cfg.products.filter(
    (p) =>
      (category === 'all' || p.category === category) &&
      p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const current = cfg.products.find((p) => p.id === sel) ?? list[0] ?? null;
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
        stockUnit: product.stockUnit,
        ...(vol > 0 ? { volumeMl: vol } : {}),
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
        unitsOut: Math.max(1, Math.min(48, amountOf(format.units) || 1)),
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
      { priceId: uuidv7(), saleFormatId: price.formatId, priceFg: amountOf(price.value) },
      `Nouveau prix de « ${price.label} » envoyé`,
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
            onValue={setQuery}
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
                category: category === 'all' ? '' : category,
                stockUnit: 'bottle',
                volume: '',
                active: true,
                isNew: true,
              })
            }
          >
            Ajouter une boisson
          </Button>
        )}
      </div>
      <Chips
        label="Catégorie"
        value={category}
        onChange={setCategory}
        items={[
          { value: 'all', label: 'Toutes', count: cfg.products.length },
          ...categories.map((c) => ({
            value: c,
            label: c,
            count: cfg.products.filter((p) => p.category === c).length,
          })),
        ]}
      />
      <div className="nx-split">
        <Card title="Produits">
          {list.length === 0 ? (
            <EmptyState icon="bottle" title="Aucun produit" />
          ) : (
            <div className="nx-rows" data-catalog="products">
              {list.map((p) => {
                const base = formatsOf(p.id).find((f) => f.active && f.priceFg !== null);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="nx-orow"
                    aria-current={current?.id === p.id || undefined}
                    onClick={() => setSel(p.id)}
                  >
                    <span>
                      <span className="nx-orow__title">{p.name}</span>
                      <span className="nx-orow__sub" style={{ display: 'block' }}>
                        {p.category}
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
        </Card>
        <div className="nx-split__detail">
          {current && (
            <Card
              title={`${current.name}${current.volumeMl ? ` · ${volumeText(current.volumeMl)}` : ''}`}
              action={current.active ? undefined : <Badge tone="neutral">Désactivé</Badge>}
            >
              <div className="nx-stack">
                <p className="nx-muted">
                  {current.category} · stock en {UNIT_LABEL[current.stockUnit].toLowerCase()}s
                </p>
                <ul className="nx-list" data-catalog="formats">
                  {formatsOf(current.id).map((f) => (
                    <li key={f.id}>
                      <ListItem
                        icon={<Icon name="bottle" />}
                        title={f.label}
                        subtitle={[
                          f.unitsOut && f.unitsOut > 1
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
                          canEdit ? (
                            <span className="nx-row" style={{ gap: 8 }}>
                              <Button
                                variant="secondary"
                                icon="coins"
                                aria-label={`Nouveau prix · ${f.label}`}
                                onClick={() =>
                                  setPrice({
                                    formatId: f.id,
                                    label: f.label,
                                    value: f.priceFg ? String(f.priceFg) : '',
                                  })
                                }
                              >
                                {f.priceFg !== null ? fgText(f.priceFg) : 'Fixer le prix'}
                              </Button>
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
                                    price: '',
                                    active: f.active,
                                    isNew: false,
                                  })
                                }
                              />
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
                          stockUnit: current.stockUnit,
                          volume: current.volumeMl ? String(current.volumeMl) : '',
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
        confirmDisabled={!format?.label.trim()}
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
            <TextField
              label="Unités sorties du stock par vente"
              inputMode="numeric"
              value={format.units}
              disabled={!format.isNew}
              onValue={(v) => setFormat({ ...format, units: v.replace(/\D/g, '') })}
              hint="Vente à l’unité. La vente au verre ou à la dose arrive au Lot 3."
            />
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
            <p className="nx-field__hint">
              En vigueur dès l’enregistrement. Les boissons déjà commandées gardent leur prix.
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

const volumeText = (ml: number) => (ml % 10 === 0 ? `${String(ml / 10)} cl` : `${String(ml)} ml`);

// ============================================================================ équipe (maquette 163) et 06f
type InviteRole = 'partner' | 'head_manager' | 'manager' | 'waiter';

function Team({ cfg, onChange }: { cfg: Config; onChange: () => void }) {
  const s = useSession();
  const toast = useToast();
  const isOwner = cfg.role === 'owner';
  const roles: InviteRole[] =
    isOwner || cfg.role === 'partner'
      ? ['waiter', 'manager', 'head_manager', ...(isOwner ? (['partner'] as const) : [])]
      : ['waiter', 'manager'];
  const [invite, setInvite] = useState<{
    name: string;
    phone: PhoneValue;
    role: InviteRole;
  } | null>(null);
  const [touched, setTouched] = useState(false);
  const [assist, setAssist] = useState<{ memberId: string; name: string; reason: string } | null>(
    null,
  );
  const [result, setResult] = useState<{ title: string; link: string; expiresAt: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const phoneOk = invite ? checkPhone(invite.phone) === 'ok' : false;
  const base = `${location.origin}${location.pathname}`;

  async function sendInvite() {
    setTouched(true);
    if (!invite?.name.trim() || !phoneOk) return;
    setBusy(true);
    try {
      const r = await s.call<{ token: string; expiresAt: string }>('/club/invitations', {
        role: invite.role,
        displayName: invite.name.trim(),
        phone: toE164(invite.phone) ?? '',
      });
      setResult({
        title: `Invitation de ${invite.name.trim()}`,
        link: `${base}#/activer?code=${encodeURIComponent(r.token)}`,
        expiresAt: r.expiresAt,
      });
      setInvite(null);
      onChange();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function sendAssist() {
    if (!assist || assist.reason.trim().length < 3) return;
    setBusy(true);
    try {
      const r = await s.call<{ resetToken: string; expiresAt: string }>(
        `/club/members/${assist.memberId}/recovery`,
        { reason: assist.reason.trim() },
      );
      setResult({
        title: `Procédure assistée de ${assist.name}`,
        link: `${base}#/recuperer?code=${encodeURIComponent(r.resetToken)}`,
        expiresAt: r.expiresAt,
      });
      setAssist(null);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const canAssist = (role: string | null) =>
    role === 'waiter' ||
    role === 'manager' ||
    (role === 'head_manager' && cfg.role !== 'head_manager');

  return (
    <div className="nx-stack nx-stack--lg">
      <div className="nx-split">
        <Card
          title="Équipe"
          action={
            <Button
              icon="plus"
              onClick={() => {
                setTouched(false);
                setInvite({
                  name: '',
                  phone: { country: DEFAULT_COUNTRY, national: '' },
                  role: 'waiter',
                });
              }}
            >
              Inviter un employé
            </Button>
          }
        >
          <ul className="nx-list" data-team="members">
            {cfg.team.map((m) => (
              <li key={m.memberId}>
                <ListItem
                  icon={<Icon name="user" />}
                  title={plainName(m.name)}
                  subtitle={`${m.role ? (ROLE_LABEL[m.role] ?? m.role) : '—'}${m.status === 'invited' ? ' · invité' : ''}`}
                  end={
                    canAssist(m.role) ? (
                      <Button
                        variant="ghost"
                        icon="key"
                        onClick={() =>
                          setAssist({ memberId: m.memberId, name: plainName(m.name), reason: '' })
                        }
                      >
                        Procédure assistée
                      </Button>
                    ) : undefined
                  }
                />
              </li>
            ))}
          </ul>
        </Card>
        <div className="nx-split__detail">
          <Card title="Invitations en attente">
            {cfg.invitations.length === 0 ? (
              <p className="nx-subtle">Aucune invitation en attente.</p>
            ) : (
              <ul className="nx-list">
                {cfg.invitations.map((i) => (
                  <li key={i.id}>
                    <ListItem
                      icon={<Icon name="send" />}
                      title={i.name ? plainName(i.name) : '—'}
                      subtitle={`${ROLE_LABEL[i.role] ?? i.role} · valable jusqu’au ${dateTimeText(i.expiresAt)}`}
                      end={<Badge tone="pending">En attente</Badge>}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <ConfirmDialog
        open={invite !== null}
        icon="users"
        title="Inviter un employé"
        confirmLabel="Créer l’invitation"
        busy={busy}
        confirmDisabled={!invite?.name.trim()}
        onCancel={() => setInvite(null)}
        onConfirm={() => void sendInvite()}
      >
        {invite && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Nom complet"
              icon="user"
              value={invite.name}
              onValue={(v) => setInvite({ ...invite, name: v })}
              maxLength={120}
            />
            <PhoneField
              label="Téléphone"
              value={invite.phone}
              onValue={(v) => setInvite({ ...invite, phone: v })}
              error={touched && !phoneOk ? 'Numéro incomplet ou invalide.' : null}
            />
            <Segmented
              label="Rôle"
              value={invite.role}
              onChange={(v) => setInvite({ ...invite, role: v })}
              options={roles.map((r) => ({ value: r, label: ROLE_LABEL[r] ?? r }))}
            />
            <p className="nx-field__hint">
              Les droits viennent du rôle. La personne active son compte avec le lien reçu, sur son
              propre téléphone.
            </p>
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={assist !== null}
        icon="key"
        title={`Procédure assistée · ${assist?.name ?? ''}`}
        confirmLabel="Créer le lien"
        busy={busy}
        confirmDisabled={!assist || assist.reason.trim().length < 3}
        onCancel={() => setAssist(null)}
        onConfirm={() => void sendAssist()}
      >
        {assist && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <p className="nx-muted">
              La personne choisit un nouveau mot de passe avec ce lien, en votre présence. Ses
              sessions ouvertes sont fermées. L’opération est tracée à votre nom.
            </p>
            <TextAreaField
              label="Motif"
              value={assist.reason}
              onValue={(v) => setAssist({ ...assist, reason: v })}
              maxLength={500}
              placeholder="Ex. : téléphone perdu, mot de passe oublié"
            />
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={result !== null}
        icon="send"
        title={result?.title ?? ''}
        confirmLabel="Copier le lien"
        cancelLabel="Fermer"
        onCancel={() => setResult(null)}
        onConfirm={() => {
          if (!result) return;
          void navigator.clipboard
            .writeText(result.link)
            .then(() => toast('confirmed', 'Lien copié'))
            .catch(() => toast('error', 'Copie impossible : sélectionnez le lien'));
        }}
      >
        {result && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <p className="nx-muted">
              Transmettez ce lien à la personne seulement. Valable jusqu’au{' '}
              {dateTimeText(result.expiresAt)}, à usage unique.
            </p>
            <code className="nx-link-box" data-link>
              {result.link}
            </code>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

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
