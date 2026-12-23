// Lot 3 · 3.2 (S30, D17) : livraisons et registre des dommages. Le gérant saisit, par produit, les quantités
// attendues, acceptées, abîmées et à retourner, au coût du bon ; seules les acceptées deviennent vendables. Chaque
// dommage attend une décision nommée et motivée : retour au fournisseur ou perte définitive. Saisie possible hors
// ligne (boîte d'envoi) ; le serveur revérifie les droits et fait foi.
import {
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  ConfirmDialog,
  EmptyState,
  SelectField,
  Skeleton,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { PageHead, ViewBanner } from './service-ui.tsx';
import { Qty, RemainderCheck, VarianceMatch } from './stock-control.tsx';

export interface ReceivingView {
  locations: { id: string; name: string; kind: string; counterName: string | null }[];
  products: { id: string; name: string; category: string; costFg: number | null }[];
  receipts: {
    id: string;
    at: string;
    locationName: string;
    supplierName: string | null;
    reference: string | null;
    receivedByName: string;
    valueFg: number;
    lines: {
      productName: string;
      expected: number | null;
      delivered: number;
      accepted: number;
      damaged: number;
      toReturn: number;
      unitCostFg: number;
    }[];
  }[];
  damages: {
    id: string;
    at: string;
    productName: string;
    locationName: string;
    cause: 'damaged' | 'to_return';
    source: 'receipt' | 'count';
    qty: number;
    left: number;
    valueFg: number;
    recordedByName: string;
    decisions: {
      decision: 'returned' | 'written_off';
      qty: number;
      reason: string;
      by: string;
      at: string;
    }[];
  }[];
  control: {
    mode: 'strict' | 'flexible';
    nightId: string;
    nightLabel: string;
    previousLabel: string | null;
    locations: { id: string; checked: boolean; moved: boolean; products: string[] }[];
  } | null;
  variances: {
    id: string;
    at: string;
    nightLabel: string | null;
    productId: string;
    productName: string;
    locationId: string;
    locationName: string;
    qty: number;
    valueFg: number;
    attribution: string | null;
    countId: string | null;
    lastCounted: number | null;
    countedBy: string | null;
  }[];
  matches: {
    id: string;
    at: string;
    productName: string;
    qty: number;
    plusLocation: string;
    minusLocation: string;
    reason: string;
    validatedBy: string;
    authorizedBy: string | null;
  }[];
  caps: { receive: boolean; decide: boolean; count: boolean; match: boolean };
}

interface Draft {
  productId: string;
  expected: number | null;
  accepted: number;
  damaged: number;
  toReturn: number;
  costFg: number;
}

const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');

const TITLES = {
  control: [
    'Restes à la reprise',
    'Avant tout mouvement, comptez ce qui reste : l’écart revient à la soirée précédente (S33).',
  ],
  match: [
    'Écarts de stock',
    'Un excédent et un manquant opposés sur deux emplacements se rapprochent, avec motif et accord.',
  ],
  new: [
    'Livraisons',
    'Seules les quantités acceptées deviennent vendables. Le reste part au registre des dommages, au coût du bon.',
  ],
  damages: ['Registre des dommages', 'Chaque dommage attend une décision nommée et motivée.'],
  history: ['Bons reçus', 'Les vingt derniers bons de livraison.'],
} as const;
const CAUSE = { damaged: 'Abîmé', to_return: 'À retourner' } as const;

export function DeliveriesScreen() {
  useGuard();
  return (
    <AppShell title="Contrôle du stock">
      <ViewBanner />
      <Deliveries />
    </AppShell>
  );
}

function Deliveries() {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const [view, setView] = useState<ReceivingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'control' | 'match' | 'new' | 'damages' | 'history'>('control');
  const [location, setLocation] = useState('');
  const [supplier, setSupplier] = useState('');
  const [reference, setReference] = useState('');
  const [query, setQuery] = useState('');
  const [lines, setLines] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [decide, setDecide] = useState<{
    id: string;
    decision: 'returned' | 'written_off';
    qty: number;
    max: number;
    reason: string;
    reference: string;
  } | null>(null);

  const load = () =>
    s
      .call<ReceivingView>('/club/stock/receiving')
      .then((v) => {
        setView(v);
        setError(null);
        setLocation((l) => l || (v.locations[0]?.id ?? ''));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  useEffect(() => {
    void load();
  }, [svc.snap]);

  const totals = useMemo(
    () =>
      lines.reduce(
        (a, l) => ({
          accepted: a.accepted + l.accepted,
          damaged: a.damaged + l.damaged + l.toReturn,
          missing:
            a.missing + Math.max(0, (l.expected ?? 0) - (l.accepted + l.damaged + l.toReturn)),
          value: a.value + (l.accepted + l.damaged + l.toReturn) * l.costFg,
        }),
        { accepted: 0, damaged: 0, missing: 0, value: 0 },
      ),
    [lines],
  );

  if (error && !view)
    return (
      <Banner tone="error" title="Lecture impossible">
        {error}
      </Banner>
    );
  if (!view)
    return (
      <div className="nx-stack">
        <Skeleton />
        <Skeleton />
      </div>
    );
  const productOf = (id: string) => view.products.find((p) => p.id === id);
  const q = query.trim().toLowerCase();
  const candidates = q
    ? view.products
        .filter((p) => p.name.toLowerCase().includes(q) && !lines.some((l) => l.productId === p.id))
        .slice(0, 6)
    : [];
  const set = (i: number, patch: Partial<Draft>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const problems: string[] = [];
  if (!location) problems.push('Choisir le lieu de réception.');
  if (lines.length === 0) problems.push('Ajouter au moins un produit.');
  if (lines.some((l) => l.accepted + l.damaged + l.toReturn === 0))
    problems.push('Chaque ligne doit compter au moins une unité livrée.');
  const open = view.damages.filter((d) => d.left > 0);

  async function submit() {
    if (problems.length > 0) return;
    setBusy(true);
    try {
      await svc.capture('stock.receive', {
        receiptId: uuidv7(),
        locationId: location,
        ...(supplier.trim() ? { supplierName: supplier.trim() } : {}),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        lines: lines.map((l) => ({
          productId: l.productId,
          qty: l.accepted,
          unitCostFg: l.costFg,
          ...(l.damaged > 0 ? { damagedQty: l.damaged } : {}),
          ...(l.toReturn > 0 ? { toReturnQty: l.toReturn } : {}),
          ...(l.expected !== null ? { expectedQty: l.expected } : {}),
        })),
      });
      toast('pending', 'Réception envoyée · en attente de confirmation du serveur');
      setLines([]);
      setSupplier('');
      setReference('');
      void load();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead eyebrow="Stock" title={TITLES[tab][0]} sub={TITLES[tab][1]} />
      <Chips
        label="Vue"
        value={tab}
        onChange={(v) => setTab(v)}
        items={[
          { value: 'control', label: 'Restes à la reprise' },
          {
            value: 'match',
            label: `Écarts${view.variances.length ? ` · ${String(view.variances.length)}` : ''}`,
          },
          { value: 'new', label: 'Nouvelle livraison' },
          {
            value: 'damages',
            label: `Registre des dommages${open.length ? ` · ${String(open.length)}` : ''}`,
          },
          { value: 'history', label: 'Bons reçus' },
        ]}
      />
      {tab === 'control' && <RemainderCheck view={view} reload={() => void load()} />}
      {tab === 'match' && <VarianceMatch view={view} reload={() => void load()} />}
      {tab === 'new' && (
        <div className="nx-ops-split" data-delivery-form>
          <Card title="Bon de livraison">
            <div className="nx-stack">
              <SelectField
                label="Lieu de réception"
                value={location}
                onChange={setLocation}
                options={view.locations.map((l) => ({
                  value: l.id,
                  label: l.counterName ? `${l.counterName} · ${l.name}` : l.name,
                }))}
              />
              <TextField label="Fournisseur" value={supplier} onValue={setSupplier} />
              <TextField label="Référence du bon" value={reference} onValue={setReference} />
              <TextField
                label="Ajouter un produit"
                value={query}
                onValue={setQuery}
                placeholder="Nom du produit"
              />
              {candidates.map((p) => (
                <Button
                  key={p.id}
                  variant="secondary"
                  icon="plus"
                  block
                  onClick={() => {
                    setLines([
                      ...lines,
                      {
                        productId: p.id,
                        expected: null,
                        accepted: 0,
                        damaged: 0,
                        toReturn: 0,
                        costFg: p.costFg ?? 0,
                      },
                    ]);
                    setQuery('');
                  }}
                >
                  {p.name}
                </Button>
              ))}
            </div>
          </Card>
          <Card title="Quantités">
            <div className="nx-stack">
              {lines.length === 0 && (
                <EmptyState icon="box" title="Aucun produit">
                  Recherchez un produit du bon pour l’ajouter.
                </EmptyState>
              )}
              {lines.map((l, i) => {
                const p = productOf(l.productId);
                const delivered = l.accepted + l.damaged + l.toReturn;
                const missing = Math.max(0, (l.expected ?? 0) - delivered);
                return (
                  <div key={l.productId} className="nx-variance" data-delivery-line>
                    <div className="nx-variance__head">
                      <span className="nx-orow__title">{p?.name ?? ''}</span>
                      <Button
                        variant="ghost"
                        size="md"
                        icon="x"
                        onClick={() => setLines(lines.filter((_, j) => j !== i))}
                      >
                        Retirer
                      </Button>
                    </div>
                    <div className="nx-grid-2">
                      <Qty
                        label="Attendues (bon)"
                        value={l.expected ?? 0}
                        min={0}
                        max={10_000}
                        onChange={(v) => set(i, { expected: v })}
                      />
                      <Qty
                        label="Acceptées (vendables)"
                        value={l.accepted}
                        min={0}
                        max={10_000}
                        onChange={(v) => set(i, { accepted: v })}
                      />
                      <Qty
                        label="Abîmées"
                        value={l.damaged}
                        min={0}
                        max={10_000}
                        onChange={(v) => set(i, { damaged: v })}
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
                      label="Coût unitaire (FG)"
                      inputMode="numeric"
                      value={l.costFg ? new Intl.NumberFormat('fr-FR').format(l.costFg) : ''}
                      onValue={(v) => set(i, { costFg: digits(v) })}
                      hint="Figé à l’entrée : chaque sortie gardera ce coût."
                    />
                    <p className="nx-subtle">
                      Livrées {delivered}
                      {missing > 0 ? ` · manquantes ${String(missing)}` : ''}
                    </p>
                  </div>
                );
              })}
              {lines.length > 0 && (
                <dl className="nx-impact" data-delivery-summary>
                  <dt>Vendables</dt>
                  <dd className="nx-num nx-mint">{totals.accepted}</dd>
                  <dt>Registre des dommages</dt>
                  <dd className="nx-num nx-amber">{totals.damaged}</dd>
                  <dt>Manquantes</dt>
                  <dd className="nx-num">{totals.missing}</dd>
                  <dt>Valeur au coût</dt>
                  <dd className="nx-num">{fgText(totals.value)}</dd>
                </dl>
              )}
              {problems.length > 0 && lines.length > 0 && (
                <Banner tone="pending" title="À compléter" icon="alert">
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
                Enregistrer la livraison
              </Button>
            </div>
          </Card>
        </div>
      )}
      {tab === 'damages' && (
        <Card title="Registre des dommages" flush>
          <div className="nx-stack" style={{ padding: 16 }} data-damage-register>
            {view.damages.length === 0 && (
              <EmptyState icon="checkCircle" title="Aucun dommage">
                Les articles abîmés ou à retourner apparaîtront ici.
              </EmptyState>
            )}
            {view.damages.map((d) => (
              <div key={d.id} className="nx-variance" data-damage={d.id}>
                <div className="nx-variance__head">
                  <span>
                    <span className="nx-orow__title">{d.productName}</span>
                    <span className="nx-orow__sub" style={{ display: 'block' }}>
                      {d.locationName} · {d.source === 'receipt' ? 'livraison' : 'comptage'} à{' '}
                      {timeText(d.at)} · {plainName(d.recordedByName)}
                    </span>
                  </span>
                  <span className="nx-row" style={{ gap: 8 }}>
                    <Badge tone={d.cause === 'damaged' ? 'error' : 'pending'}>
                      {CAUSE[d.cause]}
                    </Badge>
                    <span className="nx-num">
                      {d.left}/{d.qty} · {fgText(d.valueFg)}
                    </span>
                  </span>
                </div>
                {d.decisions.map((x, k) => (
                  <p key={k} className="nx-subtle">
                    {x.decision === 'returned' ? 'Retourné au fournisseur' : 'Perte définitive'} ·{' '}
                    {count(x.qty, 'unité', 'unités')} · {plainName(x.by)} · {x.reason}
                  </p>
                ))}
                {d.left > 0 && view.caps.decide && (
                  <div className="nx-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <Button
                      variant="secondary"
                      icon="send"
                      onClick={() =>
                        setDecide({
                          id: d.id,
                          decision: 'returned',
                          qty: d.left,
                          max: d.left,
                          reason: '',
                          reference: '',
                        })
                      }
                    >
                      Retour fournisseur
                    </Button>
                    <Button
                      variant="secondary"
                      icon="alert"
                      onClick={() =>
                        setDecide({
                          id: d.id,
                          decision: 'written_off',
                          qty: d.left,
                          max: d.left,
                          reason: '',
                          reference: '',
                        })
                      }
                    >
                      Perte définitive
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
      {tab === 'history' && (
        <Card title="Bons reçus" flush>
          <div className="nx-stack" style={{ padding: 16 }} data-receipts>
            {view.receipts.length === 0 && (
              <EmptyState icon="box" title="Aucune livraison">
                Les bons enregistrés apparaîtront ici.
              </EmptyState>
            )}
            {view.receipts.map((r) => (
              <div key={r.id} className="nx-variance">
                <div className="nx-variance__head">
                  <span>
                    <span className="nx-orow__title">
                      {r.supplierName ?? 'Fournisseur non précisé'}
                      {r.reference ? ` · ${r.reference}` : ''}
                    </span>
                    <span className="nx-orow__sub" style={{ display: 'block' }}>
                      {r.locationName} · {timeText(r.at)} · {plainName(r.receivedByName)}
                    </span>
                  </span>
                  <span className="nx-num">{fgText(r.valueFg)}</span>
                </div>
                {r.lines.map((l, k) => (
                  <p key={k} className="nx-subtle">
                    {l.productName} : livrées {l.delivered}, acceptées {l.accepted}
                    {l.damaged ? `, abîmées ${String(l.damaged)}` : ''}
                    {l.toReturn ? `, à retourner ${String(l.toReturn)}` : ''}
                    {l.expected !== null && l.expected > l.delivered
                      ? `, manquantes ${String(l.expected - l.delivered)}`
                      : ''}{' '}
                    · {fgText(l.unitCostFg)} l’unité
                  </p>
                ))}
              </div>
            ))}
          </div>
        </Card>
      )}
      <ConfirmDialog
        open={decide !== null}
        icon={decide?.decision === 'returned' ? 'send' : 'alert'}
        title={decide?.decision === 'returned' ? 'Retour au fournisseur' : 'Perte définitive'}
        confirmLabel="Confirmer la décision"
        busy={busy}
        confirmDisabled={!decide || decide.reason.trim().length < 3 || decide.qty <= 0}
        onCancel={() => setDecide(null)}
        onConfirm={() => {
          if (!decide) return;
          setBusy(true);
          void svc
            .capture('damage.decide', {
              decisionId: uuidv7(),
              damageId: decide.id,
              decision: decide.decision,
              qty: decide.qty,
              reason: decide.reason.trim(),
              ...(decide.reference.trim() ? { reference: decide.reference.trim() } : {}),
            })
            .then(() => {
              toast('pending', 'Décision envoyée · en attente de confirmation du serveur');
              setDecide(null);
              void load();
            })
            .catch((e: unknown) =>
              toast('error', e instanceof Error ? e.message : 'Saisie impossible'),
            )
            .finally(() => setBusy(false));
        }}
      >
        {decide && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <Stepper
              editable
              label="Quantité"
              value={decide.qty}
              min={1}
              max={decide.max}
              onChange={(v) => setDecide({ ...decide, qty: v })}
            />
            <TextField
              label="Motif"
              value={decide.reason}
              onValue={(v) => setDecide({ ...decide, reason: v })}
            />
            {decide.decision === 'returned' && (
              <TextField
                label="Référence (avoir, bon de retour)"
                value={decide.reference}
                onValue={(v) => setDecide({ ...decide, reference: v })}
              />
            )}
            <p className="nx-subtle">
              {decide.decision === 'returned'
                ? 'Les articles quittent l’établissement ; l’avoir reste attendu du fournisseur.'
                : 'Les articles sortent en perte, au coût figé du constat. Rien n’est imputé à une personne.'}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
