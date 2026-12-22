// Planches Indigo 08 à 10 : stock du comptoir (réception depuis le magasin, en deux temps), relève de gérant
// (S12 : deux comptages distincts, argent en transit au nom du sortant) et clôture provisoire (contrôles,
// comptages de caisse, écarts visibles). Le moteur revérifie chaque droit ; l'interface ne fait que masquer.
import type { ServiceSnapshot } from '@noctis/sync/service';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Icon,
  ListItem,
  SelectField,
  Skeleton,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { go } from '../lib/router.tsx';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { ProductThumb } from './product-thumb.tsx';
import { NoNight, PageHead, ViewBanner, WithSnap } from './service-ui.tsx';

const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');
const amountText = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');

function useRun() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      toast('pending', label);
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

// ============================================================================ planche 08 : stock du comptoir
export function CounterStockScreen() {
  useGuard();
  return (
    <AppShell title="Stock du comptoir">
      <ViewBanner />
      <WithSnap>{() => <CounterStock />}</WithSnap>
    </AppShell>
  );
}

interface StockRow {
  productId: string;
  name: string;
  category: string;
  photo: ServiceSnapshot['catalog'][number]['photo'];
  free: number;
  reserved: number;
}

function CounterStock() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const { busy, run } = useRun();
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [received, setReceived] = useState<Record<string, number>>({});
  const [pick, setPick] = useState<{ qty: number; from: string; to: string } | null>(null);
  const shift = snap.myShift;
  const cs = snap.counterStock;
  const rows = useMemo(() => {
    const seen = new Map<string, StockRow>();
    for (const c of snap.catalog)
      if (c.stockHere && !seen.has(c.productId))
        seen.set(c.productId, {
          productId: c.productId,
          name: c.name,
          category: c.category,
          photo: c.photo,
          free: c.stockHere.free,
          reserved: c.stockHere.reserved,
        });
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [snap.catalog]);
  if (!snap.night) return <NoNight />;
  if (!shift || !cs)
    return (
      <EmptyState icon="box" title="Aucun comptoir tenu">
        Le stock du comptoir s’affiche pour le gérant qui tient sa caisse.
      </EmptyState>
    );
  const counterName = snap.counters.find((c) => c.id === shift.counterId)?.name ?? 'Comptoir';
  const q = query.trim().toLowerCase();
  // Par défaut : les produits présents au comptoir ou attendus du magasin ; les autres sur demande.
  const expected = new Set(cs.incoming.map((t) => t.productId));
  const stocked = (r: StockRow) => r.free + r.reserved > 0 || expected.has(r.productId);
  const matching = rows.filter((r) => !q || r.name.toLowerCase().includes(q));
  const shown = all || q ? matching : matching.filter(stocked);
  const hidden = matching.length - shown.length;
  const current = rows.find((r) => r.productId === sel) ?? shown[0] ?? null;
  const incoming = cs.incoming.filter((t) => t.productId === current?.productId);
  const fridge = cs.locations.find((l) => l.kind === 'fridge') ?? cs.locations[0];
  const pendingOps = svc.pending.filter(
    (o) => o.type === 'stock.transfer.receive' || o.type === 'stock.transfer.send',
  );

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow={counterName}
        title="Stock du comptoir"
        sub="Physique = réservé + libre. Accepter réserve ; seule la remise fait sortir le stock."
      />
      {pendingOps.length > 0 && (
        <Banner tone="pending" title="Mouvement de stock en attente du serveur" icon="clock">
          {count(pendingOps.length, 'saisie', 'saisies')} sur ce téléphone : le stock affiché sera
          mis à jour après confirmation.
        </Banner>
      )}
      <div className="nx-ops-split">
        <Card title="Produits" flush>
          <div className="nx-stack" style={{ padding: 16 }}>
            <TextField
              label="Rechercher un produit"
              value={query}
              onValue={setQuery}
              placeholder="Nom du produit"
            />
            <div className="nx-table-wrap">
              <table className="nx-stocktable" data-counter-stock>
                <thead>
                  <tr>
                    <th scope="col">Produit</th>
                    <th scope="col">Physique</th>
                    <th scope="col">Réservé</th>
                    <th scope="col">Libre</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr
                      key={r.productId}
                      data-selected={r.productId === current?.productId || undefined}
                      onClick={() => setSel(r.productId)}
                    >
                      <th scope="row">
                        <button type="button" className="nx-stocktable__name">
                          <ProductThumb small name={r.name} category={r.category} photo={r.photo} />
                          {r.name}
                        </button>
                      </th>
                      <td className="nx-num">{r.free + r.reserved}</td>
                      <td className="nx-num">{r.reserved}</td>
                      <td className="nx-num">
                        {r.free <= 0 ? (
                          <Badge tone="error">Rupture</Badge>
                        ) : (
                          <span className={r.free <= 6 ? 'nx-amber' : 'nx-mint'}>{r.free}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hidden > 0 && (
              <Button variant="ghost" block icon="chevronDown" onClick={() => setAll(true)}>
                {`Afficher ${count(hidden, 'produit sans stock', 'produits sans stock')} ici`}
              </Button>
            )}
          </div>
        </Card>
        {current && (
          <Card title="Approvisionnement">
            <div className="nx-stack">
              <div className="nx-row" style={{ gap: 12 }}>
                <ProductThumb
                  name={current.name}
                  category={current.category}
                  photo={current.photo}
                />
                <strong style={{ fontSize: '1.2rem' }}>{current.name}</strong>
              </div>
              {incoming.length === 0 && (
                <p className="nx-subtle">Aucune réception en attente pour ce produit.</p>
              )}
              {incoming.map((t) => {
                const qty = received[t.transferId] ?? t.qty;
                const mine = t.sentBy === snap.me.memberId;
                const physical = current.free + current.reserved;
                return (
                  <div key={t.transferId} className="nx-stack" data-incoming={t.transferId}>
                    <Badge tone="violet" icon="swap">
                      {t.fromName} → {cs.locations.find((l) => l.id === t.toLocationId)?.name ?? ''}
                    </Badge>
                    <p className="nx-subtle">
                      Envoyé par {plainName(t.sentByName)} à {timeText(t.sentAt)} :{' '}
                      {count(t.qty, 'unité', 'unités')}
                    </p>
                    <dl className="nx-kv">
                      <dt>Reste au comptoir</dt>
                      <dd className="nx-num">{physical}</dd>
                      <dt>Quantité reçue</dt>
                      <dd>
                        <Stepper
                          editable
                          label={`Quantité reçue · ${current.name}`}
                          value={qty}
                          min={0}
                          max={t.qty}
                          onChange={(v) => setReceived((s) => ({ ...s, [t.transferId]: v }))}
                        />
                      </dd>
                      <dt>Total physique après réception</dt>
                      <dd className="nx-num nx-gold">{physical + qty}</dd>
                    </dl>
                    {qty < t.qty && (
                      <Banner tone="pending" title="Quantité inférieure à l’envoi" icon="alert">
                        {count(
                          t.qty - qty,
                          'unité manquante sera examinée',
                          'unités manquantes seront examinées',
                        )}{' '}
                        au nom de l’envoi ; rien n’est corrigé en silence.
                      </Banner>
                    )}
                    {mine ? (
                      <p className="nx-subtle">
                        Vous avez envoyé ce transfert : un collègue confirme sa réception.
                      </p>
                    ) : (
                      <Button
                        block
                        size="lg"
                        icon="checkCircle"
                        busy={busy}
                        onClick={() =>
                          void run('Réception envoyée', () =>
                            svc.capture('stock.transfer.receive', {
                              transferId: t.transferId,
                              qtyReceived: qty,
                            }),
                          )
                        }
                      >
                        Confirmer la réception · {qty}
                      </Button>
                    )}
                  </div>
                );
              })}
              {cs.storerooms.length > 0 && fridge && (
                <Button
                  variant="secondary"
                  block
                  icon="plus"
                  onClick={() =>
                    setPick({ qty: 12, from: cs.storerooms[0]?.id ?? '', to: fridge.id })
                  }
                >
                  Prélever au magasin
                </Button>
              )}
              <p className="nx-subtle">
                Une réception ne se compte qu’une fois : elle est confirmée par une autre personne
                que celle qui a envoyé, puis le stock du comptoir augmente.
              </p>
            </div>
          </Card>
        )}
      </div>
      <ConfirmDialog
        open={pick !== null}
        icon="box"
        title={`Prélever au magasin · ${current?.name ?? ''}`}
        confirmLabel={`Envoyer ${String(pick?.qty ?? 0)}`}
        busy={busy}
        confirmDisabled={!pick || pick.qty <= 0 || !current}
        onCancel={() => setPick(null)}
        onConfirm={() => {
          if (!pick || !current) return;
          void run('Envoi au comptoir enregistré · à confirmer à la réception', () =>
            svc.capture('stock.transfer.send', {
              transferId: uuidv7(),
              productId: current.productId,
              fromLocationId: pick.from,
              toLocationId: pick.to,
              qty: pick.qty,
            }),
          ).then((ok) => ok && setPick(null));
        }}
      >
        {pick && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <SelectField
              label="Magasin"
              value={pick.from}
              onChange={(v) => setPick({ ...pick, from: v })}
              options={cs.storerooms.map((r) => ({ value: r.id, label: r.name }))}
            />
            <SelectField
              label="Vers"
              value={pick.to}
              onChange={(v) => setPick({ ...pick, to: v })}
              options={cs.locations.map((l) => ({ value: l.id, label: l.name }))}
            />
            <Stepper
              editable
              label="Quantité envoyée"
              value={pick.qty}
              min={1}
              max={500}
              onChange={(v) => setPick({ ...pick, qty: v })}
            />
            <p>
              Le stock passe « en transit » ; il n’est disponible au comptoir qu’après la réception
              confirmée par une autre personne.
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

// ============================================================================ planche 09 : relève de gérant
export function HandoverScreen() {
  useGuard();
  return (
    <AppShell title="Relève de gérant">
      <ViewBanner />
      <WithSnap>{() => <Handover />}</WithSnap>
    </AppShell>
  );
}

function Handover() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const { busy, run } = useRun();
  const me = snap.me.memberId;
  const open = snap.counters.filter((c) => c.shift);
  const own = open.find((c) => c.shift?.holderId === me);
  const supervise = snap.caps.supervise;
  const [counterId, setCounterId] = useState(own?.id ?? open[0]?.id ?? '');
  const [incoming, setIncoming] = useState('');
  const [counted, setCounted] = useState(0);
  const [kind, setKind] = useState<'normal' | 'provisional'>('normal');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  if (!snap.night) return <NoNight />;
  const counter = open.find((c) => c.id === counterId) ?? null;
  const holder = counter?.shift ?? null;
  const forced = holder !== null && holder.holderId !== me;
  const holders = new Set(open.map((c) => c.shift?.holderId));
  const candidates = snap.staff.filter(
    (s) => (s.role === 'manager' || s.role === 'head_manager') && !holders.has(s.memberId),
  );
  const lines = snap.lines.filter((l) => l.counterId === counterId);
  const toDeliver = lines.filter((l) => l.status === 'accepted' && l.reservedQty > 0).length;
  const pending = lines.filter((l) => l.status === 'pending').length;
  const tabs = new Set(
    lines
      .filter((l) => l.tabId && l.paidFg + l.creditedFg < l.qty * l.unitPriceFg)
      .map((l) => l.tabId),
  ).size;
  const transit = snap.transfers.filter(
    (t) => t.status === 'declared' && t.toShiftId === holder?.id,
  );
  const journal = snap.handovers ?? [];
  const toCount = snap.transfers.filter(
    (t) =>
      t.kind === 'shift_handover' && t.status === 'declared' && t.toShiftId === snap.myShift?.id,
  );
  const canSubmit =
    holder !== null &&
    incoming !== '' &&
    (!forced || reason.trim().length >= 3) &&
    (forced ? supervise : true);

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow="Journal de la soirée"
        title="Relève de gérant"
        sub="Le sortant compte la caisse ; l’entrant la recompte. Les deux comptages restent distincts."
      />
      {toCount.map((t) => (
        <Banner key={t.id} tone="pending" title="Caisse à recompter" icon="coins">
          {plainName(t.declaredByName)} vous remet le comptoir avec {fgText(t.amountDeclaredFg)}{' '}
          comptés. Comptez à votre tour dans « Remises d’argent » du comptoir.{' '}
          <Button variant="ghost" icon="arrowRight" onClick={() => go('/comptoir?f=money')}>
            Compter maintenant
          </Button>
        </Banner>
      ))}
      {open.length === 0 ? (
        <EmptyState icon="register" title="Aucun comptoir ouvert">
          La relève concerne un comptoir dont la caisse est ouverte.
        </EmptyState>
      ) : (
        <>
          {(supervise || !own) && open.length > 1 && (
            <SelectField
              label="Comptoir"
              value={counterId}
              onChange={setCounterId}
              options={open.map((c) => ({
                value: c.id,
                label: `${c.name} · ${plainName(c.shift?.holderName ?? '')}`,
              }))}
            />
          )}
          <div className="nx-handover" data-handover>
            <div className="nx-handover__who" data-out>
              <span className="nx-handover__tag">Sortant</span>
              <strong>{plainName(holder?.holderName ?? '—')}</strong>
            </div>
            <Icon name="arrowRight" />
            <div className="nx-handover__who" data-in>
              <span className="nx-handover__tag">Entrant</span>
              <SelectField
                label="Gérant qui reprend"
                value={incoming}
                onChange={setIncoming}
                options={[
                  { value: '', label: candidates.length ? 'Choisir' : 'Aucun gérant disponible' },
                  ...candidates.map((s) => ({ value: s.memberId, label: plainName(s.name) })),
                ]}
              />
            </div>
          </div>
          <div className="nx-ops-split">
            <Card title={`Comptage · ${counter?.name ?? ''}`}>
              <div className="nx-stack">
                <TextField
                  label={`Comptage de ${plainName(holder?.holderName ?? 'sortant')} (FG)`}
                  inputMode="numeric"
                  value={amountText(counted)}
                  onValue={(v) => setCounted(digits(v))}
                  hint="Comptage à l’aveugle : l’attendu s’affiche après l’envoi, avec l’écart."
                />
                <p className="nx-subtle">
                  Comptage de l’entrant : il le saisit sur son téléphone en recevant la caisse. Un
                  écart entre les deux reste à examiner.
                </p>
                {!forced && (
                  <SelectField
                    label="Type de relève"
                    value={kind}
                    onChange={setKind}
                    options={[
                      { value: 'normal', label: 'Normale' },
                      { value: 'provisional', label: 'Provisoire (retour prévu)' },
                    ]}
                  />
                )}
                {forced && (
                  <>
                    <Banner tone="pending" title="Relève forcée" icon="alert">
                      {plainName(holder.holderName)} ne fait pas lui-même sa relève : le motif est
                      obligatoire et journalisé. L’argent compté reste en transit à son nom.
                    </Banner>
                    <TextField
                      label="Motif"
                      value={reason}
                      onValue={setReason}
                      maxLength={200}
                      placeholder="Ex. : parti malade sans relève"
                    />
                  </>
                )}
              </div>
            </Card>
            <Card title="À transmettre">
              <ul className="nx-list" data-handover-open>
                <li>
                  <ListItem
                    icon={<Icon name="receipt" />}
                    title={count(
                      tabs,
                      'facture ouverte',
                      'factures ouvertes',
                      'Aucune facture ouverte',
                    )}
                    subtitle="Les factures restent à leurs serveurs"
                  />
                </li>
                <li>
                  <ListItem
                    icon={<Icon name="box" />}
                    title={count(
                      toDeliver,
                      'commande à remettre',
                      'commandes à remettre',
                      'Rien à remettre',
                    )}
                    subtitle={
                      pending ? `${count(pending, 'nouvelle', 'nouvelles')} à accepter` : ''
                    }
                  />
                </li>
                <li>
                  <ListItem
                    icon={<Icon name="refresh" />}
                    title={count(
                      transit.length,
                      'remise en transit',
                      'remises en transit',
                      'Aucune remise en transit',
                    )}
                    subtitle={transit.length ? 'À compter par l’entrant' : ''}
                  />
                </li>
              </ul>
            </Card>
          </div>
          <Banner
            tone="info"
            title="Les opérations passées restent attribuées à leur auteur."
            icon="info"
          >
            Ventes, remises et encaissements avant la relève restent au poste du sortant ; ses
            écarts restent identifiables.
          </Banner>
          <Button
            block
            size="lg"
            icon="check"
            disabled={!canSubmit}
            busy={busy}
            onClick={() => setConfirm(true)}
          >
            Confirmer la relève
          </Button>
        </>
      )}
      {journal.length > 0 && (
        <Card title="Relèves de la soirée">
          <ul className="nx-list" data-handover-journal>
            {journal.map((h) => {
              const name = snap.counters.find((c) => c.id === h.counterId)?.name ?? '';
              const gap = h.incomingCountFg === null ? null : h.incomingCountFg - h.outgoingCountFg;
              return (
                <li key={h.id}>
                  <div className="nx-hjournal">
                    <div className="nx-hjournal__head">
                      <Icon name="userSwap" />
                      <strong>{name}</strong>
                      <span className="nx-subtle">{timeText(h.at)}</span>
                      {gap === null ? (
                        <Badge tone="pending">En transit</Badge>
                      ) : gap === 0 && h.outgoingCountFg === h.expectedFg ? (
                        <Badge tone="confirmed">Écart 0 FG</Badge>
                      ) : (
                        <Badge tone="pending" icon="alert">
                          Écart {fgText(gap + h.outgoingCountFg - h.expectedFg)}
                        </Badge>
                      )}
                    </div>
                    <p>
                      {plainName(h.outgoingName)} → {plainName(h.incomingName)}
                      {h.kind === 'forced'
                        ? ` · forcée : ${h.reason ?? ''}`
                        : h.kind === 'provisional'
                          ? ' · provisoire'
                          : ''}
                    </p>
                    <dl className="nx-kv">
                      <dt>Attendu</dt>
                      <dd className="nx-num">{fgText(h.expectedFg)}</dd>
                      <dt>Comptage sortant</dt>
                      <dd className="nx-num">{fgText(h.outgoingCountFg)}</dd>
                      <dt>Comptage entrant</dt>
                      <dd className="nx-num">
                        {h.incomingCountFg === null ? 'en attente' : fgText(h.incomingCountFg)}
                      </dd>
                    </dl>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <ConfirmDialog
        open={confirm}
        icon="userSwap"
        title="Confirmer la relève"
        confirmLabel="Confirmer la relève"
        busy={busy}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          if (!holder) return;
          void run('Relève envoyée · l’entrant recompte la caisse', () =>
            svc.capture('shift.handover', {
              handoverId: uuidv7(),
              fromShiftId: holder.id,
              toShiftId: uuidv7(),
              incomingMemberId: incoming,
              cashCountId: uuidv7(),
              countedCashFg: counted,
              transferId: uuidv7(),
              kind: forced ? 'forced' : kind,
              ...(forced ? { reason: reason.trim() } : {}),
            }),
          ).then((ok) => {
            if (!ok) return;
            setConfirm(false);
            setIncoming('');
            setCounted(0);
            setReason('');
          });
        }}
      >
        <p>
          {plainName(holder?.holderName ?? '')} remet {counter?.name ?? 'le comptoir'} à{' '}
          {plainName(candidates.find((c) => c.memberId === incoming)?.name ?? '')} avec{' '}
          {fgText(counted)} comptés. Son poste est clos ; l’entrant ouvre le sien et recompte.
        </p>
      </ConfirmDialog>
    </div>
  );
}

// ============================================================================ planche 10 : clôture provisoire
interface ClosingView {
  night: { id: string; label: string; businessDate: string; status: string } | null;
  counters: {
    id: string;
    name: string;
    holderName: string | null;
    holderId: string | null;
    shiftId: string | null;
    open: boolean;
    count: {
      expectedFg: number;
      countedFg: number;
      varianceFg: number;
      by: string;
      at: string;
    } | null;
  }[];
  controls: {
    linesOpen: number;
    transfersInTransit: number;
    stockInTransit: number;
    paymentsToConfirm: number;
    variances: number;
    variancesFg: number;
    lateCash: number;
    lateCashFg: number;
  };
  caps: { endService: boolean; closeProvisional: boolean };
}

const NIGHT_STATE: Record<string, string> = {
  operating: 'Service en cours',
  service_ended: 'Service terminé',
  closed_provisional: 'Clôture provisoire',
};

export function ClosingScreen() {
  useGuard();
  return (
    <AppShell title="Clôture de soirée">
      <ViewBanner />
      <Closing />
    </AppShell>
  );
}

function Closing() {
  const s = useSession();
  const svc = useService();
  const { busy, run } = useRun();
  const [view, setView] = useState<ClosingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [counted, setCounted] = useState(0);
  const [ask, setAsk] = useState<'end' | 'close' | null>(null);
  const load = () =>
    s
      .call<ClosingView>('/club/closing')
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
  if (!view.night)
    return (
      <EmptyState icon="checkCircle" title="Aucune soirée à clôturer">
        La dernière soirée est verrouillée.
      </EmptyState>
    );
  const night = view.night;
  const me = svc.snap?.me.memberId;
  const current = view.counters.find((c) => c.id === sel) ?? view.counters[0] ?? null;
  const k = view.controls;
  const checks = [
    {
      ok: k.linesOpen === 0,
      label:
        k.linesOpen === 0
          ? 'Commandes traitées'
          : `${count(k.linesOpen, 'ligne', 'lignes')} encore en attente ou à remettre`,
    },
    {
      ok: k.transfersInTransit === 0,
      label:
        k.transfersInTransit === 0
          ? 'Remises d’argent comptées'
          : `${count(k.transfersInTransit, 'remise', 'remises')} d’argent en transit`,
    },
    {
      ok: k.stockInTransit === 0,
      label:
        k.stockInTransit === 0
          ? 'Aucun stock en transit'
          : `${count(k.stockInTransit, 'envoi', 'envois')} de stock à réceptionner`,
    },
    {
      ok: view.counters.every((c) => !c.open),
      label: view.counters.every((c) => !c.open)
        ? 'Toutes les caisses comptées'
        : count(view.counters.filter((c) => c.open).length, 'caisse ouverte', 'caisses ouvertes'),
    },
    {
      ok: k.variances === 0,
      label:
        k.variances === 0
          ? 'Aucun écart'
          : `${count(k.variances, 'écart', 'écarts')} à examiner (${fgText(k.variancesFg)}) · reste visible`,
    },
    {
      ok: k.lateCash === 0,
      label:
        k.lateCash === 0
          ? 'Aucune saisie tardive après comptage'
          : `${fgText(k.lateCashFg)} arrivés après comptage (${count(k.lateCash, 'caisse close', 'caisses closes')}) · à remettre`,
    },
  ];
  const own = current && current.open && current.holderId === me;

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow={`${night.label} · ${NIGHT_STATE[night.status] ?? night.status}`}
        title="Clôture de soirée"
        sub="La clôture provisoire garde les exceptions visibles ; la clôture définitive viendra avec les comptes du matin."
      />
      <div className="nx-ops-split">
        <Card title="Comptoirs">
          <div className="nx-stack">
            <ul className="nx-list" data-closing-counters>
              {view.counters.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="nx-orow nx-orow--icon"
                    aria-current={c.id === current?.id ? 'true' : undefined}
                    onClick={() => {
                      setSel(c.id);
                      setCounted(0);
                    }}
                  >
                    <Icon name="register" />
                    <span>
                      <span className="nx-orow__title">{c.name}</span>
                      <span className="nx-orow__sub" style={{ display: 'block' }}>
                        {plainName(c.holderName ?? 'Aucun poste')}
                      </span>
                    </span>
                    <span className="nx-orow__end">
                      {c.open ? (
                        <Badge tone="violet">Caisse ouverte</Badge>
                      ) : c.count && c.count.varianceFg !== 0 ? (
                        <Badge tone="pending" icon="alert">
                          À examiner
                        </Badge>
                      ) : c.shiftId ? (
                        <Badge tone="confirmed">Clôturé</Badge>
                      ) : (
                        <Badge tone="neutral">Fermé</Badge>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <h3 className="nx-h3">Contrôles</h3>
            <ul className="nx-checks" data-closing-checks>
              {checks.map((c) => (
                <li key={c.label} data-ok={c.ok || undefined}>
                  <Icon name={c.ok ? 'checkCircle' : 'alertCircle'} />
                  {c.label}
                </li>
              ))}
            </ul>
          </div>
        </Card>
        {current && (
          <Card title={`${current.name} · Espèces`}>
            <div className="nx-stack">
              {current.count ? (
                <dl className="nx-kv nx-kv--big" data-closing-cash>
                  <dt>Attendu</dt>
                  <dd className="nx-num">{fgText(current.count.expectedFg)}</dd>
                  <dt>Compté</dt>
                  <dd className="nx-num">{fgText(current.count.countedFg)}</dd>
                  <dt>Écart</dt>
                  <dd className={`nx-num ${current.count.varianceFg ? 'nx-amber' : 'nx-mint'}`}>
                    {fgText(current.count.varianceFg)}
                  </dd>
                </dl>
              ) : (
                <p className="nx-subtle">
                  {current.open
                    ? `Caisse tenue par ${plainName(current.holderName ?? '')} : elle compte et clôture depuis son poste.`
                    : 'Aucun comptage pour ce comptoir.'}
                </p>
              )}
              {current.count && (
                <p className="nx-subtle">
                  Compté par {plainName(current.count.by)} à {timeText(current.count.at)}. L’écart
                  reste au nom du titulaire, à examiner ; il n’est jamais effacé.
                </p>
              )}
              {own && current.shiftId && (
                <>
                  <TextField
                    label="Espèces comptées dans ma caisse (FG)"
                    inputMode="numeric"
                    value={amountText(counted)}
                    onValue={(v) => setCounted(digits(v))}
                    hint="Comptage à l’aveugle : l’attendu s’affiche après l’envoi."
                  />
                  <Button
                    block
                    icon="register"
                    busy={busy}
                    onClick={() =>
                      void run('Comptage envoyé', () =>
                        svc.capture('shift.close', {
                          shiftId: current.shiftId ?? '',
                          cashCountId: uuidv7(),
                          countedCashFg: counted,
                        }),
                      ).then(() => load())
                    }
                  >
                    Compter et clôturer ma caisse
                  </Button>
                </>
              )}
              {view.caps.endService && (
                <Button block size="lg" icon="clock" busy={busy} onClick={() => setAsk('end')}>
                  Terminer le service
                </Button>
              )}
              {view.caps.closeProvisional && (
                <Button block size="lg" icon="check" busy={busy} onClick={() => setAsk('close')}>
                  {night.status === 'closed_provisional'
                    ? 'Nouvelle version provisoire'
                    : 'Clôture provisoire'}
                </Button>
              )}
            </div>
          </Card>
        )}
      </div>
      <ConfirmDialog
        open={ask !== null}
        icon={ask === 'end' ? 'clock' : 'check'}
        title={ask === 'end' ? 'Terminer le service' : 'Clôture provisoire'}
        confirmLabel={ask === 'end' ? 'Terminer le service' : 'Clôturer provisoirement'}
        busy={busy}
        onCancel={() => setAsk(null)}
        onConfirm={() => {
          const type = ask === 'end' ? 'night.end_service' : 'night.close_provisional';
          void run(ask === 'end' ? 'Fin du service envoyée' : 'Clôture provisoire envoyée', () =>
            svc.capture(type, { nightId: night.id }),
          ).then((ok) => {
            if (ok) setAsk(null);
            void load();
          });
        }}
      >
        {ask === 'end' ? (
          <p>
            Plus aucune nouvelle commande sur cette soirée. Les saisies faites hors ligne avant
            cette heure restent rattachées à la soirée à leur arrivée.
          </p>
        ) : (
          <p>
            Le rapport provisoire est figé dans une version. Les exceptions ouvertes (
            {checks.filter((c) => !c.ok).length}) restent visibles et traçables.
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
