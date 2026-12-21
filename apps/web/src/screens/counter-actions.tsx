// Lot 2 · étape 2.0 « Comptoir rapide » (D56, D57) : actions d'une commande au comptoir, partagées par le
// détail (liste + détail) et les cartes du mode Rush. Une action physique = un geste : « Accepter et
// remettre » décide, réserve et remet dans une seule opération (line.serve). Rupture : quantités
// disponibles affichées, le reste est refusé avec un motif (jamais réservé fictivement). Double appui :
// verrou local, et les lignes dont une saisie est en cours d'envoi n'offrent plus d'action.
import type { ServiceLine, ServiceOrder, ServiceSnapshot } from '@noctis/sync/service';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  Icon,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useRef, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, plainName, useService } from '../lib/service.tsx';
import { lineAmount, tableOf, tabPlace } from '../lib/view.ts';

/** Quantité encore ouverte d'une ligne : ni annulée ni refusée. */
export const openQty = (l: ServiceLine) => l.qty - l.cancelledQty - (l.refusedQty ?? 0);

const plural = (n: number, one: string, many: string) => `${String(n)} ${n > 1 ? many : one}`;

// ------------------------------------------------------------------ mode Rush (D57)

const rushKey = (memberId: string) => `noctis.rush.${memberId}`;

/** Préférence par appareil et par utilisateur ; aucune règle métier n'en dépend. */
export function useRush(memberId: string): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(rushKey(memberId)) === '1';
    } catch {
      return false;
    }
  });
  const set = (v: boolean) => {
    setOn(v);
    try {
      if (v) localStorage.setItem(rushKey(memberId), '1');
      else localStorage.removeItem(rushKey(memberId));
    } catch {
      /* stockage indisponible : préférence non retenue */
    }
  };
  return [on, set];
}

/** Horloge pour les délais d'attente affichés (rafraîchie toutes les 30 s). */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Lignes visées par une saisie encore sur ce téléphone ou en cours d'envoi. */
export function useInflightLines(): Set<string> {
  const svc = useService();
  const ids = new Set<string>();
  for (const o of svc.pending) {
    if (o.status !== 'local' && o.status !== 'sent') continue;
    const p = o.env.payload as {
      decisions?: { lineId: string }[];
      items?: { lineId: string }[];
      deliveries?: { lineId: string }[];
    };
    for (const x of [...(p.decisions ?? []), ...(p.items ?? []), ...(p.deliveries ?? [])])
      ids.add(x.lineId);
  }
  return ids;
}

// ------------------------------------------------------------------ actions d'une commande

interface Props {
  order: ServiceOrder;
  lines: ServiceLine[];
  /** Carte du mode Rush : boutons côte à côte, sans texte d'accompagnement. */
  compact?: boolean;
}

export function OrderActions({ order, lines, compact }: Props) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const inflight = useInflightLines();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | 'refuse' | 'serve' | 'partial'>(null);
  const [reason, setReason] = useState('');
  const [qtys, setQtys] = useState<Record<string, number>>({});
  // Remise progressive (choix du serveur qui ne peut pas tout porter) ≠ rupture : seul le manque de stock
  // ou un refus explicite produit une quantité refusée ; le reste non remis demeure réservé.
  const [now, setNow] = useState<Record<string, number>>({});

  const pending = lines.filter((l) => l.status === 'pending' && !inflight.has(l.lineId));
  const toDeliver = lines.filter(
    (l) => l.status === 'accepted' && l.reservedQty > 0 && !inflight.has(l.lineId),
  );
  const sending = lines.some((l) => inflight.has(l.lineId));
  const live = svc.source === 'live';
  const counterName = snap.counters.find((c) => c.id === order.counterId)?.name ?? 'comptoir';
  const freeOf = (formatId: string) =>
    snap.catalog.find((i) => i.formatId === formatId)?.freeByCounter[order.counterId] ?? null;
  // Stock libre réparti dans l'ordre des lignes (deux lignes du même format se partagent le disponible).
  const avail = new Map<string, number | null>();
  {
    const left = new Map<string, number>();
    for (const l of pending) {
      const free = left.get(l.formatId) ?? freeOf(l.formatId);
      if (free === null) {
        avail.set(l.lineId, null);
        continue;
      }
      const take = Math.min(openQty(l), Math.max(0, free));
      avail.set(l.lineId, Math.max(0, free));
      left.set(l.formatId, free - take);
    }
  }
  const short = pending.filter((l) => {
    const a = avail.get(l.lineId);
    return a !== null && a !== undefined && a < openQty(l);
  });
  // Hors ligne, le comptoir ne connaît pas le stock à jour : le service a lieu, l'écart sera examiné.
  const blocked = short.length > 0 && live;
  const shortText = short
    .map(
      (l) =>
        `${l.name} : ${plural(avail.get(l.lineId) ?? 0, 'disponible', 'disponibles')} pour ${plural(openQty(l), 'demandée', 'demandées')}`,
    )
    .join(' · ');

  async function run(label: string, fn: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await fn();
      toast('pending', label);
      setDialog(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const serveAll = () =>
    run('Acceptation et remise envoyées · stock mis à jour à la confirmation', () =>
      svc.capture('line.serve', {
        items: pending.map((l) => ({
          lineId: l.lineId,
          acceptQty: openQty(l),
          deliverQty: openQty(l),
          deliveryId: uuidv7(),
        })),
      }),
    );
  const acceptOnly = () =>
    run('Commande acceptée · stock réservé à la confirmation', () =>
      svc.capture('line.decide', {
        decisions: pending.map((l) => ({ lineId: l.lineId, accept: true })),
      }),
    );
  const doRefuse = () =>
    run('Refus envoyé au serveur avec le motif', () =>
      svc.capture('line.decide', {
        decisions: pending.map((l) => ({ lineId: l.lineId, accept: false, reason: reason.trim() })),
      }),
    );
  const deliverAll = () =>
    run('Remise envoyée · sortie de stock à la confirmation', () =>
      svc.capture('line.deliver', {
        deliveries: toDeliver.map((l) => ({
          deliveryId: uuidv7(),
          lineId: l.lineId,
          qty: l.reservedQty,
        })),
      }),
    );

  function openServe() {
    const init: Record<string, number> = {};
    for (const l of pending) {
      const a = avail.get(l.lineId);
      init[l.lineId] = a === null || a === undefined ? openQty(l) : Math.min(openQty(l), a);
    }
    setQtys(init);
    setNow(init);
    const s = short[0];
    setReason(
      s
        ? `Rupture au ${counterName} : ${plural(avail.get(s.lineId) ?? 0, 'disponible', 'disponibles')}`
        : '',
    );
    setDialog('serve');
  }
  function openPartial() {
    setQtys(Object.fromEntries(toDeliver.map((l) => [l.lineId, l.reservedQty])));
    setDialog('partial');
  }

  const accepted = pending.reduce((a, l) => a + (qtys[l.lineId] ?? 0), 0);
  const deliveredNow = pending.reduce(
    (a, l) => a + Math.min(now[l.lineId] ?? 0, qtys[l.lineId] ?? 0),
    0,
  );
  const keptReserved = accepted - deliveredNow;
  const refused = pending.reduce((a, l) => a + openQty(l) - (qtys[l.lineId] ?? 0), 0);
  const overStock =
    live && pending.some((l) => (qtys[l.lineId] ?? 0) > (avail.get(l.lineId) ?? Infinity));
  const serveChosen = () =>
    run(
      accepted === 0
        ? 'Refus envoyé au serveur avec le motif'
        : deliveredNow > 0
          ? 'Acceptation et remise envoyées · stock mis à jour à la confirmation'
          : 'Acceptation envoyée · stock réservé à la confirmation',
      () =>
        svc.capture('line.serve', {
          items: pending.map((l) => {
            const q = qtys[l.lineId] ?? 0;
            const deliver = Math.min(now[l.lineId] ?? 0, q);
            return {
              lineId: l.lineId,
              acceptQty: q,
              deliverQty: deliver,
              ...(deliver > 0 ? { deliveryId: uuidv7() } : {}),
              ...(q < openQty(l) ? { restReason: reason.trim() } : {}),
            };
          }),
        }),
    );
  const partialTotal = toDeliver.reduce((a, l) => a + (qtys[l.lineId] ?? 0), 0);
  const deliverChosen = () =>
    run('Remise partielle envoyée · sortie de stock à la confirmation', () =>
      svc.capture('line.deliver', {
        deliveries: toDeliver
          .filter((l) => (qtys[l.lineId] ?? 0) > 0)
          .map((l) => ({ deliveryId: uuidv7(), lineId: l.lineId, qty: qtys[l.lineId] ?? 0 })),
      }),
    );

  if (pending.length === 0 && toDeliver.length === 0)
    return sending ? (
      <p className="nx-subtle nx-center" data-sending>
        Saisie en cours d’envoi…
      </p>
    ) : null;

  return (
    <div className={compact ? 'nx-qactions nx-qactions--compact' : 'nx-qactions'}>
      {pending.length > 0 &&
        blocked &&
        (compact ? (
          <p className="nx-qerror" role="status">
            Stock insuffisant : {shortText}
          </p>
        ) : (
          <Banner tone="error" title="Stock insuffisant à ce comptoir" icon="alert">
            {shortText}
          </Banner>
        ))}
      {pending.length > 0 && (
        <div className="nx-qactions__row">
          {blocked ? (
            <Button
              block
              size="lg"
              icon="alert"
              busy={busy}
              onClick={openServe}
              aria-label={`Choisir les quantités de la commande n° ${String(order.number)}`}
            >
              Choisir les quantités
            </Button>
          ) : (
            <Button
              block
              size="lg"
              icon="checkCircle"
              busy={busy}
              onClick={() => void serveAll()}
              aria-label={`Accepter et remettre la commande n° ${String(order.number)}`}
            >
              Accepter et remettre
            </Button>
          )}
        </div>
      )}
      {pending.length > 0 && (
        <div className="nx-qactions__row nx-qactions__row--split">
          {!blocked && (
            <Button
              variant="secondary"
              icon="check"
              disabled={busy}
              onClick={() => void acceptOnly()}
              aria-label={compact ? `Accepter la commande n° ${String(order.number)}` : undefined}
            >
              {compact ? 'Accepter' : 'Accepter la commande'}
            </Button>
          )}
          {!compact && !blocked && (
            <Button variant="ghost" icon="pencil" disabled={busy} onClick={openServe}>
              Remise progressive
            </Button>
          )}
          <Button
            variant="secondary"
            icon="x"
            disabled={busy}
            onClick={() => {
              setReason(short[0] ? `Plus de ${short[0].name} au ${counterName}` : '');
              setDialog('refuse');
            }}
            aria-label={compact ? `Refuser la commande n° ${String(order.number)}` : undefined}
          >
            Refuser
          </Button>
        </div>
      )}
      {toDeliver.length > 0 && (
        <>
          <div className="nx-qactions__row nx-qactions__row--split">
            <Button
              block
              size="lg"
              icon="checkCircle"
              busy={busy}
              onClick={() => void deliverAll()}
              aria-label={compact ? `Remettre la commande n° ${String(order.number)}` : undefined}
            >
              {compact ? 'Remettre' : 'Confirmer la remise'}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={openPartial}>
              Remise partielle
            </Button>
          </div>
          {!compact && <p className="nx-subtle nx-center">Le paiement reste à encaisser.</p>}
        </>
      )}

      <ConfirmDialog
        open={dialog === 'refuse'}
        tone="danger"
        icon="x"
        title="Refuser la commande"
        confirmLabel="Refuser et prévenir le serveur"
        busy={busy}
        confirmDisabled={reason.trim().length < 3}
        onCancel={() => setDialog(null)}
        onConfirm={() => void doRefuse()}
      >
        <TextField
          label="Motif renvoyé au serveur"
          value={reason}
          onValue={setReason}
          placeholder="Ex. : rupture de Guinness"
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'serve'}
        icon={blocked ? 'alert' : 'checkCircle'}
        tone={accepted === 0 ? 'danger' : 'default'}
        title={blocked ? 'Stock insuffisant : que servir ?' : 'Remise progressive ou partielle'}
        confirmLabel={
          accepted === 0
            ? 'Refuser la commande'
            : deliveredNow === accepted
              ? `Accepter et remettre ${String(accepted)}`
              : deliveredNow === 0
                ? `Accepter et réserver ${String(accepted)}`
                : `Remettre ${String(deliveredNow)}, réserver ${String(keptReserved)}`
        }
        busy={busy}
        confirmDisabled={overStock || (refused > 0 && reason.trim().length < 3)}
        onCancel={() => setDialog(null)}
        onConfirm={() => void serveChosen()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          {pending.map((l) => {
            const a = avail.get(l.lineId);
            const q = qtys[l.lineId] ?? 0;
            return (
              <div
                key={l.lineId}
                className="nx-qline"
                data-short={(a ?? Infinity) < openQty(l) || undefined}
              >
                <span className="nx-qline__name">
                  {l.name}
                  <span className="nx-qline__sub">
                    {plural(openQty(l), 'demandée', 'demandées')}
                    {a !== null && a !== undefined
                      ? ` · ${plural(a, 'disponible', 'disponibles')}`
                      : ''}
                  </span>
                </span>
                <span className="nx-qline__steps">
                  <span className="nx-qline__step">
                    <span className="nx-qline__sub">Acceptées</span>
                    <Stepper
                      label={`Quantité acceptée · ${l.name}`}
                      value={q}
                      min={0}
                      max={openQty(l)}
                      onChange={(v) => {
                        setQtys((s) => ({ ...s, [l.lineId]: v }));
                        setNow((s) => ({ ...s, [l.lineId]: Math.min(s[l.lineId] ?? 0, v) }));
                      }}
                    />
                  </span>
                  <span className="nx-qline__step">
                    <span className="nx-qline__sub">Remises maintenant</span>
                    <Stepper
                      label={`Remises maintenant · ${l.name}`}
                      value={Math.min(now[l.lineId] ?? 0, q)}
                      min={0}
                      max={q}
                      onChange={(v) => setNow((s) => ({ ...s, [l.lineId]: v }))}
                    />
                  </span>
                </span>
              </div>
            );
          })}
          {accepted > 0 && (
            <p data-plan>
              {plural(deliveredNow, 'remise maintenant', 'remises maintenant')}
              {keptReserved > 0
                ? ` · ${plural(keptReserved, 'reste réservée', 'restent réservées')} pour un prochain passage`
                : ''}
              {refused > 0 ? ` · ${plural(refused, 'refusée', 'refusées')}` : ''}
            </p>
          )}
          {refused > 0 && (
            <>
              <p>
                {plural(refused, 'unité sera refusée', 'unités seront refusées')} et signalée
                {refused > 1 ? 's' : ''} au serveur : rien n’est réservé pour elle
                {refused > 1 ? 's' : ''}.
              </p>
              <TextField
                label="Motif renvoyé au serveur"
                value={reason}
                onValue={setReason}
                placeholder="Ex. : rupture de Guinness"
              />
            </>
          )}
          {overStock && (
            <p className="nx-qerror" role="alert">
              Au-delà du stock disponible : réduisez la quantité acceptée.
            </p>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'partial'}
        icon="checkCircle"
        title="Remise partielle"
        confirmLabel={`Remettre ${String(partialTotal)}`}
        busy={busy}
        confirmDisabled={partialTotal === 0}
        onCancel={() => setDialog(null)}
        onConfirm={() => void deliverChosen()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          {toDeliver.map((l) => (
            <div key={l.lineId} className="nx-qline">
              <span className="nx-qline__name">
                {l.name}
                <span className="nx-qline__sub">
                  {plural(l.reservedQty, 'réservée', 'réservées')}
                  {l.deliveredQty > 0 ? ` · ${plural(l.deliveredQty, 'remise', 'remises')}` : ''}
                </span>
              </span>
              <Stepper
                label={`Quantité remise · ${l.name}`}
                value={qtys[l.lineId] ?? 0}
                min={0}
                max={l.reservedQty}
                onChange={(v) => setQtys((s) => ({ ...s, [l.lineId]: v }))}
              />
            </div>
          ))}
          <p>Le reste demeure réservé jusqu’à sa remise ou son annulation.</p>
        </div>
      </ConfirmDialog>
    </div>
  );
}

// ------------------------------------------------------------------ tableau du mode Rush (Indigo-01)

const ageMin = (at: string, now: number) =>
  Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));

/** Délai d'attente visible : ambre, corail au-delà de 10 minutes. */
export function AgePill({ at, now }: { at: string; now: number }) {
  const m = ageMin(at, now);
  return (
    <span className="nx-age" data-late={m >= 10 || undefined}>
      <Icon name="clock" size={14} />
      {m < 1 ? 'à l’instant' : `${String(m)} min`}
    </span>
  );
}

export function QueueCard({
  order,
  lines,
  now,
}: {
  order: ServiceOrder;
  lines: ServiceLine[];
  now: number;
}) {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const tab = snap.tabs.find((t) => t.id === order.tabId);
  const table = tableOf(snap, tab?.tableId ?? null);
  const shown = lines.filter((l) => l.status !== 'cancelled' && l.status !== 'refused');
  return (
    <article className="nx-qcard" data-late={ageMin(order.occurredAt, now) >= 10 || undefined}>
      <header className="nx-qcard__head">
        <span className="nx-qcard__num">#{order.number}</span>
        <span className="nx-place" data-vip={table?.vipSectionId ? true : undefined}>
          {table?.vipSectionId && <Icon name="crown" size={14} />}
          {order.kind === 'direct' ? 'Client debout' : tab ? tabPlace(snap, tab) : '—'}
        </span>
        <AgePill at={order.occurredAt} now={now} />
      </header>
      <div className="nx-qcard__who">
        <Avatar name={plainName(order.waiterName)} />
        <span>{plainName(order.waiterName)}</span>
        {order.capturedOffline && (
          <Badge tone="offline" icon="wifiOff">
            Hors ligne
          </Badge>
        )}
      </div>
      <ul className="nx-qcard__lines">
        {shown.map((l) => (
          <li key={l.lineId}>
            <span>
              {String(openQty(l))} × {l.name}
            </span>
            <span className="nx-num">{fgText(lineAmount(l))}</span>
          </li>
        ))}
      </ul>
      <div className="nx-qcard__total">
        <span>Total</span>
        <span className="nx-num">{fgText(lines.reduce((a, l) => a + lineAmount(l), 0))}</span>
      </div>
      <OrderActions order={order} lines={lines} compact />
    </article>
  );
}

export function RushBoard({
  newOrders,
  toDeliver,
  cancels,
  onCancel,
}: {
  newOrders: { o: ServiceOrder; lines: ServiceLine[] }[];
  toDeliver: { o: ServiceOrder; lines: ServiceLine[] }[];
  cancels: { o: ServiceOrder; lines: ServiceLine[] }[];
  onCancel: (orderId: string) => void;
}) {
  const now = useNow();
  const byAge = (a: { o: ServiceOrder }, b: { o: ServiceOrder }) =>
    Date.parse(a.o.occurredAt) - Date.parse(b.o.occurredAt);
  // Alerte visuelle (et vibration si le téléphone le permet) à l'arrivée d'une nouvelle commande.
  const [flash, setFlash] = useState(false);
  const seen = useRef(newOrders.length);
  useEffect(() => {
    if (newOrders.length > seen.current) {
      setFlash(true);
      if ('vibrate' in navigator) navigator.vibrate(180);
      const t = setTimeout(() => setFlash(false), 1600);
      seen.current = newOrders.length;
      return () => clearTimeout(t);
    }
    seen.current = newOrders.length;
    return undefined;
  }, [newOrders.length]);
  const col = (
    key: string,
    title: string,
    items: { o: ServiceOrder; lines: ServiceLine[] }[],
    empty: string,
    extra?: { flash?: boolean },
  ) => (
    <section
      className="nx-qcol"
      data-col={key}
      data-flash={extra?.flash || undefined}
      aria-label={title}
    >
      <h2 className="nx-qcol__title">
        <span className="nx-qcol__dot" aria-hidden />
        {title}
        <span className="nx-qcol__count">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="nx-subtle">{empty}</p>
      ) : (
        [...items].sort(byAge).map(({ o, lines }) =>
          key === 'cancel' ? (
            <article key={o.id} className="nx-qcard">
              <header className="nx-qcard__head">
                <span className="nx-qcard__num">#{o.number}</span>
                <AgePill at={o.occurredAt} now={now} />
              </header>
              <div className="nx-qcard__who">
                <Avatar name={plainName(o.waiterName)} />
                <span>{plainName(o.waiterName)}</span>
              </div>
              <Button variant="secondary" icon="eye" onClick={() => onCancel(o.id)}>
                Voir la demande
              </Button>
            </article>
          ) : (
            <QueueCard key={o.id} order={o} lines={lines} now={now} />
          ),
        )
      )}
    </section>
  );
  return (
    <div className="nx-qboard">
      {col('new', 'Nouvelles', newOrders, 'Aucune commande en attente.', { flash })}
      {col('deliver', 'À remettre', toDeliver, 'Rien à remettre.')}
      {col('cancel', 'Annulations', cancels, 'Aucune demande.')}
    </div>
  );
}
