// Lot 1 — accueil de service et ouverture (maquette 093 : deux options d'ouverture ; 092 : prise de service).
// Un serveur ouvre la soirée seulement s'il est désigné (mission d'ouverture, S31/S32) ; le gérant ouvre
// ensuite sa caisse (poste). Le patron désigne le serveur d'ouverture. Le moteur revérifie chaque droit.
import { businessDateForOpening, HHMM } from '@noctis/domain';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  ConfirmDialog,
  ConnectionPill,
  Icon,
  ListItem,
  Segmented,
  Stat,
  TextField,
  useToast,
} from '@noctis/ui';
import { useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { go } from '../lib/router.tsx';
import { fgText, nightTitle, plainName, timeText, useService } from '../lib/service.tsx';
import { useSync } from '../lib/sync.tsx';
import { AppShell, useGuard } from './home.tsx';
import { NoNight, PageHead, PendingStrip, ViewBanner, WithSnap } from './service-ui.tsx';
import { ColleagueTab, ShareRequests } from './share.tsx';
import type { ServiceSnapshot, Supervision } from '@noctis/sync/service';
import { useOnline } from '../lib/online.ts';
import { NightInstructions } from './instructions.tsx';
import { count, firstName, greeting } from '../lib/text.ts';

const ROLE_LABEL: Record<string, string> = {
  owner: 'Patron',
  partner: 'Associé',
  head_manager: 'Gérant principal',
  manager: 'Gérant',
  waiter: 'Serveur',
};
const MODE_LABEL = {
  manager: 'par le gérant',
  designated_waiter: 'par le serveur désigné',
  exceptional: 'à titre exceptionnel',
} as const;

export function ServiceHomeScreen() {
  const s = useGuard();
  const svc = useService();
  const sync = useSync();
  const online = useOnline();
  const first = firstName(s.me?.displayName ?? '');
  const role = svc.snap?.me.role;
  return (
    <AppShell title="Accueil" hero>
      {role === 'waiter' ? (
        // Planche 02 : ligne de l'utilisateur sous le bandeau, état du réseau à droite.
        <div className="nx-userrow">
          <Avatar name={s.me?.displayName ?? ''} />
          <span className="nx-userrow__name">
            {first} <span className="nx-subtle">· Serveur</span>
          </span>
          <ConnectionPill online={online} />
        </div>
      ) : (
        <PageHead
          eyebrow={`${sync.scope?.clubName ?? ''} · ${ROLE_LABEL[role ?? ''] ?? s.roleLine()}`}
          title={`${greeting()} ${first}`}
        />
      )}
      <ViewBanner />
      <PendingStrip types={['night.open', 'shift.open', 'mission.assign']} />
      <WithSnap>{() => <HomeBody />}</WithSnap>
    </AppShell>
  );
}

function HomeBody() {
  const svc = useService();
  const snap = svc.snap;
  if (!snap) return null;
  const role = snap.me.role;
  // Carte de soirée : seulement pendant le service ; une soirée terminée se suit depuis la clôture.
  const n = snap.night?.status === 'operating' ? snap.night : null;
  const mineTabs = snap.tabs.filter((t) => t.holderId === snap.me.memberId && t.status === 'open');
  const designated = snap.me.missions.includes('opening');
  return (
    <div className="nx-home">
      {/* D41 (étape 1.9) : consignes de la soirée, prioritaires en tête, dès l'ouverture du service. */}
      <NightInstructions className="nx-home__wide" />
      {/* Le bandeau d'ambiance porte déjà la soirée en cours : la carte ne sert au serveur qu'avant l'ouverture. */}
      {(n ? role !== 'waiter' : designated || snap.caps.openNight || role === 'owner') && (
        <Card
          className="nx-home__wide"
          title={n ? nightTitle(n.businessDate) : 'Soirée'}
          action={
            n ? <Badge tone="confirmed">En cours</Badge> : <Badge tone="pending">Non ouverte</Badge>
          }
        >
          {n ? (
            <p className="nx-muted">
              Ouverte à {timeText(n.openedAt)} {MODE_LABEL[n.openingMode]} (
              {plainName(n.openedByName)}).
            </p>
          ) : (
            <div className="nx-stack">
              {designated && (
                <Banner tone="info" title="Désigné pour cette soirée" icon="key">
                  Vous ouvrez la soirée ; le gérant ouvrira sa caisse à son arrivée.
                </Banner>
              )}
              {snap.caps.openNight || role === 'owner' ? (
                <Button block size="lg" icon="key" onClick={() => go('/soiree/ouvrir')}>
                  {snap.caps.openNight ? 'Ouvrir la soirée' : 'Préparer l’ouverture'}
                </Button>
              ) : (
                <p className="nx-muted">Le gérant, ou le serveur désigné, l’ouvre en arrivant.</p>
              )}
            </div>
          )}
        </Card>
      )}

      {!n && (
        <div className="nx-home__wide">
          <NoNight />
        </div>
      )}

      {n && role === 'waiter' && (
        <>
          <ShareRequests className="nx-home__wide" />
          <MyTables />
          <div className="nx-actions nx-home__wide">
            {snap.caps.takeOrders && (
              <Button block size="lg" icon="plus" onClick={() => go('/commande')}>
                Nouvelle facture
              </Button>
            )}
            <Button variant="secondary" block icon="receipt" onClick={() => go('/commandes')}>
              {count(mineTabs.length, 'facture ouverte', 'factures ouvertes', 'Mes factures')}
            </Button>
          </div>
          <Card title="Mes espèces">
            <Stat
              label="À remettre au comptoir"
              value={fgText(snap.position?.heldFg ?? 0)}
              icon="wallet"
              tone={(snap.position?.heldFg ?? 0) > 0 ? 'pending' : undefined}
              hint={
                (snap.position?.inTransitFg ?? 0) > 0
                  ? `${fgText(snap.position?.inTransitFg ?? 0)} en transit, en attente du gérant`
                  : undefined
              }
            />
            {(snap.position?.heldFg ?? 0) > 0 && (
              <div className="nx-actions" style={{ marginTop: 16 }}>
                <Button variant="secondary" block icon="coins" onClick={() => go('/argent')}>
                  Remettre l’argent
                </Button>
              </div>
            )}
          </Card>
        </>
      )}

      {n &&
        (role === 'manager' ||
          role === 'head_manager' ||
          (role === 'waiter' && (snap.caps.openTill === true || snap.caps.counter))) && (
          <CounterEntry />
        )}

      {n && snap.caps.supervise && snap.supervision && <Essentials sup={snap.supervision} />}

      <nav className="nx-quicklinks nx-home__wide" aria-label="Envois et QR">
        <Button variant="ghost" icon="clipboard" onClick={() => go('/memo')}>
          Consignes
        </Button>
        <Button variant="ghost" icon="cloudUp" onClick={() => go('/envois')}>
          Boîte d’envoi
        </Button>
        <Button variant="ghost" icon="qr" onClick={() => go('/qr/lire')}>
          Lire le QR d’un collègue
        </Button>
      </nav>
    </div>
  );
}

/**
 * Planche 02, « Mes tables » : tables de l'espace choisi où une facture est ouverte (les miennes d'abord),
 * VIP en or ; la facture d'un collègue montre son titulaire, sans montant, et la demande d'accord (D50).
 * Les tables libres restent à un geste pour ouvrir une facture.
 */
function MyTables() {
  const snap = useService().snap as ServiceSnapshot;
  const me = snap.me.memberId;
  const open = snap.tabs.filter((t) => t.status === 'open');
  const areas = snap.areas.filter((a) => a.active).sort((a, b) => a.sort - b.sort);
  const tableOf = new Map(snap.tables.map((t) => [t.id, t]));
  const mineArea = open
    .filter((t) => t.holderId === me && t.tableId)
    .map((t) => tableOf.get(t.tableId ?? '')?.areaId)
    .find(Boolean);
  // L'espace suit celui des factures du serveur tant qu'il n'en a pas choisi un lui-même.
  const [picked, setArea] = useState<string | null>(null);
  const areaId = picked ?? mineArea ?? areas[0]?.id ?? '';
  const tables = snap.tables.filter((t) => t.active && t.areaId === areaId);
  const busy = tables
    .map((t) => ({ t, tabs: open.filter((x) => x.tableId === t.id) }))
    .filter((x) => x.tabs.length > 0)
    .sort(
      (a, b) =>
        Number(b.tabs.some((x) => x.holderId === me)) -
          Number(a.tabs.some((x) => x.holderId === me)) ||
        a.t.label.localeCompare(b.t.label, 'fr', { numeric: true }),
    );
  const free = tables.filter((t) => !open.some((x) => x.tableId === t.id));
  return (
    <section className="nx-home__wide nx-stack" aria-labelledby="mes-tables">
      <h2 id="mes-tables" className="nx-section-title">
        Mes tables
      </h2>
      {areas.length > 1 && (
        <Chips
          label="Espaces"
          value={areaId}
          onChange={setArea}
          items={areas.map((a) => ({
            value: a.id,
            label: a.name,
            count: open.filter(
              (x) => x.holderId === me && tableOf.get(x.tableId ?? '')?.areaId === a.id,
            ).length,
          }))}
        />
      )}
      {busy.length === 0 && <p className="nx-subtle">Aucune facture ouverte dans cet espace.</p>}
      <div className="nx-tablecards">
        {busy.map(({ t, tabs }) => (
          <article key={t.id} className="nx-tablecard" data-vip={t.vipSectionId ? true : undefined}>
            <header className="nx-tablecard__head">
              <span className="nx-tablecard__label">{t.label}</span>
              {t.vipSectionId && (
                <Badge tone="vip" icon="crown">
                  VIP
                </Badge>
              )}
              {tabs.length > 1 && (
                <span className="nx-tablecard__count">
                  <Icon name="receipt" size={16} />
                  {count(tabs.length, 'facture', 'factures')}
                </span>
              )}
            </header>
            {tabs
              .sort((a, b) => Number(b.holderId === me) - Number(a.holderId === me))
              .map((x) =>
                x.holderId === me ? (
                  <button
                    key={x.id}
                    type="button"
                    className="nx-tablecard__tab"
                    onClick={() => go(`/facture?id=${x.id}`)}
                  >
                    <Avatar name={x.customerLabel ?? `Facture ${String(x.number)}`} />
                    <span>
                      {x.customerLabel ?? `Facture n° ${String(x.number)}`}{' '}
                      <span className="nx-subtle">· Moi</span>
                    </span>
                    {/* Même montant que « Commandes » : total commandé (servi + en attente), part en attente précisée. */}
                    <span className="nx-num">
                      {fgText(x.billedFg + x.pendingFg)}
                      {x.pendingFg > 0 && (
                        <small className="nx-subtle" style={{ display: 'block' }}>
                          dont {fgText(x.pendingFg)} en attente
                        </small>
                      )}
                    </span>
                  </button>
                ) : (
                  <div key={x.id} className="nx-tablecard__other">
                    <ColleagueTab compact tab={x} onPick={() => go(`/commande?tab=${x.id}`)} />
                  </div>
                ),
              )}
          </article>
        ))}
      </div>
      {free.length > 0 && (
        <div className="nx-freetables" role="group" aria-label="Tables libres">
          <span className="nx-subtle">Tables libres</span>
          {free.map((t) => (
            <button
              key={t.id}
              type="button"
              className="nx-place"
              data-vip={t.vipSectionId ? true : undefined}
              onClick={() => go(`/commande?table=${t.id}`)}
            >
              {t.vipSectionId && <Icon name="crown" size={14} />}
              {t.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Gérant : ouvrir sa caisse (poste) ou aller à son comptoir. */
function CounterEntry() {
  const svc = useService();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const snap = svc.snap;
  if (!snap?.night) return null;
  const night = snap.night;
  if (snap.myShift) {
    const c = snap.counters.find((x) => x.id === snap.myShift?.counterId);
    return (
      <Card title="Ma caisse" action={<Badge tone="confirmed">Ouverte</Badge>}>
        <p className="nx-muted">
          {c?.name ?? 'Comptoir'} · ouverte à {c?.shift ? timeText(c.shift.openedAt) : '—'}
        </p>
        <div className="nx-actions" style={{ marginTop: 16 }}>
          <Button block size="lg" icon="register" onClick={() => go('/comptoir')}>
            Aller au comptoir
          </Button>
        </div>
      </Card>
    );
  }
  // S32 : caisse provisoire du serveur désigné, jusqu'à l'arrivée d'un gérant ; D78 : au seul comptoir de sa mission.
  const till = snap.me.role === 'waiter';
  const free = snap.counters.filter(
    (c) => !c.shift && (!till || (snap.me.tillCounterIds ?? []).includes(c.id)),
  );
  const waiting = svc.pending.some((o) => o.type === 'shift.open');
  async function open(counterId: string) {
    setBusy(true);
    try {
      await svc.capture('shift.open', {
        shiftId: uuidv7(),
        nightId: night.id,
        counterId,
        holderMemberId: snap?.me.memberId ?? '',
        kind: till ? 'provisional' : 'regular',
      });
      toast('pending', till ? 'Caisse provisoire envoyée' : 'Ouverture de caisse envoyée');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title={till ? 'Caisse provisoire' : 'Ouvrir ma caisse'}
      action={<Badge tone="pending">À faire</Badge>}
    >
      <div className="nx-stack">
        <p className="nx-muted">
          {till
            ? 'Votre mission de vente vous permet d’ouvrir une caisse provisoire à un comptoir sans gérant : vos ventes restent à votre nom, et le gérant la reprend à son arrivée en recomptant.'
            : 'La soirée est ouverte. Ouvrez votre caisse pour recevoir les commandes et encaisser.'}
        </p>
        {free.length === 0 ? (
          <Banner tone="pending" title="Tous les comptoirs sont tenus" />
        ) : (
          <div className="nx-actions">
            {free.map((c) => (
              <Button
                key={c.id}
                block
                size="lg"
                icon="register"
                busy={busy}
                disabled={waiting || !(till ? snap.caps.openTill : snap.caps.openShift)}
                onClick={() => void open(c.id)}
              >
                {till ? 'Ouvrir la caisse provisoire' : 'Ouvrir ma caisse'} · {c.name}
              </Button>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

export function OpenNightScreen() {
  const s = useGuard();
  const svc = useService();
  const toast = useToast();
  const [who, setWho] = useState<'me' | 'designate'>('me');
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const snap = svc.snap;
  // Une soirée terminée mais pas encore clôturée n'empêche pas d'ouvrir la suivante.
  const live = snap?.night?.status === 'operating' ? snap.night : null;
  const date = businessDateForOpening(new Date());
  const role = snap?.me.role ?? null;
  const isWaiter = role === 'waiter';
  const canDesignate = role === 'owner';
  const waiters = snap?.staff.filter((m) => m.role === 'waiter') ?? [];

  async function openNight() {
    if (!snap) return;
    setBusy(true);
    try {
      await svc.capture('night.open', {
        nightId: uuidv7(),
        label: nightTitle(date),
        openingMode: isWaiter ? 'designated_waiter' : 'manager',
      });
      toast('pending', 'Ouverture envoyée : en attente de confirmation');
      go('/accueil', { back: true });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  async function designate() {
    if (!pick) return;
    setBusy(true);
    try {
      const now = Date.now();
      await svc.capture('mission.assign', {
        missionId: uuidv7(),
        memberId: pick,
        kind: 'opening',
        validFrom: new Date(now - 60_000).toISOString(),
        validTo: new Date(now + 12 * 3600_000).toISOString(),
        reason: `Ouverture de la ${nightTitle(date).toLowerCase()}`,
      });
      const name = waiters.find((w) => w.memberId === pick)?.name ?? '';
      toast('pending', `${plainName(name)} est désigné pour ouvrir la soirée`);
      go('/accueil', { back: true });
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Ouvrir la soirée">
      <PageHead
        eyebrow={useSync().scope?.clubName}
        title="Ouvrir la soirée"
        sub={nightTitle(date)}
      />
      <ViewBanner />
      <WithSnap>
        {() => (
          <div className="nx-stack nx-stack--lg" style={{ maxWidth: 560 }}>
            <Card>
              <div className="nx-row" style={{ gap: 16 }}>
                <Avatar name={plainName(s.me?.displayName ?? '')} />
                <div>
                  <strong className="nx-h2">{plainName(s.me?.displayName ?? '')}</strong>
                  <p className="nx-subtle">{ROLE_LABEL[role ?? ''] ?? ''}</p>
                </div>
              </div>
            </Card>
            {live ? (
              <>
                <Banner tone="confirmed" title="Soirée déjà ouverte">
                  {plainName(live.openedByName)} l’a ouverte à {timeText(live.openedAt)}.
                </Banner>
                <PlannedEnd
                  canEdit={['owner', 'partner', 'head_manager', 'manager'].includes(role ?? '')}
                />
              </>
            ) : isWaiter ? (
              snap?.me.missions.includes('opening') ? (
                <Banner tone="info" title="Désigné pour cette soirée" icon="key" />
              ) : (
                <Banner tone="pending" title="Vous n’êtes pas désigné">
                  Seul un serveur désigné par le patron peut ouvrir la soirée.
                </Banner>
              )
            ) : (
              <Banner tone="pending" title="Soirée non ouverte" icon="alertCircle" />
            )}
            {!live && canDesignate && (
              <Segmented
                label="Qui ouvre ce soir ?"
                value={who}
                onChange={setWho}
                options={[
                  { value: 'me', label: 'Moi-même' },
                  { value: 'designate', label: 'Désigner un serveur' },
                ]}
              />
            )}
            {!live && who === 'designate' && canDesignate ? (
              <Card title="Serveur désigné">
                <div className="nx-stack">
                  {waiters.map((w) => (
                    <ListItem
                      key={w.memberId}
                      icon={<Avatar name={plainName(w.name)} />}
                      title={plainName(w.name)}
                      subtitle="Serveur"
                      current={pick === w.memberId}
                      end={pick === w.memberId ? <Icon name="checkCircle" /> : undefined}
                      onClick={() => setPick(w.memberId)}
                    />
                  ))}
                  <p className="nx-subtle">
                    Mission d’ouverture de 12 heures. Il pourra ouvrir la soirée, sans vendre ni
                    retirer d’argent.
                  </p>
                  <Button
                    block
                    size="lg"
                    busy={busy}
                    disabled={!pick}
                    icon="key"
                    onClick={() => void designate()}
                  >
                    Désigner ce serveur
                  </Button>
                </div>
              </Card>
            ) : (
              !live && (
                <>
                  <Banner
                    tone="info"
                    title={
                      isWaiter
                        ? 'Le gérant ouvrira sa caisse à son arrivée.'
                        : 'Vous pourrez ensuite ouvrir votre caisse.'
                    }
                  />
                  <Button
                    block
                    size="lg"
                    busy={busy}
                    disabled={
                      !snap?.caps.openNight || svc.pending.some((o) => o.type === 'night.open')
                    }
                    onClick={() => void openNight()}
                  >
                    Ouvrir la soirée
                  </Button>
                </>
              )
            )}
            <PendingStrip types={['night.open', 'mission.assign']} />
          </div>
        )}
      </WithSnap>
    </AppShell>
  );
}

/**
 * D54 : fin prévue de la soirée et échéance du travail hors ligne, présentées séparément : la première ne ferme
 * rien (la clôture reste un acte du responsable) ; la seconde passe l'appareil en lecture seule, sans rien perdre.
 */
function PlannedEnd({ canEdit }: { canEdit: boolean }) {
  const svc = useService();
  const sync = useSync();
  const toast = useToast();
  const night = svc.snap?.night;
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  if (!night) return null;
  const until = sync.state?.offlineUntil ?? null;
  async function save() {
    if (!night || !HHMM.test(value)) return;
    setBusy(true);
    try {
      await svc.capture('night.planned_end', { nightId: night.id, plannedEnd: value });
      toast('pending', `Fin prévue à ${value} envoyée`);
      setOpen(false);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title="Fin de soirée"
      action={
        canEdit ? (
          <Button
            variant="ghost"
            icon="pencil"
            onClick={() => {
              setValue(night.plannedEndAt ? timeText(night.plannedEndAt) : '06:00');
              setOpen(true);
            }}
          >
            Modifier
          </Button>
        ) : undefined
      }
    >
      <div className="nx-stack nx-stack--sm" data-planned-end>
        <p>
          <strong>
            Fin prévue : {night.plannedEndAt ? timeText(night.plannedEndAt) : '06:00'}
          </strong>
          {' · '}la soirée reste ouverte tant qu’un responsable ne la clôture pas.
        </p>
        {until !== null && (
          <p className="nx-subtle">
            Travail hors ligne autorisé sur ce téléphone jusqu’à{' '}
            {timeText(new Date(until).toISOString())} (fin prévue + 8 h, prolongé à chaque connexion
            tant que la soirée continue).
          </p>
        )}
      </div>
      <ConfirmDialog
        open={open}
        icon="clock"
        title="Fin prévue de cette soirée"
        confirmLabel="Enregistrer"
        busy={busy}
        confirmDisabled={!HHMM.test(value)}
        onCancel={() => setOpen(false)}
        onConfirm={() => void save()}
      >
        <TextField
          label="Heure de fin prévue (HH:MM)"
          inputMode="numeric"
          value={value}
          onValue={setValue}
          placeholder="06:00"
        />
      </ConfirmDialog>
    </Card>
  );
}

/**
 * Accueil du patron et du gérant principal : l'essentiel de la soirée en un regard, puis ce qui demande
 * une décision. Mêmes montants que la synthèse (registre et position des lignes), jamais recalculés ici.
 */
function Essentials({ sup }: { sup: Supervision }) {
  const toReview = sup.transfersToReview + (sup.cashVarianceFg !== 0 ? 1 : 0);
  return (
    <Card className="nx-home__wide" title="L’essentiel de la soirée">
      <div className="nx-stats nx-stats--4">
        <Stat label="Ventes servies" value={fgText(sup.salesFg)} icon="cart" />
        <Stat
          label="Encaissé en caisse"
          value={fgText(sup.drawersFg)}
          icon="register"
          tone="positive"
        />
        <Stat
          label="Reste à encaisser"
          value={fgText(sup.servedDueFg)}
          icon="clock"
          tone={sup.servedDueFg > 0 ? 'pending' : undefined}
          hint="Sur les boissons servies"
        />
        <Stat
          label="Écart de remise"
          value={fgText(sup.cashVarianceFg)}
          icon="alert"
          tone={sup.cashVarianceFg !== 0 ? 'negative' : undefined}
          hint={
            sup.inTransitFg > 0
              ? `${fgText(sup.inTransitFg)} en transit, pas encore compté`
              : undefined
          }
        />
      </div>
      <p className="nx-subtle" style={{ marginTop: 12 }}>
        {count(sup.occupiedTables, 'table occupée', 'tables occupées')} ·{' '}
        {count(sup.openTabs, 'facture ouverte', 'factures ouvertes')} ·{' '}
        {count(sup.pendingLines, 'article en attente', 'articles en attente')} du comptoir
      </p>
      {toReview > 0 && (
        <Banner tone="pending" title="À examiner" icon="alert">
          {count(
            sup.transfersToReview,
            'remise d’argent avec écart',
            'remises d’argent avec écart',
          )}
          {sup.transfersPending > 0
            ? ` · ${count(sup.transfersPending, 'remise à compter', 'remises à compter')}`
            : ''}
        </Banner>
      )}
      <div className="nx-actions" style={{ marginTop: 16 }}>
        <Button block icon="grid" onClick={() => go('/supervision')}>
          Synthèse de la soirée
        </Button>
      </div>
    </Card>
  );
}
