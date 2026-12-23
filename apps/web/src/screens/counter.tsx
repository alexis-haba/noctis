// Lot 1 — comptoir du gérant (maquettes 091 et 096 : liste + détail sur grand écran ; 099 : vente directe).
// Recevoir, accepter (réservation, D16) ou refuser avec motif, remettre (sortie au coût figé, D17), encaisser
// le client au comptoir, compter une remise d'argent (D6 : écart examiné, jamais effacé), valider ou refuser
// une demande d'annulation quand on est le gérant d'origine (S19). Le moteur revérifie chaque droit.
import { allocatePayment, changeDue, fg, tabTotals } from '@noctis/domain';
import {
  type CancelRequestView,
  type ServiceOrder,
  type ServiceSnapshot,
  type TransferView,
} from '@noctis/sync/service';
import {
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  ConfirmDialog,
  EmptyState,
  Icon,
  Stat,
  StatePill,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { count } from '../lib/text.ts';
import { uuidv7 } from '../lib/device.ts';
import { go, useRoute } from '../lib/router.tsx';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { lineAmount, lineState, linesOf, orderState, shownQty, tabPlace } from '../lib/view.ts';
import { CancelApproveDialog } from './cancel-approve.tsx';
import { DirectSale } from './direct-sale.tsx';
import { AgePill, OrderActions, QtyFacts, RushBoard, useNow, useRush } from './counter-actions.tsx';
import { AppShell, useGuard } from './home.tsx';
import { RushToggle } from './shell.tsx';
import { NoNight, PendingStrip, ViewBanner, WithSnap } from './service-ui.tsx';

const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');
const amountText = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');

type Filter = 'board' | 'new' | 'deliver' | 'done' | 'cancel' | 'money' | 'all';

export function CounterScreen() {
  useGuard();
  const svc = useService();
  // Nuit Indigo : bandeau d'ambiance et vente directe ; en mode Rush, bannière compacte (planche 01, D57).
  const [rush] = useRush(svc.snap?.me.memberId ?? '');
  return (
    <AppShell
      title="Comptoir"
      rush
      heroPhone={false}
      hero={
        rush || svc.snap?.night?.status !== 'operating' ? undefined : (
          <Button size="lg" icon="plus" onClick={() => go('/comptoir/vente')}>
            Vente directe
          </Button>
        )
      }
    >
      <ViewBanner />
      <WithSnap>{() => <Counter />}</WithSnap>
    </AppShell>
  );
}

/**
 * Pro (complément D86–D97) : ma caisse a encaissé une consommation d'un autre comptoir, annulée depuis. Je rends
 * la somme au client moi-même, sans attendre la fermeture. Visible même en Rush : un client attend.
 */
function RefundsDue() {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [busy, setBusy] = useState<string | null>(null);
  const dues = snap.refundsDue ?? [];
  if (dues.length === 0) return null;
  return (
    <div className="nx-stack nx-stack--sm" data-refunds-due>
      {dues.map((d) => (
        <Banner
          key={d.id}
          tone="pending"
          icon="coins"
          title={`Remboursement à verser : ${fgText(d.amountFg)}`}
          action={
            <Button
              size="md"
              icon="check"
              busy={busy === d.id}
              onClick={() => {
                setBusy(d.id);
                void svc
                  .capture('refund.pay', { payoutId: uuidv7(), refundDueId: d.id })
                  .then(() => {
                    toast(
                      'pending',
                      'Remboursement envoyé · en attente de confirmation du serveur',
                    );
                  })
                  .catch((e: unknown) => {
                    toast('error', e instanceof Error ? e.message : 'Saisie impossible');
                  })
                  .finally(() => {
                    setBusy(null);
                  });
              }}
            >
              Rendu au client
            </Button>
          }
        >
          {d.product} · annulé au {d.counterName} ({d.reason}). Encaissé par votre caisse : rendez
          la somme au client, puis confirmez.
        </Banner>
      ))}
    </div>
  );
}

function Counter() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const { params } = useRoute();
  const [filter, setFilter] = useState<Filter>((params.get('f') as Filter | null) ?? 'board');
  const [sel, setSel] = useState<string | null>(params.get('id'));
  // D57 : mode Rush, préférence de cet appareil pour cet utilisateur ; les protections restent identiques.
  const [rush] = useRush(snap.me.memberId);
  // Téléphone : indicateurs financiers repliés, les commandes d'abord.
  const [showStats, setShowStats] = useState(false);
  const now = useNow();
  // Lien vers un autre filtre alors que l'écran est déjà ouvert : on suit l'adresse.
  const fParam = params.get('f') as Filter | null;
  const idParam = params.get('id');
  useEffect(() => {
    if (fParam) setFilter(fParam);
    setSel(idParam);
  }, [fParam, idParam]);
  if (!snap.night) return <NoNight />;
  if (!snap.myShift)
    return (
      <EmptyState icon="register" title="Caisse non ouverte">
        Ouvrez votre caisse depuis l’accueil pour recevoir les commandes.
        <div style={{ marginTop: 16 }}>
          <Button icon="home" onClick={() => go('/accueil')}>
            Accueil
          </Button>
        </div>
      </EmptyState>
    );
  const counterId = snap.myShift.counterId;
  const counter = snap.counters.find((c) => c.id === counterId);
  const orders = snap.orders
    .filter((o) => o.counterId === counterId)
    .sort((a, b) => b.number - a.number);
  const withLines = orders.map((o) => ({ o, lines: linesOf(snap, o) }));
  const pendingReqs = snap.cancelRequests.filter((r) => r.status === 'pending');
  const reqLineIds = new Set(pendingReqs.map((r) => r.lineId));
  const toConfirm = snap.transfers.filter(
    (t) => t.status === 'declared' && t.toShiftId === snap.myShift?.id,
  );
  const groups: Record<Exclude<Filter, 'money' | 'board'>, typeof withLines> = {
    new: withLines.filter(({ lines }) => lines.some((l) => l.status === 'pending')),
    deliver: withLines.filter(({ lines }) =>
      lines.some((l) => l.status === 'accepted' && l.reservedQty > 0),
    ),
    done: withLines.filter(
      ({ lines }) =>
        lines.length > 0 &&
        lines.every(
          (l) => l.status !== 'pending' && !(l.status === 'accepted' && l.reservedQty > 0),
        ),
    ),
    cancel: withLines.filter(({ lines }) => lines.some((l) => reqLineIds.has(l.lineId))),
    all: withLines,
  };
  const list = filter === 'money' || filter === 'board' ? [] : groups[filter];
  const current =
    sel && filter !== 'money' && filter !== 'board'
      ? (withLines.find((x) => x.o.id === sel) ?? null)
      : (list[0] ?? null);
  const transfer =
    filter === 'money' ? (toConfirm.find((t) => t.id === sel) ?? toConfirm[0] ?? null) : null;

  // Planche 01 : le service se lit en colonnes (Nouvelles, À remettre, Annulations, À surveiller).
  // Mode Rush : les files Nouvelles / À remettre / Remises se lisent uniquement en colonnes.
  const board =
    filter === 'board' || (rush && (filter === 'new' || filter === 'deliver' || filter === 'done'));
  const myShiftId = snap.myShift.id;
  const variance = snap.transfers
    .filter((t) => t.toShiftId === myShiftId && t.varianceFg !== null)
    .reduce((a, t) => a + (t.varianceFg ?? 0), 0);
  const chipItems = [
    {
      value: 'board' as const,
      label: 'Service',
      count: groups.new.length,
      alert: groups.new.length > 0,
    },
    ...(rush
      ? []
      : [
          { value: 'new' as const, label: 'Nouvelles', count: groups.new.length },
          { value: 'deliver' as const, label: 'À remettre', count: groups.deliver.length },
          { value: 'done' as const, label: 'Remises', count: groups.done.length },
        ]),
    {
      value: 'cancel' as const,
      label: 'Annulations',
      count: groups.cancel.length,
      alert: groups.cancel.length > 0,
    },
    {
      value: 'money' as const,
      label: 'Remises d’argent',
      count: toConfirm.length,
      alert: toConfirm.length > 0,
    },
    { value: 'all' as const, label: 'Toutes' },
  ];

  return (
    <div className="nx-stack nx-stack--lg" data-rush={rush || undefined}>
      <div className="nx-row nx-row--wrap nx-counter-head">
        <span className="nx-eyebrow">
          {counter?.name ?? 'Comptoir'}
          <span className="nx-hide-phone">
            {' '}
            · caisse ouverte à {counter?.shift ? timeText(counter.shift.openedAt) : '—'}
          </span>
        </span>
        <span className="nx-row" style={{ gap: 8 }}>
          {/* Téléphone : l'interrupteur Rush quitte la barre supérieure et reste à portée ici. */}
          <span className="nx-show-phone">
            <RushToggle memberId={snap.me.memberId} />
          </span>
          {/* Vente directe toujours à un geste : bandeau sur grand écran, ici sur téléphone et en Rush. */}
          {snap.night.status === 'operating' && (
            <span className={rush ? undefined : 'nx-show-phone'}>
              <Button size="md" icon="plus" onClick={() => go('/comptoir/vente')}>
                Vente directe
              </Button>
            </span>
          )}
        </span>
      </div>
      <RefundsDue />
      {!rush && (
        <button
          type="button"
          className="nx-statsfold nx-show-phone"
          aria-expanded={showStats}
          onClick={() => setShowStats(!showStats)}
        >
          <span>
            Ventes <strong className="nx-num">{fgText(snap.myCounter?.salesFg ?? 0)}</strong>
          </span>
          <span>
            À encaisser{' '}
            <strong className="nx-num nx-amber">{fgText(snap.myCounter?.toCollectFg ?? 0)}</strong>
          </span>
          <Icon name={showStats ? 'chevronUp' : 'chevronDown'} />
        </button>
      )}
      {!rush && (
        <div className="nx-stats nx-stats--4" data-folded={!showStats || undefined}>
          <Stat label="Ventes" value={fgText(snap.myCounter?.salesFg ?? 0)} icon="cart" />
          <Stat
            label="Encaissé en caisse"
            value={fgText(snap.myCounter?.drawerFg ?? 0)}
            icon="coins"
            tone="positive"
          />
          <Stat
            label="À encaisser"
            value={fgText(snap.myCounter?.toCollectFg ?? 0)}
            icon="clock"
            tone="pending"
            hint={
              snap.myCounter?.reservedFg
                ? `Servi seulement · réservé ${fgText(snap.myCounter.reservedFg)}`
                : 'Servi seulement'
            }
          />
          <Stat
            label="Écart de remise"
            value={fgText(variance)}
            icon="alert"
            tone={variance < 0 ? 'negative' : undefined}
          />
        </div>
      )}
      {/* Téléphone : une seule rangée de filtres ; en vue Service, ce sont les onglets du tableau. */}
      <div className={board ? 'nx-hide-phone' : undefined}>
        <Chips
          label="Filtrer les commandes"
          value={filter}
          onChange={(f) => {
            setFilter(f);
            setSel(null);
          }}
          items={chipItems}
        />
      </div>
      <PendingStrip
        types={[
          'line.decide',
          'line.deliver',
          'line.cancel',
          'line.cancel_decline',
          'payment.record',
          'money.transfer.confirm',
          'sale.direct',
        ]}
      />
      {board ? (
        <RushBoard
          collapse={!rush}
          more={[
            {
              value: 'money',
              label: 'Remises d’argent',
              count: toConfirm.length,
              alert: toConfirm.length > 0,
              onSelect: () => setFilter('money'),
            },
            ...(rush ? [] : [{ value: 'all', label: 'Toutes', onSelect: () => setFilter('all') }]),
          ]}
          newOrders={groups.new}
          toDeliver={groups.deliver.filter(
            ({ lines }) => !lines.some((l) => l.status === 'pending'),
          )}
          cancels={groups.cancel}
          onCancel={(id) => {
            setFilter('cancel');
            setSel(id);
          }}
          watch={
            <WatchList
              counterId={counterId}
              transfers={toConfirm}
              onTransfer={(id) => {
                setFilter('money');
                setSel(id);
              }}
            />
          }
        />
      ) : (
        <div className="nx-split">
          <Card>
            {filter === 'money' ? (
              toConfirm.length === 0 ? (
                <EmptyState icon="coins" title="Aucune remise d’argent à compter" />
              ) : (
                <div className="nx-rows">
                  {toConfirm.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="nx-orow"
                      aria-current={transfer?.id === t.id || undefined}
                      onClick={() => setSel(t.id)}
                    >
                      <span>
                        <span className="nx-orow__title">{plainName(t.declaredByName)}</span>
                        <span className="nx-orow__sub" style={{ display: 'block' }}>
                          Déclarée à {timeText(t.declaredAt)}
                        </span>
                      </span>
                      <span className="nx-orow__end">
                        <StatePill tone="new">À compter</StatePill>
                        <span className="nx-orow__amount">
                          {t.blind ? 'À compter' : fgText(t.amountDeclaredFg)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )
            ) : list.length === 0 ? (
              <EmptyState icon="receipt" title="Aucune commande ici">
                Les commandes des serveurs arrivent en direct.
              </EmptyState>
            ) : (
              <div className="nx-rows">
                {list.map(({ o, lines }) => {
                  const st = orderState(lines, snap.cancelRequests);
                  const tab = snap.tabs.find((t) => t.id === o.tabId);
                  return (
                    <button
                      key={o.id}
                      type="button"
                      className="nx-orow"
                      aria-current={current?.o.id === o.id || undefined}
                      onClick={() => setSel(o.id)}
                    >
                      <span>
                        <span className="nx-orow__title">
                          #{o.number} ·{' '}
                          {o.kind === 'direct' ? 'Client debout' : tab ? tabPlace(snap, tab) : '—'}
                        </span>
                        <span className="nx-orow__sub" style={{ display: 'block' }}>
                          {plainName(o.waiterName)} · {timeText(o.occurredAt)}
                          {o.source === 'qr' ? ' · par QR' : ''}
                        </span>
                      </span>
                      <span className="nx-orow__end">
                        {lines.some((l) => l.status === 'pending') && (
                          <AgePill at={o.occurredAt} now={now} />
                        )}
                        <StatePill tone={st.tone}>{st.label}</StatePill>
                        <span className="nx-orow__amount">
                          {fgText(lines.reduce((a, l) => a + lineAmount(l), 0))}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>
          <div className="nx-split__detail">
            {filter === 'money' ? (
              transfer ? (
                <TransferDetail key={transfer.id} t={transfer} />
              ) : null
            ) : current ? (
              <OrderDetail key={current.o.id} order={current.o} />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function OrderDetail({ order }: { order: ServiceOrder }) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const lines = linesOf(snap, order);
  const tab = snap.tabs.find((t) => t.id === order.tabId) ?? null;
  const tabAllLines = tab ? snap.lines.filter((l) => l.tabId === tab.id) : [];
  // D6 (Standard) : le comptoir n'encaisse que la part de ses propres lignes ; le reste se règle aux autres
  // comptoirs, ou auprès du serveur. L'encaissement centralisé relève de la formule Pro (Lot 7.1).
  const myCounter = snap.myShift?.counterId;
  const ownLines = tabAllLines.filter((l) => l.counterId === myCounter);
  const ownDue = tabTotals(ownLines).dueFg;
  const othersDue = tab ? tab.dueFg - ownDue : 0;
  const otherNames = [
    ...new Set(
      tabAllLines
        .filter((l) => l.counterId !== myCounter && tabTotals([l]).dueFg > 0)
        .map((l) => snap.counters.find((c) => c.id === l.counterId)?.name ?? 'autre comptoir'),
    ),
  ];
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [pay, setPay] = useState(false);
  const [amount, setAmount] = useState(0);
  const [given, setGiven] = useState(0);
  const [decline, setDecline] = useState<CancelRequestView | null>(null);
  const pending = lines.filter((l) => l.status === 'pending');
  const toDeliver = lines.filter((l) => l.status === 'accepted' && l.reservedQty > 0);
  const reqs = snap.cancelRequests.filter(
    (r) => r.status === 'pending' && lines.some((l) => l.lineId === r.lineId),
  );
  const payPending = svc.pending.some(
    (o) => o.type === 'payment.record' && (o.env.payload as { tabId?: string }).tabId === tab?.id,
  );

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      toast('pending', label);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  const doPay = () =>
    run(`Encaissement de ${fgText(amount)} envoyé`, async () => {
      if (!tab) return;
      await svc.capture('payment.record', {
        paymentId: uuidv7(),
        tabId: tab.id,
        method: 'cash',
        amountFg: amount,
        allocations: allocatePayment(fg(amount), ownLines),
      });
      setPay(false);
    });
  const [approving, setApproving] = useState<CancelRequestView | null>(null);
  const aLine = approving ? lines.find((l) => l.lineId === approving.lineId) : undefined;
  const doDecline = () =>
    run('Refus de l’annulation envoyé au serveur', async () => {
      if (!decline) return;
      await svc.capture('line.cancel_decline', { requestId: decline.id, reason: reason.trim() });
      setDecline(null);
    });

  return (
    <Card
      title={`Commande #${String(order.number)}`}
      action={
        tab && tab.billedFg > 0 ? (
          tab.dueFg > 0 ? (
            <Badge tone="pending">À régler</Badge>
          ) : (
            <Badge tone="confirmed">Réglée</Badge>
          )
        ) : undefined
      }
    >
      <div className="nx-stack">
        <p className="nx-muted">
          {order.kind === 'direct' ? 'Client debout' : tab ? tabPlace(snap, tab) : '—'} ·{' '}
          {plainName(order.waiterName)}
          {tab ? ` · facture n° ${String(tab.number)}` : ''} · reçue à {timeText(order.occurredAt)}
        </p>
        {(order.source === 'qr' || order.capturedOffline) && (
          <div className="nx-row nx-row--wrap">
            {order.capturedOffline && (
              <Badge tone="offline" icon="wifiOff">
                Saisie hors ligne
              </Badge>
            )}
            {order.source === 'qr' && (
              <Badge tone="violet" icon="qr">
                Transmise par QR
              </Badge>
            )}
          </div>
        )}
        <div className="nx-lines">
          {lines.map((l) => {
            const req = snap.cancelRequests.filter((r) => r.lineId === l.lineId).at(-1);
            const st = lineState(l, req, 'counter');
            return (
              <div
                key={l.lineId}
                className="nx-line"
                data-struck={l.status === 'cancelled' || l.status === 'refused' || undefined}
              >
                <span className="nx-line__name">
                  {shownQty(l)} × {l.name}
                </span>
                <span className="nx-num" style={{ fontWeight: 750 }}>
                  {fgText(lineAmount(l))}
                </span>
                <span className="nx-line__meta">
                  <StatePill tone={st.tone}>{st.label}</StatePill>
                  {l.decidedByName && l.status !== 'pending' && (
                    <span>par {plainName(l.decidedByName)}</span>
                  )}
                  <QtyFacts line={l} />
                  {l.refuseReason && <span>Motif : {l.refuseReason}</span>}
                </span>
              </div>
            );
          })}
        </div>
        <div className="nx-total">
          <span>Total</span>
          <span className="nx-num">{fgText(lines.reduce((a, l) => a + lineAmount(l), 0))}</span>
        </div>
        {reqs.map((r) => {
          const line = lines.find((l) => l.lineId === r.lineId);
          const origin = line?.decidedBy === snap.me.memberId;
          return (
            <Banner
              key={r.id}
              tone="error"
              title={`Annulation demandée · ${String(r.qty)} × ${line?.name ?? ''}`}
              icon="alert"
            >
              <div className="nx-stack nx-stack--sm">
                <span>
                  {plainName(r.requestedByName)} · « {r.reason} » · {timeText(r.requestedAt)}
                </span>
                {origin ? (
                  <div className="nx-row nx-row--wrap">
                    <Button busy={busy} icon="check" onClick={() => setApproving(r)}>
                      Valider l’annulation
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        setReason('');
                        setDecline(r);
                      }}
                    >
                      Refuser
                    </Button>
                  </div>
                ) : (
                  <span>
                    Validation réservée à {plainName(line?.decidedByName ?? 'au gérant d’origine')}.
                  </span>
                )}
              </div>
            </Banner>
          );
        })}
        <OrderActions order={order} lines={lines} />
        {tab && ownDue > 0 && !payPending && (
          <Button
            variant={pending.length || toDeliver.length ? 'secondary' : 'primary'}
            block
            size="lg"
            icon="coins"
            onClick={() => {
              setAmount(ownDue);
              setGiven(0);
              setPay(true);
            }}
          >
            <span className="nx-btn__two">
              <span>Le client paie au comptoir</span>
              <span className="nx-num">{fgText(ownDue)}</span>
            </span>
          </Button>
        )}
        {tab && othersDue > 0 && (
          <p className="nx-subtle nx-center" data-others-due={othersDue}>
            Reste {fgText(othersDue)} à régler à {otherNames.join(', ')} ou auprès du serveur :
            chaque comptoir n’encaisse que ses boissons.
          </p>
        )}
      </div>
      <CancelApproveDialog request={approving} line={aLine} onClose={() => setApproving(null)} />
      <ConfirmDialog
        open={decline !== null}
        tone="danger"
        icon="x"
        title="Refuser l’annulation"
        confirmLabel="Refuser la demande"
        busy={busy}
        confirmDisabled={reason.trim().length < 3}
        onCancel={() => setDecline(null)}
        onConfirm={() => void doDecline()}
      >
        <TextField
          label="Motif renvoyé au serveur"
          value={reason}
          onValue={setReason}
          placeholder="Ex. : bouteille déjà ouverte"
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={pay}
        icon="coins"
        title="Le client paie au comptoir"
        confirmLabel={`Encaisser ${fgText(amount)}`}
        busy={busy}
        confirmDisabled={!tab || amount <= 0 || amount > ownDue || (given > 0 && given < amount)}
        onCancel={() => setPay(false)}
        onConfirm={() => void doPay()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          {/* Planche 05 : la part de chaque comptoir ; seul celui-ci encaisse la sienne (D6, Standard). */}
          <ul className="nx-checks" data-pay-split>
            {[...new Set(tabAllLines.map((l) => l.counterId))].map((cid) => {
              const due = tabTotals(tabAllLines.filter((l) => l.counterId === cid)).dueFg;
              const here = cid === myCounter;
              return (
                <li key={cid} data-ok={here || undefined}>
                  <Icon name={here ? 'register' : 'lock'} />
                  <span style={{ flex: 1 }}>
                    {snap.counters.find((c) => c.id === cid)?.name ?? 'Comptoir'}
                    {here ? ' · ici' : ' · à régler là-bas'}
                  </span>
                  <span className="nx-num">{fgText(due)}</span>
                </li>
              );
            })}
          </ul>
          <TextField
            label="Montant réglé (FG)"
            inputMode="numeric"
            value={amountText(amount)}
            onValue={(v) => setAmount(digits(v))}
            hint={
              othersDue > 0
                ? `Part de ce comptoir : ${fgText(ownDue)} (facture : ${fgText(tab?.dueFg ?? 0)})`
                : `Reste dû sur la facture : ${fgText(ownDue)}`
            }
            error={amount > ownDue ? 'Supérieur à la part de ce comptoir.' : null}
          />
          <TextField
            label="Billets reçus (FG, facultatif)"
            inputMode="numeric"
            value={amountText(given)}
            onValue={(v) => setGiven(digits(v))}
            hint={
              given >= amount && given > 0
                ? `Monnaie à rendre : ${fgText(changeDue(fg(amount), fg(given)))}`
                : undefined
            }
          />
          {given >= amount && given > 0 && (
            <dl className="nx-kv">
              <dt>Reçu</dt>
              <dd className="nx-num">{fgText(given)}</dd>
              <dt>Monnaie</dt>
              <dd className="nx-num nx-mint">{fgText(changeDue(fg(amount), fg(given)))}</dd>
            </dl>
          )}
          {othersDue > 0 && (
            <Banner
              tone="pending"
              title={`${fgText(othersDue)} à régler à ${otherNames.join(', ')}`}
              icon="alert"
            >
              Chaque comptoir n’encaisse que ses boissons.
            </Banner>
          )}
          <p>L’argent entre dans votre caisse, en espèces.</p>
        </div>
      </ConfirmDialog>
    </Card>
  );
}

function TransferDetail({ t }: { t: TransferView }) {
  const svc = useService();
  const toast = useToast();
  // D74 : relève à l'aveugle, l'entrant compte sans voir le comptage du sortant ; révélé après les deux.
  const blind = t.blind === true;
  const [counted, setCounted] = useState(blind ? 0 : t.amountDeclaredFg);
  const [entered, setEntered] = useState(!blind);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const variance = blind ? 0 : counted - t.amountDeclaredFg;
  async function confirm() {
    setBusy(true);
    try {
      await svc.capture('money.transfer.confirm', {
        transferId: t.id,
        amountReceivedFg: counted,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      toast(
        variance === 0 ? 'pending' : 'error',
        blind
          ? 'Comptage envoyé · les deux comptages s’affichent dans le journal de relève'
          : variance === 0
            ? 'Réception envoyée'
            : `Écart de ${fgText(variance)} : remise mise à examiner`,
      );
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title={t.kind === 'shift_handover' ? 'Relève · caisse remise' : 'Remise d’argent'}
      action={<Badge tone="pending">En transit</Badge>}
    >
      <div className="nx-stack">
        <dl className="nx-kv">
          <dt>{t.kind === 'shift_handover' ? 'Comptée par le sortant' : 'Remise par'}</dt>
          <dd>{plainName(t.declaredByName)}</dd>
          <dt>Déclarée à</dt>
          <dd>{timeText(t.declaredAt)}</dd>
          <dt>Montant déclaré</dt>
          <dd className="nx-num">
            {blind ? 'Masqué jusqu’à votre comptage' : fgText(t.amountDeclaredFg)}
          </dd>
        </dl>
        <TextField
          label="Montant compté (FG)"
          inputMode="numeric"
          value={entered ? amountText(counted) || '0' : ''}
          onValue={(v) => {
            setEntered(v.trim() !== '');
            setCounted(digits(v));
          }}
          {...(blind ? { hint: 'Comptez les espèces reçues : aucun montant n’est proposé.' } : {})}
        />
        {variance !== 0 && (
          <Banner tone="pending" title={`Écart : ${fgText(variance)} · à examiner`} icon="alert">
            {t.kind === 'shift_handover'
              ? 'Les deux comptages restent distincts et visibles. Aucun montant n’est corrigé.'
              : `Le client reste quitte. L’écart reste visible au nom de ${plainName(t.declaredByName)}, à examiner ; aucun montant n’est corrigé.`}
          </Banner>
        )}
        <TextField
          label="Note (facultatif)"
          value={note}
          onValue={setNote}
          maxLength={200}
          placeholder="Ex. : billet de 10 000 manquant"
        />
        <div className="nx-actions">
          {!blind && (
            <Button
              variant="secondary"
              icon="refresh"
              disabled={busy || counted === t.amountDeclaredFg}
              onClick={() => setCounted(t.amountDeclaredFg)}
            >
              Recompter
            </Button>
          )}
          <Button
            block
            size="lg"
            icon="checkCircle"
            busy={busy}
            disabled={!entered}
            onClick={() => void confirm()}
          >
            Confirmer {entered ? fgText(counted) : ''}
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ============================================================================ vente directe (099)
export function DirectSaleScreen() {
  useGuard();
  return (
    <AppShell title="Vente directe">
      <ViewBanner />
      <WithSnap>{() => <DirectSale />}</WithSnap>
    </AppShell>
  );
}

/** Planche 01, « À surveiller » : ruptures et derniers articles du comptoir, remises d'argent à compter. */
function WatchList({
  counterId,
  transfers,
  onTransfer,
}: {
  counterId: string;
  transfers: TransferView[];
  onTransfer: (id: string) => void;
}) {
  const snap = useService().snap as ServiceSnapshot;
  const seen = new Set<string>();
  const low = snap.catalog
    .filter((c) => {
      if (seen.has(c.productId)) return false;
      seen.add(c.productId);
      const left = c.freeByCounter[counterId];
      return left !== undefined && left <= 6;
    })
    .map((c) => ({ id: c.productId, name: c.name, left: c.freeByCounter[counterId] ?? 0 }))
    .sort((a, b) => a.left - b.left)
    .slice(0, 4);
  if (low.length === 0 && transfers.length === 0)
    return <p className="nx-subtle">Rien à signaler.</p>;
  return (
    <ul className="nx-watch">
      {transfers.map((t) => (
        <li key={t.id}>
          <button type="button" className="nx-watch__item" onClick={() => onTransfer(t.id)}>
            <Icon name="coins" />
            <span>
              <strong>
                Remise d’argent ·{' '}
                <span className="nx-amber">
                  {t.blind ? 'à l’aveugle' : fgText(t.amountDeclaredFg)}
                </span>
              </strong>
              <span className="nx-subtle">{plainName(t.declaredByName)} · à compter</span>
            </span>
            <Icon name="chevronRight" />
          </button>
        </li>
      ))}
      {low.map((p) => (
        <li key={p.id}>
          <span className="nx-watch__item" data-out={p.left === 0 || undefined}>
            <Icon name="box" />
            <span>
              <strong>
                {p.name} ·{' '}
                <span className={p.left === 0 ? 'nx-coral' : 'nx-amber'}>
                  {p.left === 0 ? 'rupture' : count(p.left, 'libre', 'libres')}
                </span>
              </strong>
              <span className="nx-subtle">Vendable à ce comptoir, hors réservations</span>
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
