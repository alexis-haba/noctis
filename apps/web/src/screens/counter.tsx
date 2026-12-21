// Lot 1 — comptoir du gérant (maquettes 091 et 096 : liste + détail sur grand écran ; 099 : vente directe).
// Recevoir, accepter (réservation, D16) ou refuser avec motif, remettre (sortie au coût figé, D17), encaisser
// le client au comptoir, compter une remise d'argent (D6 : écart examiné, jamais effacé), valider ou refuser
// une demande d'annulation quand on est le gérant d'origine (S19). Le moteur revérifie chaque droit.
import { allocatePayment, changeDue, fg, tabTotals, type CancelOutcome } from '@noctis/domain';
import {
  displayPrice,
  type CancelRequestView,
  type ServiceLine,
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
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Stat,
  StatePill,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { go, useRoute } from '../lib/router.tsx';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { lineAmount, lineState, linesOf, orderState, shownQty, tabPlace } from '../lib/view.ts';
import { CounterFavoritesEditor, categoriesOf, FAV, itemsOf, useFavorites } from './favorites.tsx';
import { AgePill, OrderActions, RushBoard, useNow, useRush } from './counter-actions.tsx';
import { AppShell, useGuard } from './home.tsx';
import { NoNight, PageHead, PendingStrip, ViewBanner, WithSnap } from './service-ui.tsx';

const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');
const amountText = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');

type Filter = 'new' | 'deliver' | 'done' | 'cancel' | 'money' | 'all';

export function CounterScreen() {
  useGuard();
  return (
    <AppShell title="Comptoir">
      <ViewBanner />
      <WithSnap>{() => <Counter />}</WithSnap>
    </AppShell>
  );
}

function Counter() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const { params } = useRoute();
  const [filter, setFilter] = useState<Filter>((params.get('f') as Filter | null) ?? 'new');
  const [sel, setSel] = useState<string | null>(params.get('id'));
  // D57 : mode Rush, préférence de cet appareil pour cet utilisateur ; les protections restent identiques.
  const [rush, setRush] = useRush(snap.me.memberId);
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
  const groups: Record<Exclude<Filter, 'money'>, typeof withLines> = {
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
  const list = filter === 'money' ? [] : groups[filter];
  const current =
    sel && filter !== 'money' ? (withLines.find((x) => x.o.id === sel) ?? null) : (list[0] ?? null);
  const transfer =
    filter === 'money' ? (toConfirm.find((t) => t.id === sel) ?? toConfirm[0] ?? null) : null;

  const board = rush && filter === 'new';
  const chipItems = [
    {
      value: 'new' as const,
      label: rush ? 'Service' : 'Nouvelles',
      count: groups.new.length,
      alert: groups.new.length > 0,
    },
    ...(rush
      ? []
      : [{ value: 'deliver' as const, label: 'À remettre', count: groups.deliver.length }]),
    ...(rush ? [] : [{ value: 'done' as const, label: 'Remises', count: groups.done.length }]),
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
      <PageHead
        eyebrow={`${counter?.name ?? 'Comptoir'} · caisse ouverte à ${counter?.shift ? timeText(counter.shift.openedAt) : '—'}`}
        title="Commandes"
        action={
          <div className="nx-row nx-row--wrap">
            <Button
              variant={rush ? 'primary' : 'secondary'}
              icon="bolt"
              aria-pressed={rush}
              onClick={() => {
                setRush(!rush);
                if (!rush && (filter === 'deliver' || filter === 'done')) setFilter('new');
              }}
            >
              Mode Rush
            </Button>
            <Button size="lg" icon="plus" onClick={() => go('/comptoir/vente')}>
              Vente directe
            </Button>
          </div>
        }
      />
      {!rush && (
        <div className="nx-stats">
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
          />
        </div>
      )}
      <Chips
        label="Filtrer les commandes"
        value={filter}
        onChange={(f) => {
          setFilter(f);
          setSel(null);
        }}
        items={chipItems}
      />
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
          newOrders={groups.new}
          toDeliver={groups.deliver.filter(
            ({ lines }) => !lines.some((l) => l.status === 'pending'),
          )}
          cancels={groups.cancel}
          onCancel={(id) => {
            setFilter('cancel');
            setSel(id);
          }}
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
                        <span className="nx-orow__amount">{fgText(t.amountDeclaredFg)}</span>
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
  const [outcome, setOutcome] = useState<CancelOutcome | ''>('');
  const [refundOk, setRefundOk] = useState(false);
  const aLine = approving ? lines.find((l) => l.lineId === approving.lineId) : undefined;
  const impact = approving && aLine ? cancelImpact(aLine, approving.qty) : null;
  const refundHere = aLine !== undefined && snap.myShift?.counterId === aLine.counterId;
  const doApprove = () =>
    run(
      impact && impact.refundFg > 0
        ? `Annulation validée · remboursement de ${fgText(impact.refundFg)} envoyé`
        : 'Annulation validée · envoyée',
      async () => {
        if (!approving || !impact) return;
        await svc.capture('line.cancel', {
          cancellationId: uuidv7(),
          lineId: approving.lineId,
          qty: approving.qty,
          reason: approving.reason,
          requestId: approving.id,
          ...(impact.fromDelivered > 0 && outcome !== '' ? { outcome } : {}),
          ...(impact.refundFg > 0 ? { refund: refundOk } : {}),
        });
        setApproving(null);
      },
    );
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
                  {(l.refusedQty ?? 0) > 0 && l.status !== 'refused' && (
                    <span>
                      {String(l.refusedQty)} refusée{(l.refusedQty ?? 0) > 1 ? 's' : ''}
                    </span>
                  )}
                  {l.reservedQty > 0 && l.deliveredQty > 0 && (
                    <span>
                      {String(l.deliveredQty)} remise{l.deliveredQty > 1 ? 's' : ''} ·{' '}
                      {String(l.reservedQty)} à remettre
                    </span>
                  )}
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
                    <Button
                      busy={busy}
                      icon="check"
                      onClick={() => {
                        setOutcome('');
                        setRefundOk(false);
                        setApproving(r);
                      }}
                    >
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
      <ConfirmDialog
        open={approving !== null}
        tone="danger"
        icon="alert"
        title={`Valider l’annulation · ${String(approving?.qty ?? 0)} × ${aLine?.name ?? ''}`}
        confirmLabel={
          impact && impact.refundFg > 0
            ? `Valider et rembourser ${fgText(impact.refundFg)}`
            : 'Valider l’annulation'
        }
        busy={busy}
        confirmDisabled={
          !impact ||
          (impact.fromDelivered > 0 && outcome === '') ||
          (impact.refundFg > 0 && (!refundOk || !refundHere))
        }
        onCancel={() => setApproving(null)}
        onConfirm={() => void doApprove()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }} data-cancel-outcome>
          <p>« {approving?.reason} »</p>
          {impact && impact.fromDelivered > 0 ? (
            <>
              <p>
                {String(impact.fromDelivered)} déjà remise(s) au client : que devient le produit ?
              </p>
              <Chips
                label="Devenir du produit"
                value={outcome}
                onChange={setOutcome}
                items={OUTCOMES.map((o) => ({ value: o.value, label: o.label }))}
              />
              {outcome !== '' && (
                <p className="nx-subtle" data-outcome-hint>
                  {OUTCOMES.find((o) => o.value === outcome)?.hint}
                </p>
              )}
            </>
          ) : (
            <p className="nx-subtle">Rien n’a encore été remis : la réservation est libérée.</p>
          )}
          {impact && impact.refundFg > 0 && (
            <>
              <Checkbox
                checked={refundOk}
                onChange={setRefundOk}
                label={`Je rembourse ${fgText(impact.refundFg)} en espèces au client`}
                description="Sortie de votre caisse, tracée sur la ligne. La vente déjà encaissée n’est jamais effacée."
              />
              {!refundHere && (
                <Banner tone="error" icon="alert" title="Caisse requise">
                  Ouvrez votre caisse sur ce comptoir pour rembourser.
                </Banner>
              )}
            </>
          )}
        </div>
      </ConfirmDialog>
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
          <p>L’argent entre dans votre caisse.</p>
        </div>
      </ConfirmDialog>
    </Card>
  );
}

function TransferDetail({ t }: { t: TransferView }) {
  const svc = useService();
  const toast = useToast();
  const [counted, setCounted] = useState(t.amountDeclaredFg);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const variance = counted - t.amountDeclaredFg;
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
        variance === 0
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
    <Card title="Remise d’argent" action={<Badge tone="pending">En transit</Badge>}>
      <div className="nx-stack">
        <dl className="nx-kv">
          <dt>Remise par</dt>
          <dd>{plainName(t.declaredByName)}</dd>
          <dt>Déclarée à</dt>
          <dd>{timeText(t.declaredAt)}</dd>
          <dt>Montant déclaré</dt>
          <dd className="nx-num">{fgText(t.amountDeclaredFg)}</dd>
        </dl>
        <TextField
          label="Montant compté (FG)"
          inputMode="numeric"
          value={amountText(counted)}
          onValue={(v) => setCounted(digits(v))}
        />
        {variance !== 0 && (
          <Banner tone="error" title={`Écart : ${fgText(variance)}`} icon="alert">
            L’écart restera visible au nom de {plainName(t.declaredByName)} et du vôtre, à examiner.
            Aucun montant n’est corrigé.
          </Banner>
        )}
        <TextField
          label="Note (facultatif)"
          value={note}
          onValue={setNote}
          maxLength={200}
          placeholder="Ex. : billet de 10 000 manquant"
        />
        <Button block size="lg" icon="checkCircle" busy={busy} onClick={() => void confirm()}>
          Confirmer la réception · {fgText(counted)}
        </Button>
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

function DirectSale() {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [cart, setCart] = useState<Record<string, number>>({});
  const [given, setGiven] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [catPick, setCategory] = useState<string | null>(null);
  const favs = useFavorites();
  if (!snap.night) return <NoNight />;
  if (!snap.myShift)
    return (
      <EmptyState icon="register" title="Caisse non ouverte">
        La vente directe passe par votre caisse.
      </EmptyState>
    );
  const night = snap.night;
  const shift = snap.myShift;
  const items = snap.catalog;
  // D60 : favoris du comptoir (ordre choisi) et produits fréquents, ruptures visibles.
  const { favIds, freqIds, counterFavs } = favs.lists(shift.counterId);
  const categories = categoriesOf(items, favIds, freqIds);
  const category = catPick && categories.includes(catPick) ? catPick : favIds.length ? FAV : 'Tout';
  const shown = itemsOf(items, category, favIds, freqIds);
  // Le titulaire de la caisse personnalise les favoris de son comptoir (le serveur central revérifie).
  const picked = Object.entries(cart).filter(([, q]) => q > 0);
  const total = picked.reduce((s, [fid, q]) => {
    const it = items.find((i) => i.formatId === fid);
    return s + (it ? (displayPrice(it, null) ?? 0) * q : 0);
  }, 0);
  async function sell() {
    setBusy(true);
    try {
      await svc.capture('sale.direct', {
        orderId: uuidv7(),
        nightId: night.id,
        counterId: shift.counterId,
        paymentId: uuidv7(),
        method: 'cash',
        lines: picked.map(([saleFormatId, qty]) => ({ lineId: uuidv7(), saleFormatId, qty })),
      });
      toast('pending', `Vente directe de ${fgText(total)} envoyée`);
      setCart({});
      setGiven(0);
      setConfirm(false);
      go('/comptoir?f=done', { back: true });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="nx-stack">
      <PageHead
        eyebrow="Client debout · servi et encaissé au comptoir"
        title="Vente directe"
        action={
          <CounterFavoritesEditor
            items={items}
            current={counterFavs}
            onSave={(ids) => favs.saveCounter(shift.counterId, ids)}
          />
        }
      />
      <Chips
        label="Catégories"
        value={category}
        onChange={setCategory}
        items={categories.map((c) => ({ value: c, label: c }))}
      />
      <div className="nx-products">
        {shown.map((it) => {
          const q = cart[it.formatId] ?? 0;
          const out = it.freeUnits !== null && it.freeUnits <= 0;
          return (
            <div
              key={it.formatId}
              className="nx-product"
              data-picked={q > 0 || undefined}
              data-out={out || undefined}
            >
              <span>
                <span className="nx-product__name" style={{ display: 'block' }}>
                  {it.name}
                </span>
                <span className="nx-product__price">
                  {fgText(displayPrice(it, null) ?? 0)}
                  {out
                    ? ' · rupture'
                    : it.freeUnits !== null
                      ? ` · ${String(it.freeUnits)} en stock`
                      : ''}
                </span>
              </span>
              <Stepper
                label={it.name}
                value={q}
                max={out ? q : Math.min(50, it.freeUnits ?? 50)}
                onChange={(v) => setCart((c) => ({ ...c, [it.formatId]: v }))}
              />
            </div>
          );
        })}
      </div>
      <div className="nx-cartbar">
        <div className="nx-cartbar__total">
          <span>Total</span>
          <span className="nx-num" style={{ color: 'var(--nx-mint)' }}>
            {fgText(total)}
          </span>
        </div>
        <Button
          block
          size="lg"
          icon="coins"
          disabled={picked.length === 0}
          onClick={() => setConfirm(true)}
        >
          Encaisser {fgText(total)}
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        icon="coins"
        title={`Encaisser ${fgText(total)} en espèces`}
        confirmLabel="Encaisser et servir"
        busy={busy}
        confirmDisabled={given > 0 && given < total}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void sell()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          <ul className="nx-list">
            {picked.map(([fid, q]) => (
              <li key={fid} className="nx-row nx-row--between">
                <span>
                  {q} × {items.find((i) => i.formatId === fid)?.name}
                </span>
              </li>
            ))}
          </ul>
          <TextField
            label="Billets reçus (FG, facultatif)"
            inputMode="numeric"
            value={amountText(given)}
            onValue={(v) => setGiven(digits(v))}
            hint={
              given >= total && given > 0
                ? `Monnaie à rendre : ${fgText(changeDue(fg(total), fg(given)))}`
                : undefined
            }
          />
          <p>
            Une seule opération : vente, sortie de stock et encaissement dans votre caisse. Aucun
            serveur n’est crédité.
          </p>
        </div>
      </ConfirmDialog>
    </div>
  );
}

/** D58 : devenir du produit déjà remis ; perte par défaut, retour au stock seulement après contrôle. */
const OUTCOMES: readonly { value: CancelOutcome; label: string; hint: string }[] = [
  {
    value: 'returned',
    label: 'Intact, récupéré',
    hint: 'Article fermé et intact contrôlé par vous : il revient au stock du comptoir.',
  },
  { value: 'opened', label: 'Ouvert', hint: 'Article entamé, invendable : enregistré en perte.' },
  { value: 'broken', label: 'Cassé', hint: 'Casse : enregistrée en perte.' },
  {
    value: 'consumed',
    label: 'Consommé',
    hint: 'Consommation à justifier : perte et écart à examiner, imputé à personne.',
  },
  {
    value: 'offered',
    label: 'Offert',
    hint: 'Consommation offerte : soumise à l’autorisation de la direction (S22).',
  },
  {
    value: 'not_recovered',
    label: 'Non récupéré',
    hint: 'Produit non récupéré : écart de stock à examiner, imputé à personne.',
  },
];

/** Part déjà remise de l'annulation et remboursement dû (même règle que le serveur, qui fait foi). */
function cancelImpact(l: ServiceLine, qty: number): { fromDelivered: number; refundFg: number } {
  const fromDelivered = Math.max(0, qty - l.reservedQty);
  const unit = l.unitPriceFg - l.unitDiscountFg;
  const net = (l.qty - l.cancelledQty - (l.refusedQty ?? 0) - qty) * unit;
  const refundFg =
    fromDelivered > 0 ? Math.max(0, Math.min(l.paidFg, l.paidFg + l.creditedFg - net)) : 0;
  return { fromDelivered, refundFg };
}
