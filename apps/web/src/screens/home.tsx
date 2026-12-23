// Coque de l'application (téléphone : navigation basse ; grand écran : barre latérale, maquettes 036, 057, 090),
// compte et sessions (057, 129, 170), espace plateforme.
import {
  Avatar,
  Badge,
  Banner,
  BottomNav,
  Button,
  Card,
  CodeField,
  ConfirmDialog,
  EmptyState,
  Icon,
  ListItem,
  Sidebar,
  Skeleton,
  StatusBadge,
  Tabs,
  TextField,
  useToast,
  type NavEntry,
} from '@noctis/ui';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ApiFailure, errorText } from '../lib/api.ts';
import { PLATFORM_LABEL } from '../lib/device.ts';
import { useOnline } from '../lib/online.ts';
import { go, useRoute } from '../lib/router.tsx';
import { useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import { ClubsCard, CreateClubCard } from './settings.tsx';
import { useMaintenance } from '../lib/maintenance.ts';
import { MaintenanceBanner, SubscriptionBanner } from './access.tsx';
import { ApprovalsBanner } from './approvals.tsx';
import { useInterventionsCount } from './interventions.tsx';
import { MaintenanceCard } from './platform-maintenance.tsx';
import { CategoriesCard, MarketsCard } from './platform-markets.tsx';
import { HeroBanner, TopBar } from './shell.tsx';
import { CatalogProposalsCard, CatalogSourcesCard, LibraryCard } from './platform-library.tsx';
import { count, firstName, greeting, plainName } from '../lib/text.ts';

type NavGroup = { title: string; items: NavEntry[] };

/**
 * Navigation selon le rôle (D47), groupée comme la planche Nuit Indigo 01 (Exploitation, Équipe, Autres) ;
 * seules les fonctions existantes y figurent. Téléphone : quatre entrées au pouce (planche 02).
 */
function navFor(role: string | null, till = false): { groups: NavGroup[]; phone: NavEntry[] } {
  const home: NavEntry = { href: '#/accueil', label: 'Accueil', icon: 'home' };
  const board: NavEntry = { href: '#/accueil', label: 'Tableau de bord', icon: 'home' };
  const orders: NavEntry = { href: '#/commandes', label: 'Commandes', icon: 'cart' };
  const money: NavEntry = { href: '#/argent', label: 'Argent', icon: 'wallet' };
  const counter: NavEntry = { href: '#/comptoir', label: 'Mon comptoir', icon: 'register' };
  const counterShort: NavEntry = { ...counter, label: 'Comptoir' };
  const sup: NavEntry = { href: '#/supervision', label: 'Supervision', icon: 'grid' };
  const synth: NavEntry = { ...sup, label: 'Synthèse' };
  const floor: NavEntry = { href: '#/salle', label: 'Espaces et tables', icon: 'table' };
  const floorShort: NavEntry = { ...floor, label: 'Salle' };
  // Planches 08 à 10 : stock du comptoir, relève et clôture provisoire.
  const stock: NavEntry = { href: '#/comptoir/stock', label: 'Stock', icon: 'box' };
  // Lot 3 · 3.2 et 3.3 : restes à la reprise, écarts, livraisons et registre des dommages.
  const deliveries: NavEntry = {
    href: '#/stock/livraisons',
    label: 'Contrôle du stock',
    icon: 'clipboard',
  };
  // D101 : répertoire des fournisseurs, factures et dettes.
  const suppliers: NavEntry = {
    href: '#/stock/fournisseurs',
    label: 'Fournisseurs',
    icon: 'building',
  };
  const handover: NavEntry = { href: '#/comptoir/releve', label: 'Relève', icon: 'userSwap' };
  const closing: NavEntry = { href: '#/cloture', label: 'Clôture', icon: 'checkCircle' };
  // D82 : soirées nécessitant une intervention (gérant principal, patron).
  const todo: NavEntry = { href: '#/interventions', label: 'À traiter', icon: 'alertCircle' };
  const settings: NavEntry = { href: '#/reglages', label: 'Réglages', icon: 'settings' };
  const team: NavEntry = { href: '#/equipe', label: 'Équipe', icon: 'users' };
  const sends: NavEntry = { href: '#/envois', label: 'Envois', icon: 'cloudUp' };
  const account: NavEntry = { href: '#/compte', label: 'Compte', icon: 'user' };
  const accords: NavEntry = { href: '#/accords', label: 'Accords', icon: 'shieldCheck' };
  const others = (extra: NavEntry[] = []): NavGroup => ({
    title: 'Autres',
    items: [...extra, sends, account],
  });
  switch (role) {
    case 'waiter':
      // S32 : le serveur désigné qui tient une caisse provisoire travaille aussi au comptoir.
      if (till)
        return {
          groups: [
            { title: 'Service', items: [home, orders, counter, money, floor] },
            { title: 'Caisse provisoire', items: [stock, handover] },
            others(),
          ],
          phone: [home, counterShort, orders, money, account],
        };
      return {
        groups: [{ title: 'Service', items: [home, orders, money, floor] }, others()],
        phone: [home, orders, money, account],
      };
    case 'manager':
      return {
        groups: [
          { title: 'Exploitation', items: [board, counter, stock, deliveries, suppliers, floor] },
          { title: 'Fin de service', items: [handover, closing] },
          { title: 'Équipe', items: [accords] },
          others([settings]),
        ],
        phone: [home, counterShort, floorShort, accords, account],
      };
    case 'head_manager':
      return {
        groups: [
          {
            title: 'Exploitation',
            items: [board, counter, stock, deliveries, suppliers, floor, sup],
          },
          { title: 'Fin de service', items: [handover, closing, todo] },
          { title: 'Équipe', items: [team, accords] },
          others([settings]),
        ],
        phone: [counterShort, sup, floorShort, accords, account],
      };
    case 'owner':
    case 'partner':
      return {
        groups: [
          {
            title: 'Exploitation',
            items: [board, synth, floor, deliveries, suppliers, closing, todo],
          },
          { title: 'Équipe', items: [team, accords] },
          others([settings]),
        ],
        phone: [home, synth, accords, account],
      };
    default:
      return { groups: [others()], phone: [home, sends, account] };
  }
}

export function AppShell({
  children,
  title,
  hero,
  rush = false,
  heroPhone = true,
}: {
  children: ReactNode;
  title: string;
  /** Bandeau d'ambiance (planches 01 et 02) ; un nœud = action principale à droite du bandeau. */
  hero?: ReactNode;
  /** Interrupteur du mode Rush dans la barre supérieure (comptoir). */
  rush?: boolean;
  /** Bandeau masqué sur téléphone : les commandes d'abord (comptoir). */
  heroPhone?: boolean;
}) {
  const s = useSession();
  const online = useOnline();
  const maintenance = useMaintenance().active !== null;
  const { path, dir } = useRoute();
  const sync = useSync();
  const current = `#${path}`;
  const waiting = sync.items.filter((o) => o.status === 'local' || o.status === 'sent').length;
  const name = s.me?.displayName ?? '';
  const svc = useService();
  const role = svc.snap?.me.role ?? sync.scope?.role ?? null;
  const deciding = (svc.snap?.approvals ?? []).filter(
    (a) => a.approverId === svc.snap?.me.memberId && a.status === 'pending',
  ).length;
  const todoCount = useInterventionsCount(
    !s.platform && (role === 'head_manager' || role === 'owner' || role === 'partner'),
  );
  const counted = (e: NavEntry) =>
    e.href === '#/interventions' && todoCount
      ? { ...e, count: todoCount }
      : e.href === '#/envois' && waiting
        ? { ...e, count: waiting }
        : e.href === '#/accords' && deciding
          ? { ...e, count: deciding }
          : e;
  const plan = navFor(s.platform ? null : role, svc.snap?.caps.counter === true);
  const platform: NavEntry[] = [
    { href: '#/plateforme', label: 'Établissements', icon: 'building' },
    { href: '#/plateforme/catalogue', label: 'Catalogue', icon: 'bottle' },
    { href: '#/plateforme/pays', label: 'Pays', icon: 'building' },
    { href: '#/plateforme/securite', label: 'Sécurité', icon: 'shield' },
    { href: '#/compte', label: 'Compte', icon: 'user' },
  ];
  const groups = s.platform
    ? [{ title: 'Plateforme', items: platform }]
    : plan.groups.map((g) => ({ ...g, items: g.items.map(counted) }));
  // Téléphone : libellés courts dans la barre du bas (cinq entrées sur 320 px).
  const SHORT: Record<string, string> = { '#/plateforme': 'Clubs' };
  const nav = s.platform
    ? platform.map((e) => ({ ...e, label: SHORT[e.href] ?? e.label }))
    : plan.phone.map(counted);
  return (
    <div className="nx-shell">
      <Sidebar
        groups={groups}
        current={current}
        footer={
          <button type="button" className="nx-sidebar__me" onClick={() => go('/compte')}>
            <Avatar name={plainName(name)} />
            <span className="nx-sidebar__who">
              <strong title={plainName(name)}>{plainName(name)}</strong>
              <span className="nx-subtle" title={s.roleLine()}>
                {s.roleLine()}
              </span>
            </span>
            <Icon name="chevronRight" />
          </button>
        }
      />
      <div className="nx-main">
        <TopBar title={s.platform ? 'Plateforme NOCTIS' : title} rush={rush} />
        <main className="nx-page nx-page--wide nx-screen" data-dir={dir} key={path}>
          {hero && !s.platform && (
            <HeroBanner action={hero === true ? undefined : hero} phone={heroPhone} />
          )}
          {hero && s.platform && (
            <HeroBanner
              eyebrow="Plateforme NOCTIS"
              title={title}
              state="Double authentification active"
            />
          )}
          {(s.offline || !online) && !maintenance && (
            <Banner tone="offline" title="Hors ligne" icon="cloudOff">
              Vos saisies restent sur ce téléphone et partiront au retour du réseau.
            </Banner>
          )}
          <MaintenanceBanner />
          {!s.platform && <SubscriptionBanner />}
          {!s.platform && <ApprovalsBanner />}
          {children}
        </main>
      </div>
      <BottomNav items={nav} current={current} />
    </div>
  );
}

export function useGuard() {
  const s = useSession();
  useEffect(() => {
    if (s.ready && !s.tokens)
      go(s.profiles.length ? '/deverrouiller' : '/connexion', { replace: true });
  }, [s.ready, s.tokens, s.profiles.length]);
  return s;
}

export function HomeScreen() {
  const s = useGuard();
  const sync = useSync();
  const waiting = sync.items.filter((o) => o.status === 'local' || o.status === 'sent').length;
  const review = sync.items.filter((o) => o.status === 'review').length;
  const online = useOnline();
  if (!s.me) return null;
  const first = firstName(s.me.displayName);
  return (
    <AppShell title="Accueil">
      <header className="nx-stack nx-stack--sm">
        <span className="nx-eyebrow">{s.roleLine() || 'Session hors ligne'}</span>
        <h1 className="nx-title">
          {greeting()} {first}
        </h1>
      </header>
      <div className="nx-grid">
        <Card title="Ma session" action={<Badge tone="confirmed">Active</Badge>}>
          <dl className="nx-kv">
            <dt>Type</dt>
            <dd>
              {s.tokens?.sessionKind === 'borrowed' ? 'Téléphone emprunté' : 'Téléphone personnel'}
            </dd>
            <dt>Protection</dt>
            <dd>{s.tokens?.sessionKind === 'borrowed' ? 'Fin avec la soirée' : 'Code PIN'}</dd>
          </dl>
          <Button
            variant="secondary"
            block
            icon="shield"
            style={{ marginTop: 16 }}
            onClick={() => go('/compte')}
          >
            Sessions et appareils
          </Button>
        </Card>
        <Card title="Envois">
          <ul className="nx-list">
            <li>
              <ListItem
                icon={<Icon name="cloudUp" />}
                title="Boîte d’envoi"
                subtitle={
                  sync.status === 'needs_pin'
                    ? 'PIN requis pour lire et envoyer vos saisies'
                    : waiting
                      ? `${count(waiting, 'saisie', 'saisies')} sur ce téléphone, en attente d’envoi`
                      : review
                        ? `${count(review, 'saisie', 'saisies')} à vérifier`
                        : 'Aucune saisie en attente'
                }
                end={
                  <StatusBadge status={waiting ? (online ? 'pending' : 'offline') : 'confirmed'} />
                }
                onClick={() => go('/envois')}
              />
            </li>
          </ul>
          <nav className="nx-quicklinks" aria-label="Envois et QR">
            <Button
              variant="ghost"
              icon="receipt"
              disabled={sync.status !== 'ready'}
              onClick={() => go('/memo')}
            >
              Mémo de soirée
            </Button>
            <Button variant="ghost" icon="qr" onClick={() => go('/qr/lire')}>
              Lire le QR d’un collègue
            </Button>
          </nav>
        </Card>
      </div>
    </AppShell>
  );
}

interface SessionsResponse {
  policy: { sessionDays: number; borrowedSessionMaxHours: number };
  sessions: {
    id: string;
    current: boolean;
    deviceId: string;
    thisDevice: boolean;
    platform: string | null;
    kind: 'personal' | 'borrowed';
    createdAt: string;
    lastUsedAt: string | null;
    expiresAt: string;
    endedAt: string | null;
    endReason?: string | null;
  }[];
  devices: {
    deviceId: string;
    thisDevice: boolean;
    platform: string | null;
    linkedAt: string;
    pinSet: boolean;
    pinLocked: boolean;
    revokedAt: string | null;
  }[];
}

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'Africa/Conakry',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(iso))
    : '—';

/** D38 : méthodes de récupération du compte ; l'adresse e-mail est vérifiée par un code. */
function RecoveryMethods() {
  const s = useGuard();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [challenge, setChallenge] = useState<{ challengeId: string; simulated: boolean } | null>(
    null,
  );
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const verified = s.me?.emailVerified === true;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const eErr = touched && !emailOk ? 'Adresse e-mail invalide.' : null;

  async function start(e: { preventDefault(): void }) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (!emailOk) return;
    setBusy(true);
    try {
      setChallenge(
        await s.call<{ challengeId: string; simulated: boolean }>('/me/email', {
          email: email.trim(),
        }),
      );
      setCode('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  async function verify() {
    if (!challenge || code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      await s.call('/me/email/verify', { challengeId: challenge.challengeId, code });
      await s.reloadMe();
      setChallenge(null);
      setEmail('');
      toast('confirmed', 'Adresse e-mail vérifiée');
    } catch (err) {
      const remaining =
        err instanceof ApiFailure ? (err.extra?.['remaining'] as number | undefined) : undefined;
      setError(
        remaining !== undefined
          ? `Code incorrect. ${String(remaining)} essai${remaining > 1 ? 's' : ''} restant${remaining > 1 ? 's' : ''}.`
          : errorText(err),
      );
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nx-stack">
      <p className="nx-subtle">
        En cas d’oubli du mot de passe, un code à usage unique (valable 5 minutes) vous est envoyé.
      </p>
      <ul className="nx-list">
        <li>
          <ListItem
            icon={<Icon name="phone" />}
            title="SMS au numéro du compte"
            subtitle="Toujours disponible"
            end={<Badge tone="confirmed">Actif</Badge>}
          />
        </li>
        <li>
          <ListItem
            icon={<Icon name="send" />}
            title="E-mail"
            subtitle={verified ? (s.me?.email ?? '') : 'Ajoutez une adresse et vérifiez-la'}
            end={
              verified ? (
                <Badge tone="confirmed" icon="check">
                  Vérifiée
                </Badge>
              ) : (
                <Badge tone="neutral">Non configurée</Badge>
              )
            }
          />
        </li>
        <li>
          <ListItem
            icon={<Icon name="users" />}
            title="Procédure assistée"
            subtitle="Le patron vérifie votre identité en personne et vous remet un lien"
          />
        </li>
      </ul>
      <Card title={verified ? 'Changer d’adresse e-mail' : 'Ajouter une adresse e-mail'}>
        {challenge ? (
          <div className="nx-stack">
            {challenge.simulated && (
              <Banner tone="info" title="Mode démonstration" icon="info">
                E-mail simulé : aucun message réel n’est envoyé.
              </Banner>
            )}
            <CodeField
              label="Code reçu par e-mail"
              value={code}
              onValue={setCode}
              error={error}
              hint="Valable 5 minutes, une seule utilisation"
            />
            <Button block busy={busy} disabled={code.length !== 6} onClick={() => void verify()}>
              Vérifier l’adresse
            </Button>
          </div>
        ) : (
          <form className="nx-stack" onSubmit={(e) => void start(e)} noValidate>
            <TextField
              label="Adresse e-mail"
              icon="send"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onValue={setEmail}
              error={eErr}
            />
            {error && (
              <Banner tone="error" title="Envoi impossible">
                {error}
              </Banner>
            )}
            <Button type="submit" block busy={busy} icon="send">
              Recevoir un code de vérification
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

export function AccountScreen() {
  const s = useGuard();
  const toast = useToast();
  const [data, setData] = useState<SessionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'sessions' | 'devices' | 'recovery'>('sessions');
  const [forget, setForget] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const sync = useSync();
  const waiting = sync.items.filter((o) => o.status === 'local' || o.status === 'sent').length;
  // Argent encore au nom de la personne (détenu ou en transit) : on l'avertit avant de partir.
  const position = useService().snap?.position;
  const money = (position?.heldFg ?? 0) + (position?.inTransitFg ?? 0);

  const load = () =>
    s
      .call<SessionsResponse>('/auth/sessions')
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiFailure && e.offline ? 'offline' : errorText(e)),
      );
  useEffect(() => {
    if (s.tokens && !s.offline) void load();
  }, [s.tokens?.accessToken]);

  async function doForget() {
    if (!forget) return;
    setBusy(true);
    try {
      await s.call(`/auth/devices/${forget}/forget`, {});
      toast('confirmed', 'Appareil oublié : sa session est fermée');
      setForget(null);
      await load();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Compte">
      <header className="nx-row nx-row--between nx-row--wrap">
        <div className="nx-row" style={{ gap: 16 }}>
          <Avatar name={(s.me?.displayName ?? '').replace(/\s*\(fictif\)/, '')} />
          <div>
            <h1 className="nx-h2">{s.me?.displayName}</h1>
            <p className="nx-subtle">{s.roleLine()}</p>
          </div>
        </div>
        <Button
          variant="danger"
          icon="logout"
          onClick={() => (waiting || money > 0 ? go('/avant-deconnexion') : setLeaving(true))}
        >
          Se déconnecter
        </Button>
      </header>
      <Tabs
        tabs={[
          { value: 'sessions', label: 'Sessions' },
          { value: 'devices', label: 'Appareils' },
          { value: 'recovery', label: 'Récupération' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'recovery' ? (
        s.offline ? (
          <EmptyState icon="cloudOff" title="Disponible avec Internet" />
        ) : (
          <RecoveryMethods />
        )
      ) : error === 'offline' ? (
        <EmptyState icon="cloudOff" title="Disponible avec Internet">
          La liste des sessions vient du serveur. Elle s’affichera au retour du réseau.
        </EmptyState>
      ) : error ? (
        <Banner
          tone="error"
          title="Chargement impossible"
          action={
            <Button variant="ghost" onClick={() => void load()}>
              Réessayer
            </Button>
          }
        >
          {error}
        </Banner>
      ) : !data ? (
        <div className="nx-stack">
          <Skeleton height={72} radius={14} />
          <Skeleton height={72} radius={14} />
          <Skeleton height={72} radius={14} />
        </div>
      ) : tab === 'sessions' ? (
        <>
          <p className="nx-subtle">
            Une seule session active par compte. Session personnelle : {data.policy.sessionDays}{' '}
            jours au plus ; téléphone emprunté : jusqu’à la fin de la soirée.
          </p>
          <ul className="nx-list">
            {data.sessions.map((x) => (
              <li key={x.id}>
                <ListItem
                  icon={<Icon name={x.platform === 'desktop' ? 'laptop' : 'smartphone'} />}
                  title={`${PLATFORM_LABEL[x.platform ?? 'other'] ?? 'Appareil'}${x.thisDevice ? ' · cet appareil' : ''}`}
                  subtitle={`${x.kind === 'borrowed' ? 'Emprunté · ' : ''}Ouverte le ${when(x.createdAt)}${x.endedAt ? ` · fermée le ${when(x.endedAt)}` : ''}`}
                  end={
                    x.current ? (
                      <Badge tone="confirmed">Session actuelle</Badge>
                    ) : x.endedAt ? (
                      <Badge tone="neutral" icon="x">
                        Fermée
                      </Badge>
                    ) : (
                      <Badge tone="pending">Active</Badge>
                    )
                  }
                  current={x.current}
                />
              </li>
            ))}
          </ul>
        </>
      ) : data.devices.length === 0 ? (
        <EmptyState icon="smartphone" title="Aucun appareil lié" />
      ) : (
        <ul className="nx-list">
          {data.devices.map((d) => (
            <li key={d.deviceId}>
              <ListItem
                icon={<Icon name={d.platform === 'desktop' ? 'laptop' : 'smartphone'} />}
                title={`${PLATFORM_LABEL[d.platform ?? 'other'] ?? 'Appareil'}${d.thisDevice ? ' · cet appareil' : ''}`}
                subtitle={`Lié le ${when(d.linkedAt)} · ${d.pinLocked ? 'PIN bloqué' : d.pinSet ? 'PIN configuré' : 'sans PIN'}`}
                end={
                  d.revokedAt ? (
                    <Badge tone="neutral">Oublié</Badge>
                  ) : d.thisDevice ? (
                    <Badge tone="confirmed">Ici</Badge>
                  ) : (
                    <Button variant="danger" onClick={() => setForget(d.deviceId)}>
                      Oublier
                    </Button>
                  )
                }
              />
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={forget !== null}
        tone="danger"
        icon="smartphone"
        title="Oublier cet appareil ?"
        confirmLabel="Oublier l’appareil"
        busy={busy}
        onConfirm={() => void doForget()}
        onCancel={() => setForget(null)}
      >
        Sa session sera fermée et son PIN effacé. Les saisies qu’il n’a pas encore envoyées restent
        sur lui et pourront encore partir : rien n’est supprimé.
      </ConfirmDialog>
      <ConfirmDialog
        open={leaving}
        tone="danger"
        icon="logout"
        title="Se déconnecter ?"
        confirmLabel="Se déconnecter"
        onConfirm={() => void s.logout()}
        onCancel={() => setLeaving(false)}
      >
        Aucune saisie n’attend d’envoi sur ce téléphone. La prochaine connexion exigera votre mot de
        passe.
      </ConfirmDialog>
    </AppShell>
  );
}

export function PlatformScreen() {
  const s = useGuard();
  const [policy, setPolicy] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (s.tokens?.scope === 'full')
      void s
        .call<{ current: Record<string, number> }>('/platform/security-policy')
        .then((r) => setPolicy(r.current))
        .catch((e: unknown) => setError(errorText(e)));
  }, [s.tokens?.accessToken]);
  const labels: Record<string, string> = {
    invitationHours: 'Validité d’une invitation (h)',
    sessionDays: 'Session personnelle (jours)',
    borrowedSessionMaxHours: 'Téléphone emprunté, plafond (h)',
    passwordMinLength: 'Mot de passe seul (caractères)',
    pinMaxFailures: 'Erreurs de PIN avant blocage',
    offlineMaxHours: 'Hors ligne sans soirée, depuis le dernier contact (h)',
    offlineAfterNightHours: 'Hors ligne après la fin de la soirée (h)',
    approvalCodeMinutes: 'Code d’accord (min)',
    confirmationMinutes: 'Confirmation liée à l’opération (min)',
  };
  // Planche 12 : une section par entrée du menu ; le menu suit la route réelle.
  const { path } = useRoute();
  const section =
    path === '/plateforme/catalogue'
      ? 'catalogue'
      : path === '/plateforme/securite'
        ? 'securite'
        : path === '/plateforme/pays'
          ? 'pays'
          : 'clubs';
  const title = {
    clubs: 'Établissements',
    catalogue: 'Catalogue central',
    pays: 'Configuration par pays',
    securite: 'Sécurité',
  }[section];
  return (
    <AppShell title={title} hero={section === 'clubs'}>
      {!policy && !error && (
        <div className="nx-stack">
          <Skeleton />
          <Skeleton />
        </div>
      )}
      {error && (
        <Banner tone="error" title="Lecture impossible">
          {error}
        </Banner>
      )}
      {policy && section === 'clubs' && (
        <>
          <ClubsCard />
          <CreateClubCard />
        </>
      )}
      {policy && section === 'catalogue' && (
        <>
          <LibraryCard />
          <CategoriesCard />
          <CatalogProposalsCard />
          <CatalogSourcesCard />
        </>
      )}
      {policy && section === 'pays' && <MarketsCard />}
      {policy && section === 'securite' && (
        <>
          <Card
            title="Paramètres de sécurité en vigueur (D35)"
            action={<Badge tone="confirmed">Confirmé</Badge>}
          >
            <dl className="nx-kv">
              {Object.entries(labels).map(([k, l]) => (
                <Fragment key={k}>
                  <dt>{l}</dt>
                  <dd className="nx-num">{policy[k] ?? '—'}</dd>
                </Fragment>
              ))}
            </dl>
          </Card>
          <MaintenanceCard />
        </>
      )}
    </AppShell>
  );
}
