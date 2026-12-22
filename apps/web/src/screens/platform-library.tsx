// D66 : bibliothèque centrale de produits, administrée par le Super Admin. Ni prix, ni coût, ni stock :
// ils restent propres à chaque établissement. Illustration compressée sur l'appareil (WebP ≤ 60 Ko).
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
  Segmented,
  SelectField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useRef, useState } from 'react';
import { errorText } from '../lib/api.ts';
import { compressPhoto, fetchImage } from '../lib/photo.ts';
import { parseCsv, parseXlsx, toRecords } from '../lib/sheet.ts';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import type { LibraryItem } from './catalog-library.tsx';
import { ProductThumb } from './product-thumb.tsx';
import { CategoryOptions, subsOf, useCategories } from './platform-markets.tsx';

type Unit = LibraryItem['stockUnit'];
interface Draft {
  id?: string;
  name: string;
  brand: string;
  category: string;
  subcategory: string;
  stockUnit: Unit;
  volume: string;
  packaging: string;
  barcodes: string;
  countries: string;
  formatLabel: string;
  units: string;
  imageId: string | null;
  active: boolean;
}
const blank: Draft = {
  name: '',
  brand: '',
  category: '',
  subcategory: '',
  stockUnit: 'bottle',
  volume: '',
  packaging: '',
  barcodes: '',
  countries: 'GN',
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
  const categories = useCategories();
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [gap, setGap] = useState<'all' | 'noImage' | 'noBarcode'>('all');
  const [country, setCountry] = useState('all');
  const [importing, setImporting] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const countries = [...new Set((items ?? []).flatMap((i) => i.countries))].sort();
  const active = (items ?? []).filter((i) => i.active);
  const shown = (items ?? []).filter(
    (i) =>
      (gap === 'all' || (i.active && (gap === 'noImage' ? !i.imageId : i.barcodes.length === 0))) &&
      (country === 'all' || i.countries.includes(country)) &&
      (!q ||
        i.name.toLowerCase().includes(q) ||
        (i.brand ?? '').toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        (i.subcategory ?? '').toLowerCase().includes(q) ||
        i.barcodes.some((b) => b.includes(q))),
  );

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
        brand: draft.brand.trim() || null,
        category: draft.category.trim(),
        subcategory: draft.subcategory || null,
        stockUnit: draft.stockUnit,
        ...(vol > 0 ? { volumeMl: vol } : {}),
        packaging: draft.packaging.trim() || null,
        countries: [
          ...new Set(
            draft.countries
              .toUpperCase()
              .split(/[\s,;]+/)
              .filter((c) => /^[A-Z]{2}$/.test(c)),
          ),
        ],
        barcodes: [
          ...new Set(
            draft.barcodes
              .split(/[\s,;]+/)
              .map(digits)
              .filter((b) => b.length >= 8),
          ),
        ],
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
        <span className="nx-row" style={{ gap: 8 }}>
          <Button variant="secondary" icon="download" onClick={() => setImporting(true)}>
            Importer
          </Button>
          <Button icon="plus" onClick={() => setDraft({ ...blank })}>
            Nouvelle fiche
          </Button>
        </span>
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
        <TextField
          label="Rechercher"
          icon="search"
          value={query}
          onValue={setQuery}
          placeholder="Nom, marque, catégorie ou code-barres"
        />
        <Chips
          label="Fiches à compléter"
          value={gap}
          onChange={setGap}
          items={[
            { value: 'all', label: 'Toutes', count: items?.length ?? 0 },
            {
              value: 'noImage',
              label: 'Sans photo',
              count: active.filter((i) => !i.imageId).length,
              alert: true,
            },
            {
              value: 'noBarcode',
              label: 'Sans code-barres',
              count: active.filter((i) => i.barcodes.length === 0).length,
              alert: true,
            },
          ]}
        />
        {countries.length > 1 && (
          <Chips
            label="Pays"
            value={country}
            onChange={setCountry}
            items={[
              { value: 'all', label: 'Tous les pays' },
              ...countries.map((c) => ({
                value: c,
                label: c,
                count: (items ?? []).filter((i) => i.countries.includes(c)).length,
              })),
            ]}
          />
        )}
        {items && shown.length === 0 && <EmptyState icon="bottle" title="Aucune fiche" />}
        <ul className="nx-list">
          {shown.map((i) => (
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
                subtitle={[
                  i.brand,
                  `${i.category}${i.subcategory ? ` / ${i.subcategory}` : ''}${i.volumeMl ? ` · ${volumeText(i.volumeMl)}` : ''}`,
                  i.packaging,
                  i.formatLabel,
                  i.barcodes.length ? count(i.barcodes.length, 'code-barres', 'codes-barres') : '',
                  i.countries.join(' '),
                  `v${String(i.version)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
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
                          brand: i.brand ?? '',
                          category: i.category,
                          subcategory: i.subcategory ?? '',
                          stockUnit: i.stockUnit,
                          volume: i.volumeMl ? String(i.volumeMl) : '',
                          packaging: i.packaging ?? '',
                          barcodes: i.barcodes.join(' '),
                          countries: i.countries.join(' '),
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
              label="Marque (facultatif)"
              value={draft.brand}
              onValue={(v) => setDraft({ ...draft, brand: v.slice(0, 60) })}
            />
            <TextField
              label="Catégorie"
              value={draft.category}
              list="nx-central-categories"
              onValue={(v) =>
                setDraft({
                  ...draft,
                  category: v.slice(0, 40),
                  // La sous-catégorie n'a de sens que sous sa catégorie.
                  subcategory: v === draft.category ? draft.subcategory : '',
                })
              }
            />
            <CategoryOptions id="nx-central-categories" list={categories.list} />
            {(subsOf(categories.subs, draft.category.trim()).length > 0 || draft.subcategory) && (
              <SelectField
                label="Sous-catégorie (facultatif)"
                value={draft.subcategory}
                onChange={(v) => setDraft({ ...draft, subcategory: v })}
                options={[
                  { value: '', label: 'Aucune' },
                  ...subsOf(categories.subs, draft.category.trim()).map((x) => ({
                    value: x.name,
                    label: x.name,
                  })),
                  ...(draft.subcategory &&
                  !subsOf(categories.subs, draft.category.trim()).some(
                    (x) => x.name === draft.subcategory,
                  )
                    ? [{ value: draft.subcategory, label: `${draft.subcategory} (en sommeil)` }]
                    : []),
                ]}
              />
            )}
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
              label="Conditionnement (facultatif)"
              value={draft.packaging}
              placeholder="Ex. : casier de 24"
              onValue={(v) => setDraft({ ...draft, packaging: v.slice(0, 60) })}
            />
            <TextField
              label="Codes-barres (EAN, séparés par des espaces)"
              inputMode="numeric"
              value={draft.barcodes}
              hint={frozen ? 'Un code enregistré ne se retire pas.' : undefined}
              onValue={(v) =>
                setDraft({ ...draft, barcodes: v.replace(/[^\d\s,;]/g, '').slice(0, 160) })
              }
            />
            <TextField
              label="Pays (codes ISO : GN, SN, CI, ML…)"
              value={draft.countries}
              onValue={(v) => setDraft({ ...draft, countries: v.slice(0, 120) })}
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
      <ImportDialog
        open={importing}
        onClose={(done) => {
          setImporting(false);
          if (done) void load();
        }}
      />
    </Card>
  );
}

interface Source {
  id: string;
  name: string;
  provider: 'openfoodfacts';
  baseUrl: string;
  imageHosts: string[];
  licence: string;
  barcode: boolean;
  images: boolean;
  enabled: boolean;
}

/** D68 : sources externes autorisées (désactivées par défaut ; licence et hôtes d'images déclarés). */
export function CatalogSourcesCard() {
  const s = useSession();
  const toast = useToast();
  const [list, setList] = useState<Source[] | null>(null);
  const [draft, setDraft] = useState<
    (Omit<Source, 'id' | 'imageHosts'> & { id?: string; hosts: string }) | null
  >(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      setList((await s.call<{ sources: Source[] }>('/platform/catalog/sources')).sources);
    } catch (e) {
      toast('error', errorText(e));
    }
  }
  useEffect(() => {
    void load();
  }, [s.tokens?.accessToken]);
  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      const { hosts, ...rest } = draft;
      await s.call('/platform/catalog/sources', {
        ...rest,
        imageHosts: hosts.split(/[\s,]+/).filter(Boolean),
      });
      toast('confirmed', 'Source enregistrée');
      setDraft(null);
      await load();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title="Sources externes de fiches et de photos"
      action={
        <Button
          icon="plus"
          variant="secondary"
          onClick={() =>
            setDraft({
              name: 'Open Food Facts',
              provider: 'openfoodfacts',
              baseUrl: 'https://world.openfoodfacts.org',
              hosts: 'images.openfoodfacts.org',
              licence: 'ODbL (données) · CC BY-SA (images)',
              barcode: true,
              images: true,
              enabled: false,
            })
          }
        >
          Nouvelle source
        </Button>
      }
    >
      <div className="nx-stack" data-platform-sources>
        <p className="nx-subtle">
          Utilisées seulement en formule Pro, pour préremplir ; l’établissement confirme toujours.
          Aucune donnée d’établissement n’est transmise.
        </p>
        {list && list.length === 0 && <EmptyState icon="cloud" title="Aucune source configurée" />}
        <ul className="nx-list">
          {(list ?? []).map((x) => (
            <li key={x.id}>
              <ListItem
                icon={<Icon name={x.enabled ? 'cloud' : 'cloudOff'} />}
                title={x.name}
                subtitle={`${x.baseUrl} · ${x.licence}`}
                end={
                  <span className="nx-row" style={{ gap: 8 }}>
                    <Badge tone={x.enabled ? 'confirmed' : 'neutral'}>
                      {x.enabled ? 'Active' : 'Désactivée'}
                    </Badge>
                    <Button
                      variant="ghost"
                      icon="pencil"
                      aria-label={`Modifier · ${x.name}`}
                      onClick={() => {
                        const { imageHosts, ...rest } = x;
                        setDraft({ ...rest, hosts: imageHosts.join(' ') });
                      }}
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
        icon="cloud"
        title="Source externe"
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={!draft?.name.trim() || draft.licence.trim().length < 3}
        onCancel={() => setDraft(null)}
        onConfirm={() => void save()}
      >
        {draft && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Nom"
              value={draft.name}
              onValue={(v) => setDraft({ ...draft, name: v.slice(0, 80) })}
            />
            <TextField
              label="Adresse de l’API"
              value={draft.baseUrl}
              onValue={(v) => setDraft({ ...draft, baseUrl: v.trim() })}
            />
            <TextField
              label="Hôtes d’images autorisés"
              value={draft.hosts}
              onValue={(v) => setDraft({ ...draft, hosts: v })}
            />
            <TextField
              label="Licence"
              value={draft.licence}
              onValue={(v) => setDraft({ ...draft, licence: v.slice(0, 200) })}
            />
            <Checkbox
              checked={draft.barcode}
              onChange={(v) => setDraft({ ...draft, barcode: v })}
              label="Recherche par code-barres"
            />
            <Checkbox
              checked={draft.images}
              onChange={(v) => setDraft({ ...draft, images: v })}
              label="Suggestions de photos"
            />
            <Checkbox
              checked={draft.enabled}
              onChange={(v) => setDraft({ ...draft, enabled: v })}
              label="Source active"
            />
          </div>
        )}
      </ConfirmDialog>
    </Card>
  );
}

interface Proposal {
  id: string;
  name: string;
  brand: string | null;
  category: string;
  stockUnit: Unit;
  volumeMl: number | null;
  packaging: string | null;
  barcode: string | null;
  hasImage: boolean;
  note: string | null;
  createdAt: string;
  status: 'pending' | 'accepted' | 'rejected';
  reason: string | null;
}

function ProposalImage({ id }: { id: string }) {
  const s = useSession();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    fetchImage(`/api/platform/catalog/proposals/${id}/image`, s.tokens?.accessToken ?? null)
      .then((b) => {
        u = URL.createObjectURL(b);
        setUrl(u);
      })
      .catch(() => undefined);
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [id]);
  return <span className="nx-ptile nx-ptile--sm">{url ? <img src={url} alt="" /> : null}</span>;
}

/** D68 : modération des produits proposés par les établissements (identité seule, sans données commerciales). */
export function CatalogProposalsCard() {
  const s = useSession();
  const toast = useToast();
  const [list, setList] = useState<Proposal[] | null>(null);
  const [reject, setReject] = useState<{ id: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      setList((await s.call<{ proposals: Proposal[] }>('/platform/catalog/proposals')).proposals);
    } catch (e) {
      toast('error', errorText(e));
    }
  }
  useEffect(() => {
    void load();
  }, [s.tokens?.accessToken]);
  async function decide(id: string, body: unknown, done: string) {
    setBusy(true);
    try {
      await s.call(`/platform/catalog/proposals/${id}/decide`, body);
      toast('confirmed', done);
      setReject(null);
      await load();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const pending = (list ?? []).filter((p) => p.status === 'pending');
  return (
    <Card
      title={`Propositions des établissements${pending.length ? ` · ${String(pending.length)}` : ''}`}
    >
      <div className="nx-stack" data-platform-proposals>
        {list && list.length === 0 && <EmptyState icon="send" title="Aucune proposition" />}
        <ul className="nx-list">
          {(list ?? []).map((p) => (
            <li key={p.id}>
              <ListItem
                icon={
                  p.hasImage ? (
                    <ProposalImage id={p.id} />
                  ) : (
                    <ProductThumb small name={p.name} category={p.category} photo={null} />
                  )
                }
                title={p.name}
                subtitle={[
                  p.brand,
                  `${p.category}${p.volumeMl ? ` · ${volumeText(p.volumeMl)}` : ''}`,
                  p.packaging,
                  p.barcode,
                  p.note,
                  p.status === 'rejected' && p.reason ? `Refusée : ${p.reason}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                end={
                  p.status === 'pending' ? (
                    <span className="nx-row" style={{ gap: 8 }}>
                      <Button
                        variant="secondary"
                        icon="check"
                        disabled={busy}
                        onClick={() =>
                          void decide(
                            p.id,
                            { decision: 'accepted' },
                            'Fiche ajoutée à la bibliothèque',
                          )
                        }
                      >
                        Accepter
                      </Button>
                      <Button
                        variant="ghost"
                        icon="x"
                        disabled={busy}
                        onClick={() => setReject({ id: p.id, reason: '' })}
                      >
                        Refuser
                      </Button>
                    </span>
                  ) : (
                    <Badge tone={p.status === 'accepted' ? 'confirmed' : 'neutral'}>
                      {p.status === 'accepted' ? 'Acceptée' : 'Refusée'}
                    </Badge>
                  )
                }
              />
            </li>
          ))}
        </ul>
      </div>
      <ConfirmDialog
        open={reject !== null}
        icon="x"
        tone="danger"
        title="Refuser la proposition"
        confirmLabel="Refuser"
        busy={busy}
        confirmDisabled={(reject?.reason.trim().length ?? 0) < 3}
        onCancel={() => setReject(null)}
        onConfirm={() =>
          reject &&
          void decide(
            reject.id,
            { decision: 'rejected', reason: reject.reason.trim() },
            'Proposition refusée',
          )
        }
      >
        {reject && (
          <TextField
            label="Motif"
            value={reject.reason}
            maxLength={500}
            onValue={(v) => setReject({ ...reject, reason: v })}
          />
        )}
      </ConfirmDialog>
    </Card>
  );
}

const ALIASES: Record<string, string> = {
  produit: 'nom',
  name: 'nom',
  category: 'categorie',
  subcategory: 'sous_categorie',
  'sous-categorie': 'sous_categorie',
  unite_de_stock: 'unite',
  contenance: 'contenance_ml',
  'contenance_(ml)': 'contenance_ml',
  volume_ml: 'contenance_ml',
  code_barres: 'codes_barres',
  barcode: 'codes_barres',
  unites: 'unites_sorties',
  unites_sorties_par_vente: 'unites_sorties',
  country: 'pays',
  format_de_vente: 'format',
};
const TEMPLATE =
  'nom;marque;categorie;unite;contenance_ml;conditionnement;format;unites_sorties;codes_barres;pays\n' +
  'Exemple 33 cl;Marque;Soft;canette;330;Canette;Canette;1;;GN\n';

interface ImportReport {
  applied: boolean;
  summary: { create: number; update: number; error: number };
  rows: { line: number; action: 'create' | 'update' | 'error'; name: string; messages: string[] }[];
}

/** D68 : import CSV ou Excel lu sur l'appareil, prévisualisation (doublons, erreurs), puis application. */
function ImportDialog({ open, onClose }: { open: boolean; onClose: (done: boolean) => void }) {
  const s = useSession();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Record<string, string>[] | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setRows(null);
    setReport(null);
  }, [open]);

  async function read(f: File) {
    setBusy(true);
    try {
      const grid = /\.xlsx$/i.test(f.name)
        ? await parseXlsx(await f.arrayBuffer())
        : parseCsv(await f.text());
      const recs = toRecords(grid).map((r) =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [ALIASES[k] ?? k, v])),
      );
      if (recs.length === 0) throw new Error('Fichier vide');
      if (recs.length > 2_000) throw new Error('2 000 lignes au plus par import');
      setRows(recs);
      setReport(
        await s.call<ImportReport>('/platform/catalog/import', { dryRun: true, rows: recs }),
      );
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!rows) return;
    setBusy(true);
    try {
      const r = await s.call<ImportReport>('/platform/catalog/import', { dryRun: false, rows });
      toast(
        'confirmed',
        `${count(r.summary.create, 'fiche créée', 'fiches créées')} · ${count(r.summary.update, 'complétée', 'complétées')}`,
      );
      onClose(true);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const useful = report ? report.summary.create + report.summary.update : 0;
  const sorted = report
    ? [...report.rows].sort((a, b) => Number(b.action === 'error') - Number(a.action === 'error'))
    : [];
  return (
    <ConfirmDialog
      open={open}
      icon="download"
      title="Importer des fiches"
      confirmLabel={report ? `Importer ${count(useful, 'fiche', 'fiches')}` : 'Importer'}
      confirmDisabled={!report || useful === 0}
      busy={busy}
      onCancel={() => onClose(false)}
      onConfirm={() => void apply()}
    >
      <div className="nx-stack" style={{ textAlign: 'left' }} data-catalog-import>
        <p className="nx-subtle">
          Fichier CSV ou Excel (.xlsx), première feuille. Colonnes : nom, marque, categorie, unite,
          contenance_ml, conditionnement, format, unites_sorties, codes_barres, pays. Une fiche déjà
          connue n’est jamais écrasée : seuls ses codes-barres et pays manquants sont ajoutés.
        </p>
        <div className="nx-row nx-row--wrap" style={{ gap: 8 }}>
          <Button
            variant="secondary"
            icon="plus"
            busy={busy}
            onClick={() => input.current?.click()}
          >
            Choisir un fichier
          </Button>
          <Button
            variant="ghost"
            icon="download"
            onClick={() => {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(new Blob(['\uFEFF' + TEMPLATE], { type: 'text/csv' }));
              a.download = 'modele-catalogue-noctis.csv';
              a.click();
            }}
          >
            Modèle CSV
          </Button>
          <input
            ref={input}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            aria-label="Fichier à importer"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (f) void read(f);
            }}
          />
        </div>
        {report && (
          <>
            <div className="nx-row nx-row--wrap" style={{ gap: 8 }} data-import-summary>
              <Badge tone="confirmed">
                {count(report.summary.create, 'nouvelle', 'nouvelles')}
              </Badge>
              <Badge tone="neutral">
                {count(report.summary.update, 'déjà connue', 'déjà connues')}
              </Badge>
              <Badge tone={report.summary.error ? 'error' : 'neutral'}>
                {count(report.summary.error, 'erreur', 'erreurs')}
              </Badge>
            </div>
            <ul className="nx-list" data-import-rows>
              {sorted.slice(0, 200).map((r) => (
                <li key={r.line}>
                  <ListItem
                    icon={
                      <Icon
                        name={
                          r.action === 'error'
                            ? 'alertCircle'
                            : r.action === 'update'
                              ? 'refresh'
                              : 'plus'
                        }
                      />
                    }
                    title={`Ligne ${String(r.line)} · ${r.name || 'sans nom'}`}
                    subtitle={
                      r.action === 'error'
                        ? r.messages.join(' · ')
                        : r.action === 'update'
                          ? 'Fiche existante : codes-barres et pays complétés'
                          : 'Nouvelle fiche'
                    }
                  />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </ConfirmDialog>
  );
}
