// Lot 1 — téléphone du serveur (maquettes 098 et 099 ; tables : 088/089 ; D46).
// Prise de commande : table (libre ou occupée ; une table occupée reçoit toujours de nouvelles commandes),
// facture (la sienne sur la table, ou une nouvelle par client), catalogue lu en base, panier, envoi.
// Tout passe par la boîte d'envoi : la commande est « Sur ce téléphone » puis « Envoyée » tant que le
// serveur ne l'a pas reçue ; les prix affichés sont indicatifs, le prix est figé par le serveur (D17).
import { ProductThumb } from './product-thumb.tsx';
import { TabMoveCard } from './tab-move.tsx';
import { allocatePayment, changeDue, fg, moneyPosition } from '@noctis/domain';
import { displayPrice, type ServiceSnapshot, type ServiceTab } from '@noctis/sync/service';
import {
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  ConfirmDialog,
  EmptyState,
  Icon,
  ListItem,
  Stat,
  StatePill,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { go, useRoute } from '../lib/router.tsx';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import {
  lineAmount,
  lineState,
  localAmount,
  localOrders,
  openTabsOn,
  productName,
  SEND_STATE,
  shownQty,
  tableOf,
  tabLines,
  tabPlace,
  type LocalOrder,
} from '../lib/view.ts';
import { categoriesOf, FAV, FavStar, itemsOf, useFavorites } from './favorites.tsx';
import { AppShell, useGuard } from './home.tsx';
import { NoNight, PageHead, PendingStrip, ViewBanner, WithSnap } from './service-ui.tsx';
import { count } from '../lib/text.ts';
import { canOrderOn, ColleagueTab, ShareLog, ShareRequests } from './share.tsx';

const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');
const amountText = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');
// Dernier comptoir choisi : par utilisateur (un membre n'appartient qu'à un établissement) et par appareil,
// pour qu'un téléphone emprunté ne reprenne pas le choix d'un collègue.
const counterKey = (memberId: string) => `nx.order.counter.${memberId}`;

// ============================================================================ prise de commande
export function NewOrderScreen() {
  useGuard();
  return (
    <AppShell title="Nouvelle commande">
      <ViewBanner />
      <WithSnap>{() => <OrderFlow />}</WithSnap>
    </AppShell>
  );
}

type Place =
  { kind: 'tab'; tabId: string } | { kind: 'new'; tableId: string | null; customerLabel: string };

function OrderFlow() {
  const svc = useService();
  const toast = useToast();
  const { params } = useRoute();
  const snap = svc.snap as ServiceSnapshot;
  const presetTab = params.get('tab');
  const [tableId, setTableId] = useState<string | null>(params.get('table'));
  const [place, setPlace] = useState<Place | null>(
    presetTab ? { kind: 'tab', tabId: presetTab } : null,
  );
  const [label, setLabel] = useState('');
  const [noTable, setNoTable] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [catPick, setCategory] = useState<string | null>(null);
  const favs = useFavorites();
  const [busy, setBusy] = useState(false);
  const [twin, setTwin] = useState(false);
  // D59 : choix explicite de cet écran > comptoir par défaut de l'espace > dernier choix du téléphone.
  const [counterPick, setCounterPick] = useState<string | null>(null);
  const locals = localOrders(snap, svc.pending);
  // Changement de destination (autre table, autre facture) alors que l'écran est ouvert : rien n'est
  // reporté en silence. Sans panier, on repart de zéro ; avec un panier, le serveur choisit explicitement.
  const routeKey = `table=${params.get('table') ?? ''}&tab=${params.get('tab') ?? ''}`;
  const origin = useRef(routeKey);
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const reset = (key: string) => {
    const p = new URLSearchParams(key);
    const tab = p.get('tab') ?? '';
    origin.current = key;
    setTableId(p.get('table') || null);
    setPlace(tab ? { kind: 'tab', tabId: tab } : null);
    setLabel('');
    setNoTable(false);
    setCart({});
    setCategory(null);
    setCounterPick(null);
    setSwitchTo(null);
  };
  useEffect(() => {
    if (routeKey === origin.current) return;
    if (Object.values(cart).some((q) => q > 0)) setSwitchTo(routeKey);
    else reset(routeKey);
  }, [routeKey]);

  if (!snap.night || !snap.caps.takeOrders) return <NoNight />;
  const night = snap.night;
  const me = snap.me.memberId;
  // Plusieurs caisses ouvertes : le serveur choisit le comptoir (dernier choix retenu sur ce téléphone).
  const openCounters = snap.counters.filter((c) => c.shift);
  const tabOfPlace =
    place?.kind === 'tab'
      ? (snap.tabs.find((t) => t.id === place.tabId) ??
        (() => {
          const lo = locals.find((o) => o.tabId === place.tabId);
          return lo
            ? ({ tableId: lo.tableId, customerLabel: lo.customerLabel } as Pick<
                ServiceTab,
                'tableId' | 'customerLabel'
              >)
            : null;
        })())
      : null;
  const table =
    place?.kind === 'new'
      ? tableOf(snap, place.tableId)
      : tableOf(snap, tabOfPlace?.tableId ?? null);
  const areaDefault = snap.areas.find((a) => a.id === table?.areaId)?.defaultCounterId ?? null;
  const remembered = localStorage.getItem(counterKey(me));
  const counter =
    openCounters.find((c) => c.id === counterPick) ??
    openCounters.find((c) => c.id === areaDefault) ??
    openCounters.find((c) => c.id === remembered) ??
    openCounters[0] ??
    snap.counters[0];
  const items = snap.catalog;
  // D60 : favoris (comptoir puis personnels) et produits fréquents du comptoir choisi.
  const { favIds, freqIds } = favs.lists(counter?.id);
  const categories = categoriesOf(items, favIds, freqIds);
  // Favoris d'abord s'il y en a ; « Fréquents » n'est jamais imposé (simple suggestion).
  const category = catPick && categories.includes(catPick) ? catPick : favIds.length ? FAV : 'Tout';
  const total = Object.entries(cart).reduce((s, [fid, q]) => {
    const it = items.find((i) => i.formatId === fid);
    return s + (it ? (displayPrice(it, table) ?? 0) * q : 0);
  }, 0);
  const count = Object.values(cart).reduce((a, b) => a + b, 0);

  async function send(force = false) {
    if (!place || !counter || count === 0) return;
    const lines = Object.entries(cart)
      .filter(([, q]) => q > 0)
      .map(([saleFormatId, qty]) => ({ lineId: uuidv7(), saleFormatId, qty }));
    const tabId = place.kind === 'tab' ? place.tabId : uuidv7();
    // S75 : deux commandes identiques à quelques instants d'intervalle → confirmation explicite.
    const same = (o: LocalOrder) =>
      o.tabId === tabId &&
      o.lines.length === lines.length &&
      lines.every((l) => o.lines.some((x) => x.formatId === l.saleFormatId && x.qty === l.qty));
    if (!force && place.kind === 'tab' && locals.some(same)) {
      setTwin(true);
      return;
    }
    setBusy(true);
    try {
      await svc.capture('order.create', {
        orderId: uuidv7(),
        nightId: night.id,
        counterId: counter.id,
        tab:
          place.kind === 'tab'
            ? { tabId, isNew: false }
            : {
                tabId,
                isNew: true,
                ...(place.tableId ? { tableId: place.tableId } : {}),
                ...(place.customerLabel.trim()
                  ? { customerLabel: place.customerLabel.trim() }
                  : {}),
              },
        lines,
      });
      toast('pending', 'Commande enregistrée sur ce téléphone · envoi en cours');
      go(`/facture?id=${tabId}`, { replace: true });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  if (switchTo) {
    const back = () => {
      const p = new URLSearchParams(origin.current);
      const q = [...p.entries()].filter(([, v]) => v).map(([k, v]) => `${k}=${v}`);
      setSwitchTo(null);
      go(`/commande${q.length ? `?${q.join('&')}` : ''}`, { replace: true });
    };
    const from = table
      ? `${table.vipSectionId ? 'table VIP ' : 'table '}${table.label}`
      : 'la facture en cours';
    return (
      <EmptyState icon="alert" title="Panier non envoyé">
        <span data-cart-guard>
          {String(count)} article{count > 1 ? 's' : ''} pour {from} ({fgText(total)}). Ce panier
          n’est jamais reporté sur une autre table ni une autre facture.
        </span>
        <div className="nx-stack" style={{ marginTop: 16 }}>
          <Button block size="lg" icon="arrowLeft" onClick={back}>
            Revenir à la commande en cours
          </Button>
          <Button variant="secondary" block icon="x" onClick={() => reset(switchTo)}>
            Abandonner ce panier
          </Button>
        </div>
      </EmptyState>
    );
  }

  // ------------------------------------------------------------------ étape 1 : table et facture
  if (!place) {
    const sel = tableOf(snap, tableId);
    const onTable = sel ? openTabsOn(snap, sel.id) : [];
    const myLocalTabs = sel ? locals.filter((o) => o.isNewTab && o.tableId === sel.id) : [];
    return (
      <div className="nx-stack nx-stack--lg">
        <PageHead
          eyebrow="Nouvelle commande"
          title={sel ? `Table ${sel.label}` : 'Choisir la table'}
        />
        {!sel && !noTable && (
          <>
            <FloorPicker snap={snap} onPick={(id) => setTableId(id)} />
            <Button variant="secondary" block icon="standing" onClick={() => setNoTable(true)}>
              Client sans table
            </Button>
          </>
        )}
        {noTable && (
          <Card title="Client sans table">
            <div className="nx-stack">
              <TextField
                label="Nom ou repère du client (facultatif)"
                icon="pencil"
                value={label}
                onValue={setLabel}
                maxLength={80}
              />
              <Button
                block
                size="lg"
                iconEnd="arrowRight"
                onClick={() => setPlace({ kind: 'new', tableId: null, customerLabel: label })}
              >
                Choisir les boissons
              </Button>
              <Button variant="ghost" block onClick={() => setNoTable(false)}>
                Revenir aux tables
              </Button>
            </div>
          </Card>
        )}
        {sel && (
          <>
            <Card
              title={
                <span className="nx-row" style={{ gap: 10 }}>
                  {sel.vipSectionId && <Icon name="crown" />}
                  {sel.vipSectionId ? 'Table VIP' : 'Table'} {sel.label}
                </span>
              }
              action={
                onTable.length ? (
                  <Badge tone="violet" icon="users">
                    Occupée · {onTable.length} facture{onTable.length > 1 ? 's' : ''}
                  </Badge>
                ) : (
                  <Badge tone="confirmed">Libre</Badge>
                )
              }
            >
              <div className="nx-stack">
                {onTable
                  .filter((t) => t.holderId === me)
                  .map((t) => (
                    <ListItem
                      key={t.id}
                      icon={<Icon name="receipt" />}
                      title={`Ajouter à ma facture n° ${String(t.number)}`}
                      subtitle={t.customerLabel ?? 'Client de la table'}
                      end={<span className="nx-num">{fgText(t.billedFg + t.pendingFg)}</span>}
                      onClick={() => setPlace({ kind: 'tab', tabId: t.id })}
                    />
                  ))}
                {myLocalTabs.map((o) => (
                  <ListItem
                    key={o.tabId}
                    icon={<Icon name="receipt" />}
                    title="Ajouter à ma nouvelle facture"
                    subtitle={`${o.customerLabel ?? 'Client de la table'} · ${SEND_STATE[o.op.status].label}`}
                    onClick={() => setPlace({ kind: 'tab', tabId: o.tabId })}
                  />
                ))}
                {onTable
                  .filter((t) => t.holderId !== me)
                  .map((t) => (
                    <ColleagueTab
                      key={t.id}
                      tab={t}
                      onPick={() => setPlace({ kind: 'tab', tabId: t.id })}
                    />
                  ))}
                <hr className="nx-divider" />
                <TextField
                  label="Nouvelle facture · repère du client (facultatif)"
                  icon="pencil"
                  placeholder="Ex. : client en chemise blanche"
                  value={label}
                  onValue={setLabel}
                  maxLength={80}
                />
                <Button
                  block
                  size="lg"
                  icon="plus"
                  onClick={() => setPlace({ kind: 'new', tableId: sel.id, customerLabel: label })}
                >
                  Nouvelle facture sur cette table
                </Button>
                <Button variant="ghost" block icon="arrowLeft" onClick={() => setTableId(null)}>
                  Autre table
                </Button>
              </div>
            </Card>
          </>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------------ étape 2 : boissons et panier
  const where =
    place.kind === 'tab'
      ? `${tabOfPlace ? tabPlace(snap, tabOfPlace) : 'Facture'} · ajout à la facture`
      : `${table ? (table.vipSectionId ? `${table.label} · VIP` : table.label) : 'Sans table'} · nouvelle facture`;
  const shown = itemsOf(items, category, favIds, freqIds);
  return (
    <div className="nx-stack">
      {/* Planche 02 : retour, titre, puis la destination bien visible (or pour le VIP). */}
      <div className="nx-orderhead">
        <button
          type="button"
          className="nx-iconbtn"
          aria-label="Revenir au choix de la table"
          onClick={() => {
            // Un panier n'est jamais abandonné ni reporté en silence : la garde existante le demande.
            if (count > 0) setSwitchTo('table=&tab=');
            else reset('');
          }}
        >
          <Icon name="arrowLeft" />
        </button>
        <h1 className="nx-title">Nouvelle commande</h1>
      </div>
      <p className="nx-placebar" data-vip={table?.vipSectionId ? true : undefined}>
        {table?.vipSectionId && <Icon name="crown" />}
        <span>{where}</span>
      </p>
      {!counter?.shift && (
        <Banner tone="pending" title="Aucune caisse ouverte">
          La commande sera reçue ; le comptoir la traitera à l’ouverture de la caisse.
        </Banner>
      )}
      {openCounters.length > 1 && counter && (
        <Chips
          label="Comptoir"
          value={counter.id}
          onChange={(v) => {
            setCounterPick(v);
            localStorage.setItem(counterKey(me), v);
          }}
          items={openCounters.map((c) => ({ value: c.id, label: c.name }))}
        />
      )}
      <Chips
        label="Catégories"
        value={category}
        onChange={setCategory}
        items={categories.map((c) => ({ value: c, label: c }))}
      />
      <div className="nx-products">
        {shown.map((it) => {
          const q = cart[it.formatId] ?? 0;
          const price = displayPrice(it, table);
          const free = counter ? (it.freeByCounter[counter.id] ?? it.freeUnits) : it.freeUnits;
          const out = free !== null && free <= 0;
          return (
            <div
              key={it.formatId}
              className="nx-product"
              data-picked={q > 0 || undefined}
              data-out={out || undefined}
            >
              <span className="nx-product__id">
                <ProductThumb small name={it.name} category={it.category} photo={it.photo} />
                <span style={{ minWidth: 0 }}>
                  <span className="nx-product__name" style={{ display: 'block' }}>
                    {it.name}
                  </span>
                  <span className="nx-product__price">
                    {price === null ? 'Sans tarif' : fgText(price)}
                    {out ? ' · rupture au comptoir' : ''}
                  </span>
                </span>
              </span>
              <FavStar
                on={favs.mine.includes(it.formatId)}
                name={it.name}
                onToggle={() => void favs.toggleMine(it.formatId)}
              />
              <Stepper
                label={it.name}
                value={q}
                max={out ? q : 50}
                onChange={(v) => setCart((c) => ({ ...c, [it.formatId]: v }))}
              />
            </div>
          );
        })}
      </div>
      <div className="nx-cartbar">
        <div className="nx-cartbar__total">
          <span>
            {count} article{count > 1 ? 's' : ''}
          </span>
          <span className="nx-num">{fgText(total)}</span>
        </div>
        <p className="nx-cartbar__dest" data-dest data-vip={table?.vipSectionId ? true : undefined}>
          {table?.vipSectionId && <Icon name="crown" size={16} />}
          Pour {where} · {counter?.name ?? 'comptoir'}
          {table?.vipSectionId ? ' · tarif VIP' : ''}
        </p>
        <Button
          block
          size="lg"
          icon="send"
          busy={busy}
          disabled={count === 0}
          onClick={() => void send()}
        >
          Envoyer au comptoir
        </Button>
      </div>
      <ConfirmDialog
        open={twin}
        icon="alert"
        title="Commande identique en attente"
        confirmLabel="Envoyer une deuxième commande"
        onCancel={() => setTwin(false)}
        onConfirm={() => {
          setTwin(false);
          void send(true);
        }}
      >
        Une commande identique sur cette facture n’est pas encore reçue par le serveur. Si le client
        veut vraiment une deuxième tournée, confirmez : deux commandes seront enregistrées.
      </ConfirmDialog>
    </div>
  );
}

/** Espaces et tables (088/089) : libre, occupée (nombre de factures), VIP. */
export function FloorPicker({
  snap,
  onPick,
  selected,
}: {
  snap: ServiceSnapshot;
  onPick: (tableId: string) => void;
  selected?: string | null;
}) {
  // Planche 02 : filtre par espace (Salle, Terrasse, VIP…) ; « Tous » par défaut, aucune table masquée.
  const areas = snap.areas.filter(
    (a) => a.active && snap.tables.some((t) => t.areaId === a.id && t.active),
  );
  const [area, setArea] = useState<string>('all');
  return (
    <div className="nx-stack nx-stack--lg">
      {areas.length > 1 && (
        <Chips
          label="Espaces"
          value={area}
          onChange={setArea}
          items={[
            { value: 'all', label: 'Tous' },
            ...areas.map((a) => ({
              value: a.id,
              label: a.name,
              count: snap.tables.filter((t) => t.areaId === a.id && openTabsOn(snap, t.id).length)
                .length,
            })),
          ]}
        />
      )}
      {areas
        .filter((a) => area === 'all' || a.id === area)
        .map((a) => {
          const tables = snap.tables.filter((t) => t.areaId === a.id && t.active);
          if (tables.length === 0) return null;
          return (
            <section key={a.id} className="nx-area" aria-label={a.name}>
              <div className="nx-area__head">
                <strong className="nx-h2">{a.name}</strong>
                <span className="nx-subtle">{count(tables.length, 'table', 'tables')}</span>
              </div>
              <div className="nx-tables">
                {tables.map((t) => {
                  const n = openTabsOn(snap, t.id).length;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className="nx-tile"
                      data-vip={t.vipSectionId ? true : undefined}
                      data-busy={n ? true : undefined}
                      aria-pressed={selected === t.id}
                      aria-label={`Table ${t.label}${t.vipSectionId ? ' VIP' : ''}, ${n ? `occupée, ${count(n, 'facture', 'factures')}` : 'libre'}`}
                      onClick={() => onPick(t.id)}
                    >
                      {t.vipSectionId && (
                        <span className="nx-tile__crown">
                          <Icon name="crown" size={18} />
                        </span>
                      )}
                      <span className="nx-tile__label">{t.label}</span>
                      <span className="nx-tile__sub">
                        {n ? `Occupée · ${String(n)} fact.` : 'Libre'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
    </div>
  );
}

// ============================================================================ mes factures
export function MyTabsScreen() {
  useGuard();
  return (
    <AppShell title="Commandes">
      <ViewBanner />
      <WithSnap>{() => <MyTabs />}</WithSnap>
    </AppShell>
  );
}

function MyTabs() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  if (!snap.night) return <NoNight />;
  const me = snap.me.memberId;
  // Ses factures, et celles des collègues qui ont accepté qu'il y ajoute (D50).
  const mine = snap.tabs.filter((t) => t.status === 'open' && canOrderOn(snap, t));
  const locals = localOrders(snap, svc.pending).filter(
    (o) => o.isNewTab && !snap.tabs.some((t) => t.id === o.tabId),
  );
  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow="Mes factures ouvertes"
        title="Commandes"
        action={
          <Button icon="plus" onClick={() => go('/commande')}>
            Nouvelle commande
          </Button>
        }
      />
      <ShareRequests />
      {mine.length === 0 && locals.length === 0 ? (
        <EmptyState icon="receipt" title="Aucune facture ouverte">
          Choisissez une table pour prendre la première commande.
        </EmptyState>
      ) : (
        <div className="nx-rows">
          {locals.map((o) => (
            <button
              key={o.tabId}
              type="button"
              className="nx-orow"
              onClick={() => go(`/facture?id=${o.tabId}`)}
            >
              <span>
                <span className="nx-orow__title">
                  {tabPlace(snap, { tableId: o.tableId, customerLabel: o.customerLabel })}
                </span>
                <span className="nx-orow__sub" style={{ display: 'block' }}>
                  Nouvelle facture · {o.lines.length} ligne{o.lines.length > 1 ? 's' : ''}
                </span>
              </span>
              <span className="nx-orow__end">
                <StatePill tone={SEND_STATE[o.op.status].tone}>
                  {SEND_STATE[o.op.status].label}
                </StatePill>
                <span className="nx-orow__amount">≈ {fgText(localAmount(snap, o))}</span>
              </span>
            </button>
          ))}
          {mine.map((t) => {
            const lines = tabLines(snap, t.id);
            const refused = lines.some((l) => l.status === 'refused');
            const waiting = lines.some((l) => l.status === 'pending');
            return (
              <button
                key={t.id}
                type="button"
                className="nx-orow"
                onClick={() => go(`/facture?id=${t.id}`)}
              >
                <span>
                  <span className="nx-orow__title">
                    N° {t.number} · {tabPlace(snap, t)}
                  </span>
                  <span className="nx-orow__sub" style={{ display: 'block' }}>
                    {t.holderId !== me ? `Facture de ${plainName(t.holderName)} · partagée · ` : ''}
                    {t.customerLabel && t.tableId ? `${t.customerLabel} · ` : ''}
                    Ouverte à {timeText(t.openedAt)}
                  </span>
                </span>
                <span className="nx-orow__end">
                  {refused ? (
                    <StatePill tone="alert">Ligne refusée</StatePill>
                  ) : waiting ? (
                    <StatePill tone="new">En attente du comptoir</StatePill>
                  ) : t.dueFg > 0 ? (
                    <StatePill tone="new">À régler</StatePill>
                  ) : t.billedFg > 0 ? (
                    <StatePill tone="ready">Réglée</StatePill>
                  ) : (
                    <StatePill tone="muted">Vide</StatePill>
                  )}
                  <span className="nx-orow__amount">
                    {fgText(t.billedFg + t.pendingFg)}
                    {t.pendingFg > 0 && (
                      <small className="nx-subtle" style={{ display: 'block' }}>
                        dont {fgText(t.pendingFg)} en attente
                      </small>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      <PendingStrip types={['payment.record', 'money.transfer.declare', 'line.cancel_request']} />
    </div>
  );
}

// ============================================================================ facture
export function TabScreen() {
  useGuard();
  return (
    <AppShell title="Facture">
      <ViewBanner />
      <WithSnap>{() => <TabDetail />}</WithSnap>
    </AppShell>
  );
}

function TabDetail() {
  const svc = useService();
  const toast = useToast();
  const { params } = useRoute();
  const snap = svc.snap as ServiceSnapshot;
  const id = params.get('id') ?? '';
  const tab = snap.tabs.find((t) => t.id === id);
  const locals = localOrders(snap, svc.pending).filter((o) => o.tabId === id);
  const [pay, setPay] = useState(false);
  const [amount, setAmount] = useState(0);
  const [given, setGiven] = useState(0);
  const [cancel, setCancel] = useState<{
    lineId: string;
    max: number;
    name: string;
    direct: boolean;
  } | null>(null);
  const [cqty, setCqty] = useState(1);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const lines = useMemo(() => tabLines(snap, id), [snap, id]);
  const pos = useMemo(() => moneyPosition(lines), [lines]);
  const pendingPay = svc.pending.filter(
    (o) => o.type === 'payment.record' && (o.env.payload as { tabId?: string }).tabId === id,
  );

  if (!tab && locals.length === 0)
    return (
      <EmptyState icon="receipt" title="Facture introuvable">
        Elle n’est pas sur ce téléphone, ou elle appartient à un collègue.
      </EmptyState>
    );
  const mine = tab ? tab.holderId === snap.me.memberId : true;
  // D50 : le titulaire, ou un collègue qui a son accord, ajoute des commandes ; seul le titulaire encaisse.
  const canOrder = tab ? canOrderOn(snap, tab) : true;
  const orderOf = (orderId: string) => snap.orders.find((o) => o.id === orderId);
  const waiters = new Set(lines.map((l) => orderOf(l.orderId)?.waiterId));
  const place = tab
    ? tabPlace(snap, tab)
    : tabPlace(snap, locals[0] ?? { tableId: null, customerLabel: null });
  const reqOf = (lineId: string) => snap.cancelRequests.filter((r) => r.lineId === lineId).at(-1);

  async function doPay() {
    if (!tab || amount <= 0) return;
    setBusy(true);
    try {
      const allocations = allocatePayment(fg(amount), lines);
      await svc.capture('payment.record', {
        paymentId: uuidv7(),
        tabId: tab.id,
        method: 'cash',
        amountFg: amount,
        allocations,
      });
      toast('pending', `Encaissement de ${fgText(amount)} enregistré · à remettre au comptoir`);
      setPay(false);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  async function doCancel() {
    if (!cancel || reason.trim().length < 3) return;
    setBusy(true);
    try {
      if (cancel.direct)
        await svc.capture('line.cancel', {
          cancellationId: uuidv7(),
          lineId: cancel.lineId,
          qty: cqty,
          reason: reason.trim(),
        });
      else
        await svc.capture('line.cancel_request', {
          requestId: uuidv7(),
          lineId: cancel.lineId,
          qty: cqty,
          reason: reason.trim(),
        });
      toast(
        'pending',
        cancel.direct ? 'Annulation envoyée' : 'Demande envoyée au gérant qui a accepté la ligne',
      );
      setCancel(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nx-stack nx-stack--lg" style={{ maxWidth: 720 }}>
      <PageHead
        eyebrow={
          tab
            ? `${plainName(tab.holderName)}${tab.customerLabel && tab.tableId ? ` · ${tab.customerLabel}` : ''}`
            : 'Nouvelle facture'
        }
        title={tab ? `Facture n° ${String(tab.number)}` : 'Facture'}
        sub={place}
      />
      <Card title="Boissons">
        <div className="nx-lines">
          {locals.flatMap((o) =>
            o.lines.map((l) => (
              <div key={l.lineId} className="nx-line">
                <span className="nx-line__name">
                  {l.qty} × {productName(snap, l.formatId)}
                </span>
                <StatePill tone={SEND_STATE[o.op.status].tone}>
                  {SEND_STATE[o.op.status].label}
                </StatePill>
                <span className="nx-line__meta">
                  Saisie à {timeText(new Date(o.op.createdAt).toISOString())}
                  <Button
                    variant="ghost"
                    icon="qr"
                    onClick={() => go(`/qr/afficher?id=${o.op.id}`)}
                  >
                    QR de la commande
                  </Button>
                </span>
              </div>
            )),
          )}
          {lines.map((l) => {
            const req = reqOf(l.lineId);
            const st = lineState(l, req, 'waiter');
            const left = l.qty - l.cancelledQty - (l.refusedQty ?? 0);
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
                  {l.cancelledQty > 0 && l.status !== 'cancelled' && (
                    <span>{count(l.cancelledQty, 'annulée', 'annulées')}</span>
                  )}
                  {(l.refusedQty ?? 0) > 0 && l.status !== 'refused' && (
                    <span>
                      {count(l.refusedQty ?? 0, 'refusée', 'refusées')} · {l.refuseReason}
                    </span>
                  )}
                  {l.status === 'refused' && l.refuseReason && (
                    <span>Motif : {l.refuseReason}</span>
                  )}
                  {req?.status === 'declined' && (
                    <span>Annulation refusée : {req.declineReason}</span>
                  )}
                  {waiters.size > 1 && (
                    <span>Par {plainName(orderOf(l.orderId)?.waiterName ?? '')}</span>
                  )}
                  {(orderOf(l.orderId)?.waiterId ?? (mine ? snap.me.memberId : null)) ===
                    snap.me.memberId &&
                    left > 0 &&
                    (l.status === 'pending' ||
                      ((l.status === 'accepted' || l.status === 'delivered') &&
                        req?.status !== 'pending')) &&
                    l.paidFg === 0 && (
                      <Button
                        variant="ghost"
                        icon="x"
                        onClick={() => {
                          setCancel({
                            lineId: l.lineId,
                            max: left,
                            name: l.name,
                            direct: l.status === 'pending',
                          });
                          setCqty(left);
                          setReason('');
                        }}
                      >
                        {l.status === 'pending' ? 'Annuler' : 'Demander l’annulation'}
                      </Button>
                    )}
                </span>
              </div>
            );
          })}
        </div>
        {tab && (
          <dl className="nx-kv" style={{ marginTop: 16 }} data-tab-money>
            <dt>Servi</dt>
            <dd className="nx-num">{fgText(pos.servedFg)}</dd>
            {pos.reservedFg > 0 && (
              <>
                <dt>Accepté, pas encore remis</dt>
                <dd className="nx-num">{fgText(pos.reservedFg)}</dd>
              </>
            )}
            {pos.pendingFg > 0 && (
              <>
                <dt>En attente du comptoir</dt>
                <dd className="nx-num">{fgText(pos.pendingFg)}</dd>
              </>
            )}
            {(pos.reservedFg > 0 || pos.pendingFg > 0) && (
              <>
                <dt>Total prévisionnel</dt>
                <dd className="nx-num">{fgText(pos.servedFg + pos.reservedFg + pos.pendingFg)}</dd>
              </>
            )}
            <dt>Payé</dt>
            <dd className="nx-num">{fgText(tab.paidFg)}</dd>
          </dl>
        )}
        {tab && (
          <div className="nx-total">
            <span>Reste à payer sur le servi</span>
            <span
              className="nx-num"
              style={{ color: pos.servedDueFg ? 'var(--nx-amber)' : 'var(--nx-mint)' }}
            >
              {fgText(pos.servedDueFg)}
            </span>
          </div>
        )}
        {tab && pos.reservedDueFg > 0 && (
          <p className="nx-subtle" data-tab-forecast>
            Reste dû total, boissons acceptées comprises :{' '}
            <span className="nx-num">{fgText(tab.dueFg)}</span>
          </p>
        )}
      </Card>
      {tab && <TabMoveCard tab={tab} />}
      {pendingPay.length > 0 && (
        <Banner tone="pending" title="Encaissement pas encore confirmé">
          {fgText(
            pendingPay.reduce(
              (a, o) => a + ((o.env.payload as { amountFg?: number }).amountFg ?? 0),
              0,
            ),
          )}{' '}
          · {SEND_STATE[pendingPay[0]?.status ?? 'local'].label}. La facture ne sera « réglée »
          qu’après confirmation du serveur.
        </Banner>
      )}
      {tab && <ShareRequests tabId={tab.id} />}
      {tab && <ShareLog tabId={tab.id} />}
      {canOrder && (
        <div className="nx-stack">
          <Button block size="lg" icon="plus" onClick={() => go(`/commande?tab=${id}`)}>
            Ajouter une commande
          </Button>
          {mine && tab && tab.dueFg > 0 && pendingPay.length === 0 && (
            <Button
              variant="secondary"
              block
              size="lg"
              icon="coins"
              onClick={() => {
                setAmount(tab.dueFg);
                setGiven(0);
                setPay(true);
              }}
            >
              <span className="nx-btn__two">
                <span>Encaisser en espèces</span>
                <span className="nx-num">{fgText(tab.dueFg)}</span>
              </span>
            </Button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={pay}
        icon="coins"
        title="Le client vous paie en espèces"
        confirmLabel={`Encaisser ${fgText(amount)}`}
        busy={busy}
        confirmDisabled={!tab || amount <= 0 || amount > tab.dueFg || (given > 0 && given < amount)}
        onCancel={() => setPay(false)}
        onConfirm={() => void doPay()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          <TextField
            label="Montant réglé (FG)"
            inputMode="numeric"
            value={amountText(amount)}
            onValue={(v) => setAmount(digits(v))}
            hint={tab ? `Reste dû : ${fgText(tab.dueFg)}` : undefined}
            error={tab && amount > tab.dueFg ? 'Supérieur au reste dû.' : null}
          />
          <TextField
            label="Billets reçus du client (FG, facultatif)"
            inputMode="numeric"
            value={amountText(given)}
            onValue={(v) => setGiven(digits(v))}
            hint={
              given >= amount && given > 0
                ? `Monnaie à rendre : ${fgText(changeDue(fg(amount), fg(given)))}`
                : undefined
            }
          />
          <p>Cet argent reste à votre nom jusqu’à sa remise au gérant, qui le comptera (D6).</p>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={cancel !== null}
        tone="danger"
        icon="x"
        title={
          cancel?.direct
            ? `Annuler · ${cancel.name}`
            : `Demander l’annulation · ${cancel?.name ?? ''}`
        }
        confirmLabel={cancel?.direct ? 'Annuler la ligne' : 'Envoyer la demande'}
        busy={busy}
        confirmDisabled={reason.trim().length < 3}
        onCancel={() => setCancel(null)}
        onConfirm={() => void doCancel()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          {cancel && cancel.max > 1 && (
            <div className="nx-row nx-row--between">
              <span>Quantité</span>
              <Stepper
                label="Quantité à annuler"
                value={cqty}
                min={1}
                max={cancel.max}
                onChange={setCqty}
              />
            </div>
          )}
          <TextField
            label="Motif"
            value={reason}
            onValue={setReason}
            maxLength={200}
            placeholder="Ex. : client parti"
          />
          {!cancel?.direct && (
            <p>
              La ligne est déjà acceptée : seul le gérant qui l’a acceptée peut valider. Rien ne
              change avant sa validation.
            </p>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}

// ============================================================================ argent du serveur
export function MoneyScreen() {
  useGuard();
  return (
    <AppShell title="Argent">
      <ViewBanner />
      <WithSnap>{() => <Money />}</WithSnap>
    </AppShell>
  );
}

function Money() {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(0);
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!snap.night) return <NoNight />;
  const night = snap.night;
  const me = snap.me.memberId;
  const held = snap.position?.heldFg ?? 0;
  const transit = snap.position?.inTransitFg ?? 0;
  const mineCash = snap.payments.filter(
    (p) => p.receivedBy === me && !p.shiftId && p.method === 'cash',
  );
  const handovers = snap.transfers.filter((t) => t.declaredBy === me);
  const shifts = snap.counters.filter((c) => c.shift);
  const declaring = svc.pending.filter((o) => o.type === 'money.transfer.declare');

  async function declare() {
    if (!to || amount <= 0) return;
    setBusy(true);
    try {
      await svc.capture('money.transfer.declare', {
        transferId: uuidv7(),
        kind: 'cash_handover',
        nightId: night.id,
        toShiftId: to,
        amountFg: amount,
      });
      toast('pending', `Remise de ${fgText(amount)} déclarée · en transit jusqu’au comptage`);
      setOpen(false);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  const tabNumber = (tabId: string | null) => snap.tabs.find((t) => t.id === tabId)?.number;

  return (
    <div className="nx-stack nx-stack--lg" style={{ maxWidth: 720 }}>
      <PageHead eyebrow="Espèces encaissées auprès de vos clients" title="Mon argent" />
      <div className="nx-stats">
        <Stat
          label="Détenu, à remettre"
          value={fgText(held)}
          icon="wallet"
          tone={held ? 'pending' : undefined}
        />
        <Stat
          label="En transit"
          value={fgText(transit)}
          icon="hourglass"
          hint="Déclaré, en attente du comptage du gérant"
        />
      </div>
      {held > 0 && declaring.length === 0 && (
        <Button
          block
          size="lg"
          icon="coins"
          disabled={shifts.length === 0}
          onClick={() => {
            setAmount(held);
            setTo(shifts[0]?.shift?.id ?? null);
            setOpen(true);
          }}
        >
          Remettre {fgText(held)} au gérant
        </Button>
      )}
      <PendingStrip types={['money.transfer.declare', 'payment.record']} />
      <Card title="Remises d’argent">
        {handovers.length === 0 ? (
          <p className="nx-subtle">Aucune remise déclarée.</p>
        ) : (
          <div className="nx-rows">
            {handovers.map((t) => (
              <div key={t.id} className="nx-orow" style={{ cursor: 'default' }}>
                <span>
                  <span className="nx-orow__title">{fgText(t.amountDeclaredFg)} déclarés</span>
                  <span className="nx-orow__sub" style={{ display: 'block' }}>
                    {timeText(t.declaredAt)}
                    {t.receivedByName ? ` · comptés par ${plainName(t.receivedByName)}` : ''}
                    {t.note ? ` · « ${t.note} »` : ''}
                  </span>
                </span>
                <span className="nx-orow__end">
                  {t.status === 'declared' ? (
                    <StatePill tone="new">En transit</StatePill>
                  ) : t.status === 'received' ? (
                    <StatePill tone="ready">Reçue · {fgText(t.amountReceivedFg ?? 0)}</StatePill>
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
      <Card title="Encaissements reçus de vos clients">
        {mineCash.length === 0 ? (
          <p className="nx-subtle">Aucun encaissement en espèces.</p>
        ) : (
          <ul className="nx-list">
            {mineCash.map((p) => (
              <li key={p.id}>
                <ListItem
                  icon={<Icon name="coins" />}
                  title={fgText(p.amountFg)}
                  subtitle={`Facture n° ${String(tabNumber(p.tabId) ?? '—')} · ${timeText(p.occurredAt)}`}
                  end={<Badge tone="confirmed">Confirmé</Badge>}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog
        open={open}
        icon="coins"
        title="Remettre l’argent au gérant"
        confirmLabel={`Déclarer ${fgText(amount)}`}
        busy={busy}
        confirmDisabled={!to || amount <= 0 || amount > held}
        onCancel={() => setOpen(false)}
        onConfirm={() => void declare()}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          {shifts.map((c) => (
            <ListItem
              key={c.id}
              icon={<Icon name="register" />}
              title={c.name}
              subtitle={`Caisse de ${plainName(c.shift?.holderName ?? '')}`}
              current={to === c.shift?.id}
              end={to === c.shift?.id ? <Icon name="checkCircle" /> : undefined}
              onClick={() => setTo(c.shift?.id ?? null)}
            />
          ))}
          <TextField
            label="Montant remis (FG)"
            inputMode="numeric"
            value={amountText(amount)}
            onValue={(v) => setAmount(digits(v))}
            error={amount > held ? 'Supérieur aux espèces que vous détenez.' : null}
          />
          <p>
            L’argent reste « en transit » à votre nom jusqu’à ce que le gérant le compte. Un écart
            est examiné, jamais corrigé en silence.
          </p>
        </div>
      </ConfirmDialog>
    </div>
  );
}
