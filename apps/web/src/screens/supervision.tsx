// Lot 1 — supervision de la soirée (maquette 064 ; gérant principal et patron, téléphone et grand écran, D47)
// et salle : espaces, tables ordinaires et VIP, libres ou occupées (088/089, D46), avec leur configuration.
import type { ServiceSnapshot, ServiceTable } from '@noctis/sync/service';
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
import { useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { go } from '../lib/router.tsx';
import { fgText, nightTitle, plainName, timeText, useService } from '../lib/service.tsx';
import { lineAmount, linesOf, openTabsOn, orderState, shownQty, tabPlace } from '../lib/view.ts';
import { AppShell, useGuard } from './home.tsx';
import { FloorPicker } from './order.tsx';
import { NoNight, PageHead, PendingStrip, ViewBanner, WithSnap } from './service-ui.tsx';
import { count } from '../lib/text.ts';

// ============================================================================ supervision (064)
export function SupervisionScreen() {
  useGuard();
  return (
    <AppShell title="Supervision">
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
  if (!snap.caps.supervise)
    return <EmptyState icon="lock" title="Supervision réservée au gérant principal et au patron" />;
  if (!snap.night) return <NoNight />;
  const sup = snap.supervision;
  const orders = [...snap.orders]
    .filter((o) => counter === 'all' || o.counterId === counter)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  // Activité paginée localement (instantané de la soirée, lisible hors ligne) ; les nouvelles commandes
  // arrivent en tête de la première page.
  const shown = pageOf(orders, page, size);
  const current = orders.find((o) => o.id === sel) ?? shown[0] ?? null;
  const reviews = snap.transfers.filter((t) => t.status === 'to_review');
  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow={`${nightTitle(snap.night.businessDate)} · lu à ${timeText(snap.serverTime)}`}
        title="Suivi de la soirée"
        action={<Badge tone="confirmed">En cours</Badge>}
      />
      <div className="nx-stats">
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
          hint={sup?.inTransitFg ? `${fgText(sup.inTransitFg)} en transit` : undefined}
        />
        <Stat
          label="Écarts de caisse"
          value={fgText(sup?.cashVarianceFg ?? 0)}
          icon="alert"
          tone={sup?.cashVarianceFg ? 'negative' : undefined}
          hint={count(reviews.length, 'remise à examiner', 'remises à examiner', 'Aucun écart')}
        />
      </div>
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
      {tab === 'summary' && sup && <NightSummary snap={snap} />}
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
                      {plainName(t.declaredByName)} · {fgText(t.amountDeclaredFg)} déclarés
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
function NightSummary({ snap }: { snap: ServiceSnapshot }) {
  const sup = snap.supervision;
  if (!sup) return null;
  const refused = snap.lines.filter((l) => l.status === 'refused');
  return (
    <div className="nx-stack">
      <Banner tone="info" title="Synthèse provisoire">
        La soirée n’est pas clôturée : ces chiffres évoluent jusqu’à la clôture (comptage de caisse
        et de stock au Lot 3).
      </Banner>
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
                    c.dueFg > 0 ? `reste dû ${fgText(c.dueFg)}` : 'rien à encaisser',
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
              </li>
            ))}
          </ul>
        )}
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
              title="Détenu par les serveurs"
              end={<span className="nx-orow__amount">{fgText(sup.heldByWaitersFg)}</span>}
            />
          </li>
          <li>
            <ListItem
              icon={<Icon name="clock" />}
              title="En transit"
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
