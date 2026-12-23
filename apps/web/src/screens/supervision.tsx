// Lot 1 — supervision de la soirée (maquette 064 ; gérant principal et patron, téléphone et grand écran, D47)
// et salle : espaces, tables ordinaires et VIP, libres ou occupées (088/089, D46), avec leur configuration.
import type { ServiceSnapshot, ServiceTable, Supervision } from '@noctis/sync/service';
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
  Pagination,
  pageOf,
  Stat,
  StatePill,
  Tabs,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { useSession } from '../lib/session.tsx';
import { uuidv7 } from '../lib/device.ts';
import { go } from '../lib/router.tsx';
import { fgText, nightTitle, plainName, timeText, useService } from '../lib/service.tsx';
import { lineAmount, linesOf, openTabsOn, orderState, shownQty, tabPlace } from '../lib/view.ts';
import { AppShell, useGuard } from './home.tsx';
import { FloorPicker } from './order.tsx';
import { WaiterTakeover } from './tab-move.tsx';
import { NoNight, PageHead, PendingStrip, ViewBanner, WithSnap } from './service-ui.tsx';
import { DeniedRedirect } from './access.tsx';
import { count } from '../lib/text.ts';

// ============================================================================ supervision (064)
export function SupervisionScreen() {
  useGuard();
  return (
    <AppShell title="Supervision" hero>
      <ViewBanner />
      <WithSnap>{() => <Supervision />}</WithSnap>
    </AppShell>
  );
}

type SupTab = 'summary' | 'activity' | 'waiters' | 'money' | 'cancel';

function Supervision() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const [tab, setTab] = useState<SupTab>('summary');
  const [sel, setSel] = useState<string | null>(null);
  const [counter, setCounter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  if (!snap.caps.supervise) return <DeniedRedirect page="Supervision" />;
  if (!snap.night) return <NoNight />;
  const sup = snap.supervision;
  const orders = [...snap.orders]
    .filter((o) => counter === 'all' || o.counterId === counter)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  // Activité paginée localement (instantané de la soirée, lisible hors ligne) ; les nouvelles commandes
  // arrivent en tête de la première page.
  const shown = pageOf(orders, page, size);
  const current = orders.find((o) => o.id === sel) ?? shown[0] ?? null;
  return (
    <div className="nx-stack nx-stack--lg">
      {/* Planche 11 : titre, état provisoire et heure de lecture du serveur sur une ligne. */}
      <div className="nx-synthhead">
        <h1 className="nx-title">
          {snap.me.role === 'owner' || snap.me.role === 'partner'
            ? 'Synthèse de soirée'
            : 'Suivi de la soirée'}
        </h1>
        <Badge tone="pending" icon="hourglass">
          Provisoire
        </Badge>
        <span className="nx-subtle nx-synthhead__when">
          {nightTitle(snap.night.businessDate)} · mis à jour à {timeText(snap.serverTime)}
        </span>
      </div>
      <div className="nx-stats nx-stats--4">
        <Stat label="Ventes" value={fgText(sup?.salesFg ?? 0)} icon="cart" />
        <Stat
          label="Encaissé en caisse"
          value={fgText(sup?.drawersFg ?? 0)}
          icon="wallet"
          tone="positive"
        />
        <Stat
          label="Détenu par les serveurs"
          value={fgText(sup?.heldByWaitersFg ?? 0)}
          icon="coins"
          tone="pending"
          hint={
            sup?.inTransitFg
              ? `Sans le transit : ${fgText(sup.inTransitFg)} remis, pas encore compté`
              : undefined
          }
        />
        <Stat
          label="Reste à encaisser"
          value={fgText(sup?.servedDueFg ?? 0)}
          icon="receipt"
          tone="pending"
          hint="Sur les boissons servies"
        />
      </div>
      {/* Prévisionnel : jamais additionné aux ventes ni au reste à encaisser. */}
      {sup && (sup.reservedFg > 0 || sup.pendingFg > 0 || sup.creditedFg > 0) && (
        <p className="nx-forecast" data-summary="forecast">
          <span>Prévisionnel :</span>
          {sup.reservedFg > 0 && <span>accepté non remis {fgText(sup.reservedFg)}</span>}
          {sup.pendingFg > 0 && <span>en attente du comptoir {fgText(sup.pendingFg)}</span>}
          {sup.creditedFg > 0 && <span>crédits clients {fgText(sup.creditedFg)}</span>}
        </p>
      )}
      {sup && sup.servedFg !== sup.salesFg && (
        <Banner tone="error" title="Contrôle des ventes en écart">
          Registre : {fgText(sup.salesFg)} · boissons remises : {fgText(sup.servedFg)}. Signalez-le
          au support.
        </Banner>
      )}
      <div className="nx-row nx-row--wrap" style={{ gap: 10 }}>
        <Badge tone="pending" icon="clock">
          {count(
            sup?.pendingLines ?? 0,
            'ligne en attente du comptoir',
            'lignes en attente du comptoir',
            'Aucune ligne en attente',
          )}
        </Badge>
        <Badge tone="violet" icon="bottle">
          {count(
            sup?.toDeliverLines ?? 0,
            'ligne à remettre',
            'lignes à remettre',
            'Rien à remettre',
          )}
        </Badge>
        <Badge tone="neutral" icon="table">
          {count(
            sup?.occupiedTables ?? 0,
            'table occupée',
            'tables occupées',
            'Aucune table occupée',
          )}{' '}
          ·{' '}
          {count(
            sup?.openTabs ?? 0,
            'facture ouverte',
            'factures ouvertes',
            'aucune facture ouverte',
          )}
        </Badge>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'summary', label: 'Synthèse' },
          { value: 'activity', label: 'Activité' },
          { value: 'waiters', label: 'Serveurs' },
          { value: 'money', label: 'Remises d’argent' },
          { value: 'cancel', label: 'Annulations' },
        ]}
      />
      {tab === 'summary' && sup && <NightSummary snap={snap} onGo={setTab} />}
      {tab === 'activity' && (sup?.counters.length ?? 0) > 1 && (
        <Chips
          label="Comptoir"
          value={counter}
          onChange={(v) => {
            setCounter(v);
            setSel(null);
            setPage(1);
          }}
          items={[
            { value: 'all', label: 'Tous les comptoirs', count: snap.orders.length },
            ...(sup?.counters ?? []).map((c) => ({
              value: c.counterId,
              label: c.name,
              count: snap.orders.filter((o) => o.counterId === c.counterId).length,
            })),
          ]}
        />
      )}
      {tab === 'activity' && (
        <div className="nx-split">
          <Card title="Activité récente">
            {orders.length === 0 ? (
              <EmptyState icon="receipt" title="Aucune commande pour l’instant" />
            ) : (
              <div className="nx-rows">
                {shown.map((o) => {
                  const lines = linesOf(snap, o);
                  const st = orderState(lines, snap.cancelRequests);
                  const t = snap.tabs.find((x) => x.id === o.tabId);
                  const paid = t ? t.billedFg > 0 && t.dueFg === 0 : o.kind === 'direct';
                  return (
                    <button
                      key={o.id}
                      type="button"
                      className="nx-orow"
                      aria-current={current?.id === o.id || undefined}
                      onClick={() => setSel(o.id)}
                    >
                      <span>
                        <span className="nx-orow__title">
                          {timeText(o.occurredAt)} · #{o.number} ·{' '}
                          {o.kind === 'direct' ? 'Client debout' : t ? tabPlace(snap, t) : '—'}
                        </span>
                        <span className="nx-orow__sub" style={{ display: 'block' }}>
                          {o.kind === 'direct' ? 'Vente directe' : 'Commande'} ·{' '}
                          {plainName(o.waiterName)}
                        </span>
                      </span>
                      <span className="nx-orow__end">
                        {paid && st.tone === 'ready' ? (
                          <StatePill tone="ready">Payée</StatePill>
                        ) : (
                          <StatePill tone={st.tone}>{st.label}</StatePill>
                        )}
                        <span className="nx-orow__amount">
                          {fgText(lines.reduce((a, l) => a + lineAmount(l), 0))}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {orders.length > 10 && (
              <div style={{ marginTop: 16 }}>
                <Pagination
                  page={Math.min(page, Math.max(1, Math.ceil(orders.length / size)))}
                  size={size}
                  total={orders.length}
                  onPage={setPage}
                  onSize={(n) => {
                    setSize(n);
                    setPage(1);
                  }}
                  noun={['commande', 'commandes']}
                />
              </div>
            )}
          </Card>
          <div className="nx-split__detail">
            {current && <OrderSummary snap={snap} orderId={current.id} />}
          </div>
        </div>
      )}
      {tab === 'waiters' && (
        <Card title="Serveurs de la soirée">
          {(sup?.waiters.length ?? 0) === 0 ? (
            <p className="nx-subtle">Aucune activité de serveur.</p>
          ) : (
            <ul className="nx-list">
              {sup?.waiters.map((w) => (
                <li key={w.memberId}>
                  <ListItem
                    icon={<Icon name="user" />}
                    title={plainName(w.name)}
                    subtitle={`Facturé ${fgText(w.billedFg)}${w.inTransitFg ? ` · ${fgText(w.inTransitFg)} en transit` : ''}`}
                    end={
                      w.heldFg > 0 ? (
                        <Badge tone="pending" icon="coins">
                          Détient {fgText(w.heldFg)}
                        </Badge>
                      ) : (
                        <Badge tone="confirmed">Rien à remettre</Badge>
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {tab === 'waiters' && <ContributionsCard />}
      {tab === 'money' && (
        <Card title="Remises d’argent">
          {snap.transfers.length === 0 ? (
            <p className="nx-subtle">Aucune remise d’argent.</p>
          ) : (
            <div className="nx-rows">
              {snap.transfers.map((t) => (
                <div key={t.id} className="nx-orow" style={{ cursor: 'default' }}>
                  <span>
                    <span className="nx-orow__title">
                      {plainName(t.declaredByName)} ·{' '}
                      {t.blind ? 'relève à l’aveugle' : `${fgText(t.amountDeclaredFg)} déclarés`}
                    </span>
                    <span className="nx-orow__sub" style={{ display: 'block' }}>
                      {timeText(t.declaredAt)}
                      {t.receivedByName
                        ? ` · comptés ${fgText(t.amountReceivedFg ?? 0)} par ${plainName(t.receivedByName)}`
                        : ''}
                      {t.note ? ` · « ${t.note} »` : ''}
                    </span>
                  </span>
                  <span className="nx-orow__end">
                    {t.status === 'declared' ? (
                      <StatePill tone="new">En transit</StatePill>
                    ) : t.status === 'received' ? (
                      <StatePill tone="ready">Reçue</StatePill>
                    ) : (
                      <StatePill tone="alert">
                        Écart {fgText(t.varianceFg ?? 0)} · à examiner
                      </StatePill>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
      {tab === 'cancel' && (
        <Card title="Annulations">
          {snap.cancelRequests.length === 0 &&
          !snap.lines.some((l) => l.cancelledQty > 0 || l.status === 'refused') ? (
            <p className="nx-subtle">Aucune annulation ni refus.</p>
          ) : (
            <div className="nx-rows">
              {snap.cancelRequests.map((r) => {
                const l = snap.lines.find((x) => x.lineId === r.lineId);
                return (
                  <div key={r.id} className="nx-orow" style={{ cursor: 'default' }}>
                    <span>
                      <span className="nx-orow__title">
                        {r.qty} × {l?.name ?? ''} · « {r.reason} »
                      </span>
                      <span className="nx-orow__sub" style={{ display: 'block' }}>
                        Demandée par {plainName(r.requestedByName)} à {timeText(r.requestedAt)}
                        {r.decidedByName
                          ? ` · ${r.status === 'approved' ? 'validée' : 'refusée'} par ${plainName(r.decidedByName)}`
                          : ''}
                      </span>
                    </span>
                    <span className="nx-orow__end">
                      {r.status === 'pending' ? (
                        <StatePill tone="alert">En attente du gérant</StatePill>
                      ) : r.status === 'approved' ? (
                        <StatePill tone="muted">Annulée</StatePill>
                      ) : (
                        <StatePill tone="done">Refusée</StatePill>
                      )}
                    </span>
                  </div>
                );
              })}
              {snap.lines
                .filter((l) => l.status === 'refused')
                .map((l) => (
                  <div key={l.lineId} className="nx-orow" style={{ cursor: 'default' }}>
                    <span>
                      <span className="nx-orow__title">
                        {shownQty(l)} × {l.name}
                      </span>
                      <span className="nx-orow__sub" style={{ display: 'block' }}>
                        Refusée par {plainName(l.decidedByName ?? '')} · {l.refuseReason ?? ''}
                      </span>
                    </span>
                    <span className="nx-orow__end">
                      <StatePill tone="alert">Refusée</StatePill>
                    </span>
                  </div>
                ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function OrderSummary({ snap, orderId }: { snap: ServiceSnapshot; orderId: string }) {
  const o = snap.orders.find((x) => x.id === orderId);
  if (!o) return null;
  const lines = linesOf(snap, o);
  const t = snap.tabs.find((x) => x.id === o.tabId);
  const counter = snap.counters.find((c) => c.id === o.counterId);
  const decider = lines.find((l) => l.decidedByName)?.decidedByName;
  const sameTable = t?.tableId
    ? snap.orders.filter((x) => snap.tabs.find((y) => y.id === x.tabId)?.tableId === t.tableId)
        .length
    : 0;
  return (
    <Card
      title={`Commande #${String(o.number)}`}
      action={
        t && t.billedFg > 0 ? (
          t.dueFg > 0 ? (
            <Badge tone="pending">À régler</Badge>
          ) : (
            <Badge tone="confirmed">Payée</Badge>
          )
        ) : undefined
      }
    >
      <div className="nx-stack">
        <dl className="nx-kv">
          <dt>Lieu</dt>
          <dd>{o.kind === 'direct' ? 'Client debout' : t ? tabPlace(snap, t) : '—'}</dd>
          <dt>Serveur</dt>
          <dd>{plainName(o.waiterName)}</dd>
          <dt>Gérant</dt>
          <dd>{decider ? plainName(decider) : '—'}</dd>
          <dt>Comptoir</dt>
          <dd>{counter?.name ?? '—'}</dd>
          {t && (
            <>
              <dt>Facture</dt>
              <dd>
                n° {t.number}
                {t.customerLabel ? ` · ${t.customerLabel}` : ''}
              </dd>
            </>
          )}
        </dl>
        <hr className="nx-divider" />
        {lines.map((l) => (
          <div key={l.lineId} className="nx-row nx-row--between">
            <span
              style={
                l.status === 'cancelled' || l.status === 'refused'
                  ? { textDecoration: 'line-through' }
                  : undefined
              }
            >
              {shownQty(l)} × {l.name}
            </span>
            <span className="nx-num">{fgText(lineAmount(l))}</span>
          </div>
        ))}
        <div className="nx-total">
          <span>Total</span>
          <span className="nx-num">{fgText(lines.reduce((a, l) => a + lineAmount(l), 0))}</span>
        </div>
        {sameTable > 1 && t?.tableId && (
          <Button
            variant="secondary"
            block
            icon="clipboard"
            onClick={() => go(`/salle?table=${t.tableId}`)}
          >
            Voir les {sameTable} commandes de {tabPlace(snap, t)}
          </Button>
        )}
      </div>
    </Card>
  );
}

// ============================================================================ synthèse (étape 1.8)
// Lecture seule. Provisoire : la clôture de caisse et de stock (comptage, écarts définitifs) vient au Lot 3.
function NightSummary({ snap, onGo }: { snap: ServiceSnapshot; onGo: (t: SupTab) => void }) {
  const [takeover, setTakeover] = useState<{ id: string; name: string } | null>(null);
  const sup = snap.supervision;
  if (!sup) return null;
  const refused = snap.lines.filter((l) => l.status === 'refused');
  const top = Math.max(1, ...sup.counters.map((c) => c.salesFg));
  const asked = snap.cancelRequests.filter((c) => c.status === 'pending');
  // Derniers événements : commandes et remises d'argent, les plus récentes d'abord (instantané local).
  const events = [
    ...snap.orders.map((o) => ({
      at: o.occurredAt,
      key: `o${o.id}`,
      title: `Commande #${String(o.number)}`,
      sub: `${plainName(o.waiterName)} · ${snap.counters.find((c) => c.id === o.counterId)?.name ?? ''}`,
    })),
    ...snap.transfers.map((t) => ({
      at: t.declaredAt,
      key: `t${t.id}`,
      title:
        t.status === 'to_review'
          ? `Écart de remise · ${fgText(t.varianceFg ?? 0)}`
          : t.status === 'declared'
            ? `Remise en transit · ${t.blind ? 'relève à l’aveugle' : fgText(t.amountDeclaredFg)}`
            : `Remise reçue · ${fgText(t.amountReceivedFg ?? 0)}`,
      sub: plainName(t.declaredByName),
    })),
    ...asked.map((c) => ({
      at: c.requestedAt,
      key: `c${c.id}`,
      title: 'Annulation demandée',
      sub: `${plainName(c.requestedByName)} · ${c.reason}`,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 5);
  return (
    <div className="nx-stack">
      <div className="nx-synthgrid">
        <Card
          title={
            <span className="nx-row" style={{ gap: 10 }}>
              <Icon name="register" />
              Ventes par comptoir
            </span>
          }
        >
          <ul className="nx-bars" data-summary="bars">
            {sup.counters.map((c) => (
              <li key={c.counterId}>
                <span className="nx-bars__name">{c.name}</span>
                <span className="nx-bars__track" aria-hidden="true">
                  <span style={{ width: `${String(Math.round((c.salesFg / top) * 100))}%` }} />
                </span>
                <span className="nx-num nx-bars__value">{fgText(c.salesFg)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <CategorySales sup={sup} />
        <Card
          title={
            <span className="nx-row" style={{ gap: 10 }}>
              <Icon name="alert" />À examiner
            </span>
          }
        >
          <ul className="nx-watch" data-summary="review">
            {sup.transfersToReview > 0 && (
              <li>
                <button type="button" className="nx-watch__item" onClick={() => onGo('money')}>
                  <Icon name="alert" />
                  <span>
                    <strong>Écart de remise</strong>
                    <span className="nx-subtle">
                      {count(sup.transfersToReview, 'remise avec écart', 'remises avec écart')}
                    </span>
                  </span>
                  <strong className="nx-amber nx-num">{fgText(sup.cashVarianceFg)}</strong>
                  <Icon name="chevronRight" />
                </button>
              </li>
            )}
            {sup.inTransitFg > 0 && (
              <li>
                <button type="button" className="nx-watch__item" onClick={() => onGo('money')}>
                  <Icon name="coins" />
                  <span>
                    <strong>En transit</strong>
                    <span className="nx-subtle">Remis par les serveurs, pas encore compté</span>
                  </span>
                  <strong className="nx-num">{fgText(sup.inTransitFg)}</strong>
                  <Icon name="chevronRight" />
                </button>
              </li>
            )}
            {asked.length > 0 && (
              <li>
                <button type="button" className="nx-watch__item" onClick={() => onGo('cancel')}>
                  <Icon name="x" />
                  <span>
                    <strong>
                      {count(asked.length, 'annulation demandée', 'annulations demandées')}
                    </strong>
                  </span>
                  <Icon name="chevronRight" />
                </button>
              </li>
            )}
            {sup.transfersToReview === 0 && sup.inTransitFg === 0 && asked.length === 0 && (
              <li className="nx-subtle">Rien à examiner.</li>
            )}
          </ul>
        </Card>
      </div>
      <Card
        title={
          <span className="nx-row" style={{ gap: 10 }}>
            <Icon name="clock" />
            Derniers événements
          </span>
        }
      >
        {events.length === 0 ? (
          <p className="nx-subtle">Aucun événement.</p>
        ) : (
          <ol className="nx-timeline" data-summary="events">
            {events.map((e) => (
              <li key={e.key}>
                <span className="nx-num nx-timeline__at">{timeText(e.at)}</span>
                <span>
                  <strong>{e.title}</strong> <span className="nx-subtle">· {e.sub}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <p className="nx-subtle">
        Synthèse provisoire : la soirée n’est pas clôturée, ces chiffres évoluent jusqu’à la clôture
        (comptage de caisse et de stock au Lot 3).
      </p>
      <Card title="Par comptoir">
        {sup.counters.length === 0 ? (
          <p className="nx-subtle">Aucun comptoir.</p>
        ) : (
          <ul className="nx-list" data-summary="counters">
            {sup.counters.map((c) => (
              <li key={c.counterId}>
                <ListItem
                  icon={<Icon name="bottle" />}
                  title={`${c.name} · ${c.holderName ? plainName(c.holderName) : 'aucun titulaire'}`}
                  subtitle={[
                    `Ventes ${fgText(c.salesFg)}`,
                    `en caisse ${fgText(c.drawerFg)}`,
                    c.servedDueFg > 0
                      ? `à encaisser ${fgText(c.servedDueFg)}`
                      : 'rien à encaisser sur le servi',
                    c.reservedFg > 0 ? `réservé ${fgText(c.reservedFg)} (non remis)` : '',
                    c.pendingFg > 0 ? `en attente ${fgText(c.pendingFg)}` : '',
                    c.pendingLines
                      ? count(c.pendingLines, 'ligne en attente', 'lignes en attente')
                      : '',
                    c.refusedLines ? count(c.refusedLines, 'refus', 'refus') : '',
                    c.cancelledUnits
                      ? count(c.cancelledUnits, 'unité annulée', 'unités annulées')
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  end={
                    c.open ? (
                      <Badge tone="confirmed">Caisse ouverte</Badge>
                    ) : (
                      <Badge tone="neutral">Fermé</Badge>
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Par serveur">
        {sup.waiters.length === 0 ? (
          <p className="nx-subtle">Aucune activité de serveur.</p>
        ) : (
          <ul className="nx-list" data-summary="waiters">
            {sup.waiters.map((w) => (
              <li key={w.memberId}>
                <ListItem
                  icon={<Icon name="user" />}
                  title={plainName(w.name)}
                  subtitle={`${count(w.orders, 'commande', 'commandes', 'Aucune commande')} · facturé ${fgText(w.billedFg)}`}
                  end={
                    w.heldFg > 0 || w.inTransitFg > 0 ? (
                      <Badge tone="pending" icon="coins">
                        {w.heldFg > 0 ? `Détient ${fgText(w.heldFg)}` : ''}
                        {w.heldFg > 0 && w.inTransitFg > 0 ? ' · ' : ''}
                        {w.inTransitFg > 0 ? `${fgText(w.inTransitFg)} en transit` : ''}
                      </Badge>
                    ) : (
                      <Badge tone="confirmed">Rien à remettre</Badge>
                    )
                  }
                />
                {snap.tabs.some((t) => t.status === 'open' && t.holderId === w.memberId) && (
                  <Button
                    variant="ghost"
                    icon="userSwap"
                    onClick={() => setTakeover({ id: w.memberId, name: w.name })}
                  >
                    Relève : confier ses factures
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <WaiterTakeover
          waiterId={takeover?.id ?? null}
          name={takeover?.name ?? ''}
          onClose={() => setTakeover(null)}
        />
      </Card>
      <Card title="Argent">
        <ul className="nx-list" data-summary="money">
          <li>
            <ListItem
              icon={<Icon name="wallet" />}
              title="Dans les caisses"
              end={<span className="nx-orow__amount">{fgText(sup.drawersFg)}</span>}
            />
          </li>
          <li>
            <ListItem
              icon={<Icon name="coins" />}
              title="Chez les serveurs, pas encore remis"
              end={<span className="nx-orow__amount">{fgText(sup.heldByWaitersFg)}</span>}
            />
          </li>
          <li>
            <ListItem
              icon={<Icon name="clock" />}
              title="En transit (remis, pas encore compté)"
              subtitle={count(
                sup.transfersPending,
                'remise déclarée, pas encore comptée',
                'remises déclarées, pas encore comptées',
                'Aucune remise en cours',
              )}
              end={<span className="nx-orow__amount">{fgText(sup.inTransitFg)}</span>}
            />
          </li>
          <li>
            <ListItem
              icon={<Icon name="alert" />}
              title="Écarts à examiner"
              subtitle={count(
                sup.transfersToReview,
                'remise avec écart',
                'remises avec écart',
                'Aucun écart',
              )}
              end={
                sup.transfersToReview > 0 ? (
                  <StatePill tone="alert">{fgText(sup.cashVarianceFg)}</StatePill>
                ) : (
                  <Badge tone="confirmed">Aucun</Badge>
                )
              }
            />
          </li>
        </ul>
      </Card>
      <Card title="Refus et annulations">
        {refused.length === 0 && sup.cancelledUnits === 0 ? (
          <p className="nx-subtle">Aucun refus ni annulation.</p>
        ) : (
          <div className="nx-rows" data-summary="refused">
            {refused.map((l) => (
              <div key={l.lineId} className="nx-orow" style={{ cursor: 'default' }}>
                <span>
                  <span className="nx-orow__title">
                    {shownQty(l)} × {l.name}
                  </span>
                  <span className="nx-orow__sub" style={{ display: 'block' }}>
                    Refusée par {plainName(l.decidedByName ?? '')}
                    {l.refuseReason ? ` · « ${l.refuseReason} »` : ''}
                  </span>
                </span>
                <span className="nx-orow__end">
                  <StatePill tone="alert">Refusée</StatePill>
                </span>
              </div>
            ))}
            {sup.cancelledUnits > 0 && (
              <p className="nx-subtle">
                {count(sup.cancelledUnits, 'unité annulée', 'unités annulées')} (détail dans
                l’onglet Annulations).
              </p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

// ============================================================================ salle (088/089, D46)
export function FloorScreen() {
  useGuard();
  return (
    <AppShell title="Salle">
      <ViewBanner />
      <WithSnap>{() => <Floor />}</WithSnap>
    </AppShell>
  );
}

function Floor() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const [sel, setSel] = useState<string | null>(
    new URLSearchParams(location.hash.split('?')[1] ?? '').get('table'),
  );
  const [config, setConfig] = useState(false);
  const table = snap.tables.find((t) => t.id === sel) ?? null;
  const occupied = snap.tables.filter((t) => openTabsOn(snap, t.id).length > 0).length;
  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow={`${count(snap.tables.filter((t) => t.active).length, 'table', 'tables')} · ${count(occupied, 'occupée', 'occupées', 'toutes libres')}`}
        title="Espaces et tables"
        action={
          snap.caps.configure ? (
            <Button
              variant={config ? 'primary' : 'secondary'}
              icon="pencil"
              onClick={() => setConfig((c) => !c)}
            >
              {config ? 'Terminer' : 'Configurer'}
            </Button>
          ) : undefined
        }
      />
      <PendingStrip types={['area.save', 'table.save']} />
      {config ? (
        <FloorConfig />
      ) : (
        <div className="nx-split">
          <Card>
            <FloorPicker snap={snap} selected={sel} onPick={setSel} />
          </Card>
          <div className="nx-split__detail">
            {table ? (
              <TableDetail table={table} />
            ) : (
              <EmptyState icon="table" title="Choisissez une table">
                Une table occupée reste disponible pour de nouvelles commandes.
              </EmptyState>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TableDetail({ table }: { table: ServiceTable }) {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const tabs = openTabsOn(snap, table.id);
  const area = snap.areas.find((a) => a.id === table.areaId);
  return (
    <Card
      title={
        <span className="nx-row" style={{ gap: 10 }}>
          {table.vipSectionId && <Icon name="crown" />}
          Table {table.label}
        </span>
      }
      action={
        tabs.length ? (
          <Badge tone="violet" icon="users">
            Occupée
          </Badge>
        ) : (
          <Badge tone="confirmed">Libre</Badge>
        )
      }
    >
      <div className="nx-stack">
        <p className="nx-muted">
          {area?.name ?? ''} · {table.vipSectionId ? 'Table VIP' : 'Table ordinaire'}
          {table.capacity ? ` · ${String(table.capacity)} places` : ''}
        </p>
        {tabs.length === 0 ? (
          <p className="nx-subtle">Aucune facture ouverte.</p>
        ) : (
          <ul className="nx-list">
            {tabs.map((t) => (
              <li key={t.id}>
                <ListItem
                  icon={<Icon name="receipt" />}
                  title={`Facture n° ${String(t.number)} · ${plainName(t.holderName)}`}
                  subtitle={t.customerLabel ?? `Ouverte à ${timeText(t.openedAt)}`}
                  end={
                    t.detail ? (
                      t.dueFg > 0 ? (
                        <Badge tone="pending">Reste {fgText(t.dueFg)}</Badge>
                      ) : t.pendingFg > 0 ? (
                        <Badge tone="pending">En attente</Badge>
                      ) : (
                        <Badge tone="confirmed">Réglée · {fgText(t.billedFg)}</Badge>
                      )
                    ) : undefined
                  }
                  {...(t.holderId === snap.me.memberId
                    ? { onClick: () => go(`/facture?id=${t.id}`) }
                    : {})}
                />
              </li>
            ))}
          </ul>
        )}
        {snap.caps.takeOrders && snap.me.role === 'waiter' && (
          <Button block size="lg" icon="cart" onClick={() => go(`/commande?table=${table.id}`)}>
            Commander sur cette table
          </Button>
        )}
      </div>
    </Card>
  );
}

/** D46 : configuration des espaces et des tables (gérant principal, patron). Rien n'est supprimé. */
function FloorConfig() {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [area, setArea] = useState<{
    id: string;
    name: string;
    sort: number;
    active: boolean;
    defaultCounterId: string | null;
    isNew: boolean;
  } | null>(null);
  const [table, setTable] = useState<{
    id: string;
    areaId: string;
    label: string;
    capacity: string;
    vip: boolean;
    active: boolean;
    isNew: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveArea() {
    if (!area || !area.name.trim()) return;
    setBusy(true);
    try {
      await svc.capture('area.save', {
        areaId: area.id,
        name: area.name.trim(),
        sort: area.sort,
        active: area.active,
        defaultCounterId: area.defaultCounterId,
      });
      toast('pending', `Espace « ${area.name.trim()} » envoyé`);
      setArea(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  async function saveTable() {
    if (!table || !table.label.trim()) return;
    setBusy(true);
    try {
      const cap = Number(table.capacity.replace(/\D/g, ''));
      await svc.capture('table.save', {
        tableId: table.id,
        areaId: table.areaId,
        label: table.label.trim(),
        ...(cap > 0 ? { capacity: Math.min(cap, 100) } : {}),
        vip: table.vip,
        active: table.active,
      });
      toast('pending', `Table ${table.label.trim()} envoyée`);
      setTable(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="nx-stack nx-stack--lg">
      <Banner tone="info" title="Rien n’est supprimé">
        Un espace ou une table se désactive. Une table qui porte une facture ouverte reste active.
      </Banner>
      <div className="nx-grid">
        {snap.areas.map((a) => {
          const tables = snap.tables.filter((t) => t.areaId === a.id);
          return (
            <Card
              key={a.id}
              title={a.name}
              action={
                <Button
                  variant="ghost"
                  icon="pencil"
                  onClick={() => setArea({ ...a, isNew: false })}
                >
                  Modifier
                </Button>
              }
            >
              <div className="nx-stack">
                {!a.active && <Badge tone="neutral">Désactivé</Badge>}
                {a.defaultCounterId && (
                  <p className="nx-subtle">
                    Comptoir par défaut :{' '}
                    {snap.counters.find((c) => c.id === a.defaultCounterId)?.name ?? '—'}
                  </p>
                )}
                <div className="nx-tables">
                  {tables.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="nx-tile"
                      data-vip={t.vipSectionId ? true : undefined}
                      data-off={t.active ? undefined : true}
                      onClick={() =>
                        setTable({
                          id: t.id,
                          areaId: t.areaId,
                          label: t.label,
                          capacity: t.capacity ? String(t.capacity) : '',
                          vip: t.vipSectionId !== null,
                          active: t.active,
                          isNew: false,
                        })
                      }
                    >
                      {t.vipSectionId && (
                        <span className="nx-tile__crown">
                          <Icon name="crown" size={18} />
                        </span>
                      )}
                      <span className="nx-tile__label">{t.label}</span>
                      <span className="nx-tile__sub">
                        {t.active
                          ? t.capacity
                            ? `${String(t.capacity)} places`
                            : 'Active'
                          : 'Désactivée'}
                      </span>
                    </button>
                  ))}
                </div>
                <Button
                  variant="secondary"
                  icon="plus"
                  disabled={!a.active}
                  onClick={() =>
                    setTable({
                      id: uuidv7(),
                      areaId: a.id,
                      label: '',
                      capacity: '',
                      vip: false,
                      active: true,
                      isNew: true,
                    })
                  }
                >
                  Ajouter une table
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
      <Button
        block
        size="lg"
        icon="plus"
        onClick={() =>
          setArea({
            id: uuidv7(),
            name: '',
            sort: snap.areas.length,
            active: true,
            defaultCounterId: null,
            isNew: true,
          })
        }
      >
        Ajouter un espace
      </Button>
      <ConfirmDialog
        open={area !== null}
        icon="building"
        title={area?.isNew ? 'Nouvel espace' : 'Modifier l’espace'}
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={!area?.name.trim()}
        onCancel={() => setArea(null)}
        onConfirm={() => void saveArea()}
      >
        {area && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Nom de l’espace"
              value={area.name}
              onValue={(v) => setArea({ ...area, name: v })}
              maxLength={60}
            />
            <Checkbox
              checked={area.active}
              onChange={(v) => setArea({ ...area, active: v })}
              label="Espace actif"
              description="Désactivé, il n’apparaît plus à la prise de commande."
            />
            <Chips
              label="Comptoir proposé par défaut"
              value={area.defaultCounterId ?? 'none'}
              onChange={(v) => setArea({ ...area, defaultCounterId: v === 'none' ? null : v })}
              items={[
                { value: 'none', label: 'Aucun' },
                ...snap.counters.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <p className="nx-subtle">
              Le serveur peut toujours choisir un autre comptoir ouvert ; celui qui sert reste
              responsable de ses mouvements.
            </p>
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={table !== null}
        icon="table"
        title={table?.isNew ? 'Nouvelle table' : `Modifier la table ${table?.label ?? ''}`}
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={!table?.label.trim()}
        onCancel={() => setTable(null)}
        onConfirm={() => void saveTable()}
      >
        {table && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <TextField
              label="Repère"
              value={table.label}
              onValue={(v) => setTable({ ...table, label: v })}
              maxLength={20}
              placeholder="Ex. : VIP 05"
            />
            <TextField
              label="Places (facultatif)"
              inputMode="numeric"
              value={table.capacity}
              onValue={(v) => setTable({ ...table, capacity: v })}
            />
            <Checkbox
              checked={table.vip}
              onChange={(v) => setTable({ ...table, vip: v })}
              label="Table VIP"
              description="Rattachée au carré VIP de l’espace (tarif VIP)."
            />
            <Checkbox
              checked={table.active}
              onChange={(v) => setTable({ ...table, active: v })}
              label="Table active"
            />
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

/**
 * D73 : boissons servies par catégorie, puis par sous-catégorie quand il y en a (facultatives). Montants
 * du serveur (servi seulement), jamais recalculés ici.
 */
function CategorySales({ sup }: { sup: Supervision }) {
  const cats = new Map<
    string,
    { servedFg: number; units: number; subs: Supervision['byCategory'] }
  >();
  for (const g of sup.byCategory) {
    const c = cats.get(g.category) ?? { servedFg: 0, units: 0, subs: [] };
    c.servedFg += g.servedFg;
    c.units += g.units;
    if (g.subcategory) c.subs.push(g);
    cats.set(g.category, c);
  }
  const rows = [...cats.entries()].sort((a, b) => b[1].servedFg - a[1].servedFg);
  const top = Math.max(1, ...rows.map(([, c]) => c.servedFg));
  return (
    <Card
      title={
        <span className="nx-row" style={{ gap: 10 }}>
          <Icon name="bottle" />
          Ventes par catégorie
        </span>
      }
    >
      {rows.length === 0 ? (
        <p className="nx-subtle">Aucune boisson servie pour l’instant.</p>
      ) : (
        <ul className="nx-bars" data-summary="categories">
          {rows.flatMap(([name, c]) => [
            <li key={name}>
              <span className="nx-bars__name">{name}</span>
              <span className="nx-bars__track" aria-hidden="true">
                <span style={{ width: `${String(Math.round((c.servedFg / top) * 100))}%` }} />
              </span>
              <span className="nx-num nx-bars__value">{fgText(c.servedFg)}</span>
            </li>,
            ...c.subs.map((x) => (
              <li key={`${name}/${x.subcategory ?? ''}`} data-sub>
                <span className="nx-bars__name">› {x.subcategory}</span>
                <span className="nx-subtle">{count(x.units, 'unité', 'unités')}</span>
                <span className="nx-num nx-bars__value">{fgText(x.servedFg)}</span>
              </li>
            )),
          ])}
        </ul>
      )}
    </Card>
  );
}

interface ContributionsView {
  scope: 'all' | 'counters' | 'own';
  totalSalesFg: number;
  members: {
    memberId: string;
    name: string;
    salesFg: number;
    directSalesFg: number;
    pendingFg: number;
    deliveredQty: number;
    collectedFg: number;
  }[];
}

/**
 * S67 (Lot 2) : contributions individuelles, lues sur le serveur (chiffres confirmés). Chaque vente est créditée une
 * fois à qui a pris la commande, même après reprise de facture, ajout chez un collègue ou relève du comptoir.
 */
function ContributionsCard() {
  const s = useSession();
  const svc = useService();
  const [view, setView] = useState<ContributionsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    s.call<ContributionsView>('/club/contributions')
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  }, [svc.snap]);
  return (
    <Card title="Contributions de la soirée">
      {error && !view ? (
        <p className="nx-subtle">Lecture impossible hors connexion : {error}</p>
      ) : !view ? (
        <p className="nx-subtle">Lecture…</p>
      ) : (
        <div className="nx-stack" data-contributions>
          <p className="nx-subtle">
            Ventes remises : {fgText(view.totalSalesFg)}
            {view.scope === 'counters' ? ' · comptoirs que vous tenez' : ''} · chaque vente comptée
            une fois, au nom de qui a pris la commande.
          </p>
          <ul className="nx-list">
            {view.members.map((m) => (
              <li key={m.memberId}>
                <ListItem
                  icon={<Icon name="user" />}
                  title={plainName(m.name)}
                  subtitle={[
                    `Ventes ${fgText(m.salesFg)}`,
                    m.directSalesFg
                      ? `ventes directes ${fgText(m.directSalesFg)} (hors classement)`
                      : '',
                    m.pendingFg ? `${fgText(m.pendingFg)} à remettre` : '',
                    m.deliveredQty ? count(m.deliveredQty, 'unité remise', 'unités remises') : '',
                    m.collectedFg ? `encaissé ${fgText(m.collectedFg)}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
