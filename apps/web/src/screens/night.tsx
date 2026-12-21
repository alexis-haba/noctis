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
  ConfirmDialog,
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
import { ShareRequests } from './share.tsx';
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
  const first = firstName(s.me?.displayName ?? '');
  return (
    <AppShell title="Accueil">
      <PageHead
        eyebrow={`${sync.scope?.clubName ?? ''} · ${ROLE_LABEL[svc.snap?.me.role ?? ''] ?? s.roleLine()}`}
        title={`${greeting()} ${first}`}
      />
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
  const n = snap.night;
  const mineTabs = snap.tabs.filter((t) => t.holderId === snap.me.memberId && t.status === 'open');
  const designated = snap.me.missions.includes('opening');
  return (
    <div className="nx-home">
      {/* D41 (étape 1.9) : consignes de la soirée, prioritaires en tête, dès l'ouverture du service. */}
      <NightInstructions className="nx-home__wide" />
      {(n || designated || snap.caps.openNight || role === 'owner') && (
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
          <Card title="Service">
            <div className="nx-actions">
              <Button block size="lg" icon="cart" onClick={() => go('/commande')}>
                Nouvelle commande
              </Button>
              <Button variant="secondary" block icon="receipt" onClick={() => go('/commandes')}>
                {count(mineTabs.length, 'facture ouverte', 'factures ouvertes', 'Mes factures')}
              </Button>
            </div>
          </Card>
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

      {n && (role === 'manager' || role === 'head_manager') && <CounterEntry />}

      {n && snap.caps.supervise && (
        <Card title="Supervision">
          <div className="nx-stats">
            <Stat label="Ventes" value={fgText(snap.supervision?.salesFg ?? 0)} icon="cart" />
            <Stat
              label="Encaissé en caisse"
              value={fgText(snap.supervision?.drawersFg ?? 0)}
              icon="register"
              tone="positive"
            />
          </div>
          <div className="nx-actions" style={{ marginTop: 16 }}>
            <Button variant="secondary" block icon="grid" onClick={() => go('/supervision')}>
              Suivi de la soirée
            </Button>
          </div>
        </Card>
      )}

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
  const free = snap.counters.filter((c) => !c.shift);
  const waiting = svc.pending.some((o) => o.type === 'shift.open');
  async function open(counterId: string) {
    setBusy(true);
    try {
      await svc.capture('shift.open', {
        shiftId: uuidv7(),
        nightId: night.id,
        counterId,
        holderMemberId: snap?.me.memberId ?? '',
        kind: 'regular',
      });
      toast('pending', 'Ouverture de caisse envoyée');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Ouvrir ma caisse" action={<Badge tone="pending">À faire</Badge>}>
      <div className="nx-stack">
        <p className="nx-muted">
          La soirée est ouverte. Ouvrez votre caisse pour recevoir les commandes et encaisser.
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
                disabled={waiting || !snap.caps.openShift}
                onClick={() => void open(c.id)}
              >
                Ouvrir ma caisse · {c.name}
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
            {snap?.night ? (
              <>
                <Banner tone="confirmed" title="Soirée déjà ouverte">
                  {plainName(snap.night.openedByName)} l’a ouverte à {timeText(snap.night.openedAt)}
                  .
                </Banner>
                <PlannedEnd
                  canEdit={['owner', 'partner', 'head_manager', 'manager'].includes(
                    snap.me.role ?? '',
                  )}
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
            {!snap?.night && canDesignate && (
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
            {!snap?.night && who === 'designate' && canDesignate ? (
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
              !snap?.night && (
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
