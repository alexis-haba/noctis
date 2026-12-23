// D99 : « Reprise du stock ». Le serveur calcule le plan (aucun contrôle, ciblé, complet) avec les règles de gestion ;
// l'écran n'affiche aucune quantité théorique quand un comptage est exigé (à l'aveugle). Confirmer ne crée aucune
// écriture de stock. Saisie hors ligne : la reprise part par la boîte d'envoi, le serveur fait foi.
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
  TextAreaField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { Qty } from './stock-control.tsx';

export interface TakeoverView {
  nightId: string | null;
  locations: {
    id: string;
    name: string;
    kind: string;
    counterName: string | null;
    mode: 'auto' | 'smart' | 'strict';
    lastCount: { at: string; by: string | null } | null;
    previousHolder: string | null;
    references: number;
    bottles: number;
    openBottles: {
      id: string;
      number: number;
      product: string;
      ml: number | null;
      volumeMl: number | null;
      lastMeasureAt: string | null;
    }[];
    incidents: number;
    stale: boolean;
    plan: { required: 'none' | 'targeted' | 'full'; reasons: string[]; products: string[] };
    detail: { productId: string; qty: number }[] | null;
    done: { status: string; at: string; by: string } | null;
  }[];
  products: { id: string; name: string; category: string }[];
}
type Loc = TakeoverView['locations'][number];

const MODE: Record<Loc['mode'], string> = {
  auto: 'Reprise automatique',
  smart: 'Reprise intelligente',
  strict: 'Contrôle strict',
};
const placeName = (l: Loc) => (l.counterName ? `${l.counterName} · ${l.name}` : l.name);

/** Comptage à l'aveugle : recherche, filtre par catégorie, saisie rapide (des centaines de références). */
function BlindCount(props: {
  products: TakeoverView['products'];
  counted: Record<string, number>;
  onCount: (id: string, v: number) => void;
}) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const cats = [...new Set(props.products.map((p) => p.category))];
  const needle = q.trim().toLowerCase();
  const shown = props.products.filter(
    (p) =>
      (cat === 'all' || p.category === cat) && (!needle || p.name.toLowerCase().includes(needle)),
  );
  const left = props.products.filter((p) => props.counted[p.id] === undefined).length;
  return (
    <div className="nx-stack">
      <TextField
        label="Rechercher une référence"
        icon="search"
        value={q}
        onValue={setQ}
        placeholder="Nom du produit"
      />
      {cats.length > 1 && (
        <Chips
          label="Catégorie"
          value={cat}
          onChange={setCat}
          items={[{ value: 'all', label: 'Toutes' }, ...cats.map((c) => ({ value: c, label: c }))]}
        />
      )}
      <p className="nx-subtle" aria-live="polite">
        {left === 0
          ? 'Toutes les références sont comptées.'
          : `${count(left, 'référence', 'références')} à compter`}
      </p>
      <div className="nx-count-grid">
        {shown.map((p) => (
          <Qty
            key={p.id}
            label={p.name}
            value={props.counted[p.id] ?? 0}
            min={0}
            max={100_000}
            onChange={(v) => props.onCount(p.id, v)}
          />
        ))}
      </div>
    </div>
  );
}

function LocationTakeover(props: { loc: Loc; view: TakeoverView; reload: () => void }) {
  const { loc, view } = props;
  const svc = useService();
  const toast = useToast();
  const [voluntary, setVoluntary] = useState(false);
  const [detail, setDetail] = useState(false);
  const [anomaly, setAnomaly] = useState<string | null>(null);
  const [counted, setCounted] = useState<Record<string, number>>({});
  const [measured, setMeasured] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const counting = voluntary || loc.plan.required !== 'none';
  const toCount = useMemo(() => {
    const ids =
      loc.plan.required === 'targeted'
        ? loc.plan.products
        : loc.plan.required === 'full'
          ? loc.plan.products
          : (loc.detail ?? []).map((d) => d.productId);
    const set = new Set(ids);
    const list = view.products.filter((p) => set.has(p.id));
    return list.length > 0 || !voluntary ? list : view.products;
  }, [loc, view.products, voluntary]);
  const bottlesToMeasure = loc.plan.required === 'full' ? loc.openBottles : [];
  const missing =
    toCount.filter((p) => counted[p.id] === undefined).length +
    bottlesToMeasure.filter((b) => measured[b.id] === undefined).length;

  async function send(withCount: boolean, note?: string) {
    setBusy(true);
    try {
      await svc.capture('stock.takeover', {
        takeoverId: uuidv7(),
        locationId: loc.id,
        ...(withCount
          ? {
              countId: uuidv7(),
              lines: toCount.map((p) => ({ productId: p.id, countedQty: counted[p.id] ?? 0 })),
            }
          : {}),
        ...(bottlesToMeasure.length > 0
          ? {
              bottles: bottlesToMeasure.map((b) => ({
                measureId: uuidv7(),
                bottleId: b.id,
                measuredMl: measured[b.id] ?? 0,
              })),
            }
          : {}),
        ...(note ? { anomaly: note } : {}),
      });
      toast('pending', 'Prise en charge envoyée · en attente de confirmation du serveur');
      setCounted({});
      setMeasured({});
      setVoluntary(false);
      setAnomaly(null);
      props.reload();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  const facts: [string, string][] = [
    [
      'Dernier comptage',
      loc.lastCount
        ? `${timeText(loc.lastCount.at)}${loc.lastCount.by ? ` · ${loc.lastCount.by}` : ''}`
        : 'Aucun comptage fiable',
    ],
    ['Responsable précédent', loc.previousHolder ?? '—'],
    [
      'Contenu',
      `${count(loc.references, 'référence', 'références')}${
        loc.bottles >= 0 ? ` · ${count(loc.bottles, 'bouteille', 'bouteilles')}` : ''
      } · ${count(loc.openBottles.length, 'bouteille entamée', 'bouteilles entamées')}`,
    ],
    [
      'Incidents',
      loc.incidents === 0 ? 'Aucun incident' : count(loc.incidents, 'incident', 'incidents'),
    ],
    ['Mode de contrôle', MODE[loc.mode]],
  ];

  return (
    <Card title={`Reprise du stock — ${placeName(loc)}`} accent>
      <div className="nx-stack" data-takeover={loc.id}>
        <dl className="nx-facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {loc.stale && (
          <Banner tone="pending" title="Données peut-être anciennes">
            Le dernier état fiable date d’avant une synchronisation tardive ou dépasse la durée de
            validité : vérifiez avant de confirmer.
          </Banner>
        )}
        {loc.done ? (
          <Banner
            tone={loc.done.status === 'to_verify' ? 'pending' : 'confirmed'}
            title={
              loc.done.status === 'to_verify'
                ? 'Prise en charge à vérifier'
                : 'Stock pris en charge'
            }
          >
            {loc.done.by} · {timeText(loc.done.at)}
          </Banner>
        ) : (
          <>
            {loc.plan.required !== 'none' && (
              <Banner
                tone="pending"
                title={
                  loc.plan.required === 'full' ? 'Recomptage complet exigé' : 'Contrôle ciblé exigé'
                }
              >
                {loc.plan.reasons.join(' · ')}. Comptez ce qui est physiquement là : les quantités
                attendues ne sont pas affichées.
              </Banner>
            )}
            {!counting && (
              <div className="nx-actions">
                <Button icon="checkCircle" busy={busy} onClick={() => void send(false)}>
                  Confirmer la reprise
                </Button>
                <Button variant="secondary" icon="eye" onClick={() => setDetail(!detail)}>
                  Voir le détail du stock
                </Button>
                <Button variant="secondary" icon="clipboard" onClick={() => setVoluntary(true)}>
                  Effectuer un comptage volontaire
                </Button>
                <Button variant="ghost" icon="alert" onClick={() => setAnomaly('')}>
                  Signaler une anomalie
                </Button>
              </div>
            )}
            {detail && !counting && loc.detail && (
              <ul className="nx-list" data-takeover-detail>
                {loc.detail.map((d) => (
                  <li key={d.productId} className="nx-row">
                    <span>
                      {view.products.find((p) => p.id === d.productId)?.name ?? 'Produit'}
                    </span>
                    <strong>{d.qty}</strong>
                  </li>
                ))}
              </ul>
            )}
            {counting && (
              <>
                <BlindCount
                  products={toCount}
                  counted={counted}
                  onCount={(id, v) => setCounted({ ...counted, [id]: v })}
                />
                {bottlesToMeasure.length > 0 && (
                  <div className="nx-stack">
                    <h3 className="nx-h3">Bouteilles entamées</h3>
                    <div className="nx-count-grid">
                      {bottlesToMeasure.map((b) => (
                        <Qty
                          key={b.id}
                          label={`N° ${String(b.number)} · ${b.product} (ml)`}
                          value={measured[b.id] ?? 0}
                          min={0}
                          max={b.volumeMl ?? 5_000}
                          onChange={(v) => setMeasured({ ...measured, [b.id]: v })}
                        />
                      ))}
                    </div>
                  </div>
                )}
                <div className="nx-actions">
                  <Button
                    icon="checkCircle"
                    busy={busy}
                    disabled={missing > 0}
                    onClick={() => void send(true)}
                  >
                    Valider le comptage et prendre en charge
                  </Button>
                  {voluntary && (
                    <Button variant="ghost" onClick={() => setVoluntary(false)}>
                      Annuler
                    </Button>
                  )}
                </div>
              </>
            )}
          </>
        )}
        <ConfirmDialog
          open={anomaly !== null}
          title="Signaler une anomalie"
          confirmLabel="Confirmer la reprise avec l’anomalie"
          busy={busy}
          confirmDisabled={(anomaly ?? '').trim().length < 3}
          onConfirm={() => void send(false, (anomaly ?? '').trim())}
          onCancel={() => setAnomaly(null)}
        >
          <TextAreaField
            label="Ce que vous constatez"
            value={anomaly ?? ''}
            onValue={setAnomaly}
            placeholder="Ex. une caisse ouverte, des capsules abîmées…"
          />
        </ConfirmDialog>
      </div>
    </Card>
  );
}

export function TakeoverPanel() {
  const s = useSession();
  const svc = useService();
  const [view, setView] = useState<TakeoverView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const load = () =>
    s
      .call<TakeoverView>('/club/stock/takeover')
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
  if (!view) return <Skeleton />;
  if (!view.nightId)
    return (
      <EmptyState icon="clock" title="Aucune soirée ouverte">
        La prise en charge du stock se fait au début du service, soirée ouverte.
      </EmptyState>
    );
  if (view.locations.length === 0)
    return (
      <EmptyState icon="box" title="Aucun emplacement à prendre en charge">
        Ouvrir la soirée n’attribue aucun stock : seul le responsable d’un comptoir ou d’un magasin
        prend son stock en charge.
      </EmptyState>
    );
  const loc = view.locations.find((l) => l.id === pick) ?? view.locations[0];
  if (!loc) return null;
  return (
    <div className="nx-stack" data-takeover-panel>
      {view.locations.length > 1 && (
        <SelectField
          label="Emplacement"
          value={loc.id}
          onChange={setPick}
          options={view.locations.map((l) => ({
            value: l.id,
            label: `${placeName(l)} · ${l.done ? 'pris en charge' : l.plan.required === 'none' ? 'à confirmer' : 'contrôle exigé'}`,
          }))}
        />
      )}
      <Badge tone={loc.done ? 'confirmed' : 'pending'}>
        {loc.done ? 'Confirmé' : 'En attente'}
      </Badge>
      <LocationTakeover key={loc.id} loc={loc} view={view} reload={() => void load()} />
    </div>
  );
}
