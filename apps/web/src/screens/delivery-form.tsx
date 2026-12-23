// D101 : « Nouvelle livraison » en un seul parcours : fournisseur (répertoire, occasionnel ou créé sur place),
// magasin, document, produits du catalogue (ou nouvelle boisson), conditionnements, quantités contrôlées, photo,
// situation du paiement, récapitulatif, confirmation. Rien de saisi n'est perdu en créant un fournisseur ou une
// boisson. Tout part par la boîte d'envoi (hors ligne compris) ; le serveur revérifie droits et règles.
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Segmented,
  SelectField,
  TextField,
  useToast,
} from '@noctis/ui';
import {
  PACKAGING_LABELS,
  SUPPLIER_DOC_LABELS,
  packagedLine,
  receiptControl,
  supplierNameKey,
  type PackagingKind,
  type SupplierDoc,
} from '@noctis/domain';
import { useEffect, useMemo, useState } from 'react';
import {
  flushAttachments,
  keepPending,
  prepareDocument,
  type PreparedDocument,
} from '../lib/attachments.ts';
import { uuidv7 } from '../lib/device.ts';
import { fgText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import type { ReceivingView } from './deliveries.tsx';
import { Qty } from './stock-control.tsx';

interface Line {
  productId: string;
  packagingId: string;
  packs: number;
  loose: number;
  /** Prix d'un conditionnement complet (si conditionnement) ou prix unitaire. */
  priceFg: number;
  unitPriceFg: number;
  invoiced: number | null;
  accepted: number;
  damaged: number;
  quarantine: number;
  refused: number;
  toReturn: number;
}
type SupplierMode = 'directory' | 'occasional' | 'new';
type PayMode = 'credit' | 'now' | 'later';
interface PayCaps {
  pay: boolean;
  moneyAccounts: { id: string; kind: string; label: string }[];
}

const num = (v: string) => Number(v.replace(/\D/g, '') || '0');
const fmt = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');

export function DeliveryForm(props: { view: ReceivingView; reload: () => void }) {
  const { view } = props;
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const [mode, setMode] = useState<SupplierMode>('directory');
  const [supplierId, setSupplierId] = useState('');
  const [supplierQuery, setSupplierQuery] = useState('');
  const [occasional, setOccasional] = useState('');
  const [fresh, setFresh] = useState({ name: '', contact: '', phone: '' });
  const [created, setCreated] = useState<{ id: string; name: string }[]>([]);
  const [location, setLocation] = useState(view.locations[0]?.id ?? '');
  const [doc, setDoc] = useState<SupplierDoc>('invoice');
  const [reference, setReference] = useState('');
  const [query, setQuery] = useState('');
  const [newProduct, setNewProduct] = useState<{ name: string; category: string } | null>(null);
  const [extraProducts, setExtraProducts] = useState<ReceivingView['products']>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [docs, setDocs] = useState<PreparedDocument[]>([]);
  const [pay, setPay] = useState<PayMode>('credit');
  const [invoiceFg, setInvoiceFg] = useState(0);
  const [payCaps, setPayCaps] = useState<PayCaps | null>(null);
  const [source, setSource] = useState('owner_funds');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    s.call<PayCaps & { caps: { pay: boolean } }>('/club/suppliers?size=5')
      .then((r) => setPayCaps({ pay: r.caps.pay, moneyAccounts: r.moneyAccounts }))
      .catch(() => setPayCaps({ pay: false, moneyAccounts: [] }));
  }, []);

  const products = [...view.products, ...extraProducts];
  const productOf = (id: string) => products.find((p) => p.id === id);
  const packsOf = (productId: string) => view.packagings.filter((p) => p.productId === productId);
  const suppliers = [
    ...created.map((c) => ({ id: c.id, name: c.name, occasional: false, phone: null })),
    ...view.suppliers,
  ];
  const supplierName =
    mode === 'occasional'
      ? occasional.trim()
      : (suppliers.find((x) => x.id === supplierId)?.name ?? '');

  const computed = useMemo(
    () =>
      lines.map((l) => {
        const pk = view.packagings.find((p) => p.id === l.packagingId);
        const received = l.accepted + l.damaged + l.quarantine + l.refused + l.toReturn;
        const composed = pk ? l.packs * pk.units + l.loose : received;
        const money = pk
          ? packagedLine({
              packQty: l.packs,
              packUnits: pk.units,
              packPriceFg: l.priceFg,
              looseQty: l.loose,
              ...(l.unitPriceFg ? { unitPriceFg: l.unitPriceFg } : {}),
            })
          : { units: received, totalFg: l.priceFg * received, unitCostFg: l.priceFg };
        const ctl = receiptControl({
          ...(l.invoiced !== null ? { invoiced: l.invoiced } : {}),
          accepted: l.accepted,
          damaged: l.damaged,
          quarantine: l.quarantine,
          refused: l.refused,
          toReturn: l.toReturn,
        });
        return { pk, received, composed, money, ctl };
      }),
    [lines, view.packagings],
  );
  const total = computed.reduce((a, c) => a + c.money.totalFg, 0);
  useEffect(() => setInvoiceFg(total), [total]);

  const q = query.trim().toLowerCase();
  const candidates = q
    ? products
        .filter((p) => p.name.toLowerCase().includes(q) && !lines.some((l) => l.productId === p.id))
        .slice(0, 6)
    : [];
  const sq = supplierNameKey(supplierQuery);
  const supplierHits = sq
    ? suppliers.filter((x) => supplierNameKey(x.name).includes(sq)).slice(0, 6)
    : suppliers.slice(0, 6);
  const twin =
    mode === 'new' && fresh.name.trim()
      ? suppliers.find((x) => supplierNameKey(x.name) === supplierNameKey(fresh.name))
      : undefined;
  const set = (i: number, patch: Partial<Line>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const problems: string[] = [];
  if (!location) problems.push('Choisir le magasin de destination.');
  if (mode === 'directory' && !supplierId) problems.push('Choisir le fournisseur.');
  if (mode === 'occasional' && !occasional.trim())
    problems.push('Nommer le fournisseur occasionnel.');
  if (mode === 'new') problems.push('Enregistrer le nouveau fournisseur.');
  if (lines.length === 0) problems.push('Ajouter au moins une boisson.');
  computed.forEach((c, i) => {
    if (c.received === 0) problems.push(`Ligne ${String(i + 1)} : aucune quantité reçue.`);
    else if (c.pk && c.composed !== c.received)
      problems.push(
        `Ligne ${String(i + 1)} : ${String(c.composed)} unités en conditionnements pour ${String(c.received)} reçues.`,
      );
  });
  const invoiced = doc !== 'none' && doc !== 'delivery_note' && pay !== 'later';
  if (invoiced && invoiceFg <= 0) problems.push('Indiquer le montant facturé.');

  async function createSupplier() {
    const id = uuidv7();
    try {
      await svc.capture('supplier.save', {
        supplierId: id,
        name: fresh.name.trim(),
        ...(fresh.contact.trim() ? { contactName: fresh.contact.trim() } : {}),
        ...(/^\+[1-9]\d{6,14}$/.test(fresh.phone.replace(/\s/g, ''))
          ? { phone: fresh.phone.replace(/\s/g, '') }
          : {}),
        active: true,
      });
      setCreated([{ id, name: fresh.name.trim() }, ...created]);
      setSupplierId(id);
      setMode('directory');
      setFresh({ name: '', contact: '', phone: '' });
      toast('pending', 'Fournisseur enregistré sur ce téléphone · la livraison continue');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    }
  }

  async function createProduct() {
    if (!newProduct) return;
    const productId = uuidv7();
    try {
      await svc.capture('product.save', {
        productId,
        name: newProduct.name.trim(),
        category: newProduct.category.trim() || 'Boissons',
        stockUnit: 'bottle',
        active: true,
      });
      setExtraProducts([
        ...extraProducts,
        {
          id: productId,
          name: newProduct.name.trim(),
          category: newProduct.category,
          costFg: null,
        },
      ]);
      addLine(productId, 0);
      setNewProduct(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    }
  }

  function addLine(productId: string, cost: number) {
    setLines([
      ...lines,
      {
        productId,
        packagingId: '',
        packs: 0,
        loose: 0,
        priceFg: cost,
        unitPriceFg: 0,
        invoiced: null,
        accepted: 0,
        damaged: 0,
        quarantine: 0,
        refused: 0,
        toReturn: 0,
      },
    ]);
    setQuery('');
  }

  async function addDocument(files: FileList | null) {
    if (!files) return;
    try {
      const out = [...docs];
      for (const f of Array.from(files)) out.push(await prepareDocument(f));
      setDocs(out);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Document illisible');
    }
  }

  async function submit() {
    if (problems.length > 0) return;
    setBusy(true);
    const receiptId = uuidv7();
    const src = payCaps?.moneyAccounts.find((m) => m.id === source);
    try {
      await svc.capture('stock.receive', {
        receiptId,
        locationId: location,
        ...(mode === 'occasional' ? { supplierName: occasional.trim() } : { supplierId }),
        documentKind: doc,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        lines: lines.map((l, i) => {
          const c = computed[i];
          return {
            productId: l.productId,
            qty: l.accepted,
            ...(c?.pk
              ? {
                  packagingId: c.pk.id,
                  packQty: l.packs,
                  looseQty: l.loose,
                  packPriceFg: l.priceFg,
                  ...(l.unitPriceFg ? { unitCostFg: l.unitPriceFg } : {}),
                }
              : l.priceFg > 0
                ? { unitCostFg: l.priceFg }
                : {}),
            ...(l.damaged ? { damagedQty: l.damaged } : {}),
            ...(l.quarantine ? { quarantineQty: l.quarantine } : {}),
            ...(l.refused ? { refusedQty: l.refused } : {}),
            ...(l.toReturn ? { toReturnQty: l.toReturn } : {}),
            ...(l.invoiced !== null ? { expectedQty: l.invoiced } : {}),
          };
        }),
        ...(invoiced
          ? {
              invoice: {
                invoiceId: uuidv7(),
                docKind: doc,
                ...(reference.trim() ? { reference: reference.trim() } : {}),
                amountFg: invoiceFg,
              },
            }
          : {}),
        ...(invoiced && pay === 'now'
          ? {
              payment: {
                paymentId: uuidv7(),
                sources: [
                  src
                    ? {
                        kind: (src.kind === 'mobile_money' ? 'mobile' : src.kind) as
                          'safe' | 'mobile' | 'bank',
                        moneyAccountId: src.id,
                        amountFg: invoiceFg,
                      }
                    : { kind: 'owner_funds' as const, amountFg: invoiceFg },
                ],
              },
            }
          : {}),
      });
      for (const d of docs) {
        const attachmentId = uuidv7();
        await svc.capture('attachment.add', {
          attachmentId,
          entityKind: 'stock_receipt',
          entityId: receiptId,
          docKind: doc === 'none' ? 'other' : doc,
          mime: d.mime,
          sizeBytes: d.sizeBytes,
          sha256: d.sha256,
        });
        await keepPending(attachmentId, d.blob);
      }
      void flushAttachments((path, body) => s.call(path, body));
      toast('pending', 'Livraison envoyée · en attente de confirmation du serveur');
      setLines([]);
      setDocs([]);
      setReference('');
      setOccasional('');
      props.reload();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  const sum = computed.reduce(
    (a, c, i) => ({
      accepted: a.accepted + (lines[i]?.accepted ?? 0),
      damaged:
        a.damaged +
        (lines[i]?.damaged ?? 0) +
        (lines[i]?.toReturn ?? 0) +
        (lines[i]?.quarantine ?? 0),
      refused: a.refused + (lines[i]?.refused ?? 0),
      missing: a.missing + c.ctl.missing,
      regularize: a.regularize + c.ctl.toRegularize,
    }),
    { accepted: 0, damaged: 0, refused: 0, missing: 0, regularize: 0 },
  );

  return (
    <div className="nx-ops-split" data-delivery-form>
      <div className="nx-stack">
        <Card title="1 · Fournisseur">
          <div className="nx-stack" data-delivery-supplier>
            <Segmented
              label="Fournisseur"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'directory', label: 'Répertoire' },
                { value: 'occasional', label: 'Occasionnel' },
                { value: 'new', label: 'Nouveau' },
              ]}
            />
            {mode === 'directory' && (
              <>
                <TextField
                  label="Rechercher un fournisseur"
                  icon="search"
                  value={supplierQuery}
                  onValue={setSupplierQuery}
                  placeholder="Nom ou téléphone"
                />
                {supplierHits.map((x) => (
                  <Button
                    key={x.id}
                    variant={x.id === supplierId ? 'primary' : 'secondary'}
                    block
                    icon={x.id === supplierId ? 'check' : 'building'}
                    onClick={() => setSupplierId(x.id)}
                  >
                    {x.name}
                    {x.occasional ? ' · occasionnel' : ''}
                  </Button>
                ))}
                {supplierHits.length === 0 && (
                  <p className="nx-subtle">
                    Aucun fournisseur trouvé : créez-le sans quitter la livraison.
                  </p>
                )}
              </>
            )}
            {mode === 'occasional' && (
              <TextField
                label="Nom du fournisseur occasionnel"
                value={occasional}
                onValue={setOccasional}
                hint="Vendeur ponctuel : son nom suffit."
              />
            )}
            {mode === 'new' && (
              <>
                <TextField
                  label="Nom ou raison sociale"
                  value={fresh.name}
                  onValue={(v) => setFresh({ ...fresh, name: v })}
                />
                {twin && (
                  <Banner tone="pending" title="Fournisseur déjà enregistré">
                    « {twin.name} » existe déjà.{' '}
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setSupplierId(twin.id);
                        setMode('directory');
                      }}
                    >
                      Choisir cette fiche
                    </Button>
                  </Banner>
                )}
                <TextField
                  label="Nom du contact (facultatif)"
                  value={fresh.contact}
                  onValue={(v) => setFresh({ ...fresh, contact: v })}
                />
                <TextField
                  label="Téléphone avec indicatif (facultatif)"
                  inputMode="tel"
                  value={fresh.phone}
                  onValue={(v) => setFresh({ ...fresh, phone: v })}
                  placeholder="+224 6XX XX XX XX"
                />
                <Button
                  icon="plus"
                  disabled={!fresh.name.trim() || twin !== undefined}
                  onClick={() => void createSupplier()}
                >
                  Enregistrer le fournisseur
                </Button>
              </>
            )}
          </div>
        </Card>
        <Card title="2 · Destination et document">
          <div className="nx-stack">
            <SelectField
              label="Magasin de destination"
              value={location}
              onChange={setLocation}
              options={view.locations.map((l) => ({
                value: l.id,
                label: l.counterName ? `${l.counterName} · ${l.name}` : l.name,
              }))}
            />
            <SelectField
              label="Document remis"
              value={doc}
              onChange={setDoc}
              options={(Object.keys(SUPPLIER_DOC_LABELS) as SupplierDoc[]).map((k) => ({
                value: k,
                label: SUPPLIER_DOC_LABELS[k],
              }))}
            />
            {doc !== 'none' && (
              <TextField label="Référence du document" value={reference} onValue={setReference} />
            )}
            <label className="nx-field">
              <span className="nx-field__label">Photo ou PDF du document</span>
              <input
                type="file"
                accept="image/*,application/pdf"
                capture="environment"
                multiple
                onChange={(e) => void addDocument(e.target.files)}
              />
            </label>
            {docs.length > 0 && (
              <Badge tone="offline">
                {docs.length} justificatif{docs.length > 1 ? 's' : ''} · Sur ce téléphone
              </Badge>
            )}
          </div>
        </Card>
      </div>
      <div className="nx-stack">
        <Card title="3 · Boissons et quantités">
          <div className="nx-stack">
            <TextField
              label="Ajouter une boisson du catalogue"
              icon="search"
              value={query}
              onValue={setQuery}
              placeholder="Nom de la boisson"
            />
            {candidates.map((p) => (
              <Button
                key={p.id}
                variant="secondary"
                icon="plus"
                block
                onClick={() => addLine(p.id, p.costFg ?? 0)}
              >
                {p.name}
              </Button>
            ))}
            {q && candidates.length === 0 && !newProduct && (
              <Button
                variant="ghost"
                icon="plus"
                onClick={() => setNewProduct({ name: query, category: '' })}
              >
                Créer la boisson « {query.trim()} »
              </Button>
            )}
            {newProduct && (
              <div className="nx-variance">
                <TextField
                  label="Nom de la boisson"
                  value={newProduct.name}
                  onValue={(v) => setNewProduct({ ...newProduct, name: v })}
                />
                <TextField
                  label="Catégorie"
                  value={newProduct.category}
                  onValue={(v) => setNewProduct({ ...newProduct, category: v })}
                  placeholder="Bières, Sodas…"
                />
                <div className="nx-actions">
                  <Button
                    icon="plus"
                    disabled={!newProduct.name.trim()}
                    onClick={() => void createProduct()}
                  >
                    Créer et ajouter
                  </Button>
                  <Button variant="ghost" onClick={() => setNewProduct(null)}>
                    Annuler
                  </Button>
                </div>
              </div>
            )}
            {lines.length === 0 && (
              <EmptyState icon="box" title="Aucune boisson">
                Recherchez une boisson du document pour l’ajouter.
              </EmptyState>
            )}
            {lines.map((l, i) => {
              const c = computed[i];
              if (!c) return null;
              const pks = packsOf(l.productId);
              return (
                <div key={l.productId} className="nx-variance" data-delivery-line>
                  <div className="nx-variance__head">
                    <span className="nx-orow__title">{productOf(l.productId)?.name ?? ''}</span>
                    <Button
                      variant="ghost"
                      size="md"
                      icon="x"
                      onClick={() => setLines(lines.filter((_, j) => j !== i))}
                    >
                      Retirer
                    </Button>
                  </div>
                  <SelectField
                    label="Conditionnement"
                    value={l.packagingId}
                    onChange={(v) => set(i, { packagingId: v })}
                    options={[
                      { value: '', label: 'À l’unité' },
                      ...pks.map((p) => ({
                        value: p.id,
                        label: `${PACKAGING_LABELS[p.kind as PackagingKind]} · ${p.label} (${String(p.units)})`,
                      })),
                    ]}
                  />
                  <div className="nx-grid-2">
                    {c.pk && (
                      <>
                        <Qty
                          label={`${c.pk.label} reçus`}
                          value={l.packs}
                          min={0}
                          max={10_000}
                          onChange={(v) => set(i, { packs: v })}
                        />
                        <Qty
                          label="Unités isolées"
                          value={l.loose}
                          min={0}
                          max={10_000}
                          onChange={(v) => set(i, { loose: v })}
                        />
                      </>
                    )}
                    <Qty
                      label="Facturées (unités)"
                      value={l.invoiced ?? 0}
                      min={0}
                      max={100_000}
                      onChange={(v) => set(i, { invoiced: v })}
                    />
                    <Qty
                      label="Acceptées (vendables)"
                      value={l.accepted}
                      min={0}
                      max={100_000}
                      onChange={(v) => set(i, { accepted: v })}
                    />
                    <Qty
                      label="Endommagées"
                      value={l.damaged}
                      min={0}
                      max={10_000}
                      onChange={(v) => set(i, { damaged: v })}
                    />
                    <Qty
                      label="En quarantaine"
                      value={l.quarantine}
                      min={0}
                      max={10_000}
                      onChange={(v) => set(i, { quarantine: v })}
                    />
                    <Qty
                      label="Refusées"
                      value={l.refused}
                      min={0}
                      max={10_000}
                      onChange={(v) => set(i, { refused: v })}
                    />
                    <Qty
                      label="À retourner"
                      value={l.toReturn}
                      min={0}
                      max={10_000}
                      onChange={(v) => set(i, { toReturn: v })}
                    />
                  </div>
                  <TextField
                    label={
                      c.pk
                        ? `Prix d’achat par ${c.pk.label.toLowerCase()} (FG)`
                        : 'Prix d’achat unitaire (FG)'
                    }
                    inputMode="numeric"
                    value={fmt(l.priceFg)}
                    onValue={(v) => set(i, { priceFg: num(v) })}
                    hint="Figé à l’entrée : chaque sortie gardera ce coût."
                  />
                  <p className="nx-subtle">
                    Reçues {c.received}
                    {c.pk ? ` (${String(c.composed)} en conditionnements)` : ''} · coût unitaire{' '}
                    {fgText(c.money.unitCostFg)} · montant {fgText(c.money.totalFg)}
                    {c.ctl.missing > 0 ? ` · manquantes ${String(c.ctl.missing)}` : ''}
                    {c.ctl.toRegularize > 0 ? ` · à régulariser ${String(c.ctl.toRegularize)}` : ''}
                  </p>
                </div>
              );
            })}
          </div>
        </Card>
        <Card title="4 · Paiement et récapitulatif">
          <div className="nx-stack" data-delivery-summary>
            {doc === 'none' || doc === 'delivery_note' ? (
              <p className="nx-subtle">
                Sans facture : la dette s’enregistrera à la réception de la facture, sans seconde
                entrée en stock.
              </p>
            ) : (
              <>
                <Segmented
                  label="Situation du paiement"
                  value={pay}
                  onChange={setPay}
                  options={[
                    { value: 'credit', label: 'Non payée' },
                    ...(payCaps?.pay ? [{ value: 'now' as const, label: 'Payée maintenant' }] : []),
                    { value: 'later', label: 'Facture plus tard' },
                  ]}
                />
                {pay !== 'later' && (
                  <TextField
                    label="Montant facturé (FG)"
                    inputMode="numeric"
                    value={fmt(invoiceFg)}
                    onValue={(v) => setInvoiceFg(num(v))}
                    hint={invoiceFg !== total ? `Montant des lignes : ${fgText(total)}` : undefined}
                  />
                )}
                {pay === 'now' && payCaps && (
                  <SelectField
                    label="Provenance"
                    value={source}
                    onChange={setSource}
                    options={[
                      ...payCaps.moneyAccounts.map((m) => ({ value: m.id, label: m.label })),
                      { value: 'owner_funds', label: 'Fonds du patron' },
                    ]}
                  />
                )}
              </>
            )}
            <dl className="nx-impact">
              <dt>Fournisseur</dt>
              <dd>{supplierName || '—'}</dd>
              <dt>Vendables</dt>
              <dd className="nx-num nx-mint">{sum.accepted}</dd>
              <dt>Endommagées, quarantaine, à retourner</dt>
              <dd className="nx-num nx-amber">{sum.damaged}</dd>
              <dt>Refusées</dt>
              <dd className="nx-num">{sum.refused}</dd>
              <dt>Manquantes</dt>
              <dd className="nx-num">{sum.missing}</dd>
              <dt>À régulariser avec le fournisseur</dt>
              <dd className="nx-num">{sum.regularize}</dd>
              <dt>Montant des lignes</dt>
              <dd className="nx-num">{fgText(total)}</dd>
            </dl>
            {sum.regularize > 0 && (
              <p className="nx-subtle">
                La dette reste celle de la facture : une régularisation se fait sur justificatif ou
                par décision autorisée.
              </p>
            )}
            {problems.length > 0 && lines.length > 0 && (
              <Banner tone="pending" title="À compléter">
                {problems.join(' ')}
              </Banner>
            )}
            <Button
              block
              size="lg"
              icon="checkCircle"
              busy={busy}
              disabled={problems.length > 0 || !view.caps.receive}
              onClick={() => void submit()}
            >
              Confirmer la réception
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
