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
  Skeleton,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { PageHead, ViewBanner } from './service-ui.tsx';
import { VarianceMatch } from './stock-control.tsx';
import { DeliveryForm } from './delivery-form.tsx';
import { TakeoverPanel } from './takeover.tsx';
import { BottlesPanel } from './bottles.tsx';

export interface ReceivingView {
  locations: { id: string; name: string; kind: string; counterName: string | null }[];
  products: { id: string; name: string; category: string; costFg: number | null }[];
  packagings: { id: string; productId: string; kind: string; label: string; units: number }[];
  suppliers: { id: string; name: string; occasional: boolean; phone: string | null }[];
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

const TITLES = {
  control: [
    'Reprise du stock',
    'Prenez en charge le stock de votre emplacement : NOCTIS demande un contrôle seulement quand la situation l’exige (D99).',
  ],
  bottles: [
    'Bouteilles entamées',
    'Chaque bouteille ouverte est suivie en ml : mesure du reste, transfert, perte. Un écart reste en ml.',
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
  const [tab, setTab] = useState<'control' | 'bottles' | 'match' | 'new' | 'damages' | 'history'>(
    'control',
  );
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
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  useEffect(() => {
    void load();
  }, [svc.snap]);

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
  const open = view.damages.filter((d) => d.left > 0);

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead eyebrow="Stock" title={TITLES[tab][0]} sub={TITLES[tab][1]} />
      <Chips
        label="Vue"
        value={tab}
        onChange={(v) => setTab(v)}
        items={[
          { value: 'control', label: 'Reprise du stock' },
          { value: 'bottles', label: 'Bouteilles entamées' },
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
      {tab === 'control' && <TakeoverPanel />}
      {tab === 'bottles' && <BottlesPanel />}
      {tab === 'match' && <VarianceMatch view={view} reload={() => void load()} />}
      {tab === 'new' && <DeliveryForm view={view} reload={() => void load()} />}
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
