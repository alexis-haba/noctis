// Coque de l'application (téléphone : navigation basse ; grand écran : barre latérale, maquettes 036, 057, 090),
// compte et sessions (057, 129, 170), espace plateforme, catalogue de composants.
import {
  Amount,
  Avatar,
  Badge,
  Banner,
  BottomNav,
  Button,
  Card,
  Checkbox,
  CodeField,
  ConfirmDialog,
  ConnectionPill,
  EmptyState,
  Icon,
  ICON_NAMES,
  ListItem,
  Logo,
  PasswordField,
  PasswordMeter,
  countryName,
  PhoneField,
  PinPad,
  Segmented,
  SendSteps,
  Sidebar,
  Skeleton,
  StatusBadge,
  Tabs,
  TextField,
  useToast,
  type NavEntry,
} from '@noctis/ui';
import { checkPhone, phoneMessage, type PhoneValue } from '@noctis/domain';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ApiFailure, errorText } from '../lib/api.ts';
import { PLATFORM_LABEL } from '../lib/device.ts';
import { useOnline } from '../lib/online.ts';
import { go, useRoute } from '../lib/router.tsx';
import { useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import { firstName, greeting, plainName } from '../lib/text.ts';

/** Navigation selon le rôle (D47) : téléphone du serveur, comptoir du gérant, supervision du patron. */
function navFor(role: string | null): { service: NavEntry[]; phone: NavEntry[] } {
  const home: NavEntry = { href: '#/accueil', label: 'Accueil', icon: 'home' };
  const orders: NavEntry = { href: '#/commandes', label: 'Commandes', icon: 'cart' };
  const money: NavEntry = { href: '#/argent', label: 'Argent', icon: 'wallet' };
  const counter: NavEntry = { href: '#/comptoir', label: 'Comptoir', icon: 'register' };
  const sup: NavEntry = { href: '#/supervision', label: 'Supervision', icon: 'grid' };
  const floor: NavEntry = { href: '#/salle', label: 'Salle', icon: 'table' };
  const sends: NavEntry = { href: '#/envois', label: 'Envois', icon: 'cloudUp' };
  const account: NavEntry = { href: '#/compte', label: 'Compte', icon: 'user' };
  switch (role) {
    case 'waiter':
      return {
        service: [home, orders, money, floor],
        phone: [home, orders, money, sends, account],
      };
    case 'manager':
      return { service: [home, counter, floor], phone: [home, counter, floor, sends, account] };
    case 'head_manager':
      return {
        service: [home, counter, sup, floor],
        phone: [counter, sup, floor, sends, account],
      };
    case 'owner':
    case 'partner':
      return { service: [home, sup, floor], phone: [home, sup, floor, sends, account] };
    default:
      return { service: [home], phone: [home, sends, account] };
  }
}

export function AppShell({ children, title }: { children: ReactNode; title: string }) {
  const s = useSession();
  const online = useOnline();
  const { path, dir } = useRoute();
  const sync = useSync();
  const current = `#${path}`;
  const waiting = sync.items.filter((o) => o.status === 'local' || o.status === 'sent').length;
  const name = s.me?.displayName ?? '';
  const svc = useService();
  const role = svc.snap?.me.role ?? sync.scope?.role ?? null;
  const counted = (e: NavEntry) =>
    e.href === '#/envois' && waiting ? { ...e, count: waiting } : e;
  const plan = navFor(s.platform ? null : role);
  const tools: NavEntry[] = (
    [
      { href: '#/envois', label: 'Envois', icon: 'cloudUp' },
      { href: '#/compte', label: 'Compte', icon: 'user' },
      // Catalogue des composants : réservé aux développeurs (absent de l'application construite).
      ...(import.meta.env.DEV
        ? [{ href: '#/catalogue', label: 'Composants', icon: 'palette' } as const]
        : []),
    ] satisfies NavEntry[]
  ).map(counted);
  const platform: NavEntry[] = [
    { href: '#/plateforme', label: 'Plateforme', icon: 'shield' },
    { href: '#/compte', label: 'Compte', icon: 'user' },
  ];
  const groups = s.platform
    ? [{ title: 'Plateforme', items: platform }]
    : [
        { title: sync.scope?.clubName ?? 'Service', items: plan.service },
        { title: 'Espace', items: tools },
      ];
  const nav = s.platform ? platform : plan.phone.map(counted);
  return (
    <div className="nx-shell">
      <Sidebar
        groups={groups}
        current={current}
        footer={
          <div className="nx-row" style={{ gap: 12 }}>
            <Avatar name={plainName(name)} />
            <div className="nx-sidebar__who">
              <strong>{plainName(name)}</strong>
              <span className="nx-subtle">{s.roleLine()}</span>
            </div>
          </div>
        }
      />
      <div className="nx-main">
        <header className="nx-topbar">
          <span className="nx-row" style={{ gap: 14 }}>
            <span className="nx-hide-desktop">
              <Logo size={16} variant="mark" />
            </span>
            <strong className="nx-h2">{title}</strong>
          </span>
          <span className="nx-row" style={{ gap: 14 }}>
            {s.tokens?.sessionKind === 'borrowed' && (
              <Badge tone="violet" icon="smartphone">
                Emprunté
              </Badge>
            )}
            <ConnectionPill online={online && !s.offline} />
          </span>
        </header>
        <main className="nx-page nx-page--wide nx-screen" data-dir={dir} key={path}>
          {(s.offline || !online) && (
            <Banner tone="offline" title="Hors ligne" icon="cloudOff">
              Vos saisies restent sur ce téléphone et partiront au retour du réseau.
            </Banner>
          )}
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
                      ? `${String(waiting)} saisie${waiting > 1 ? 's' : ''} sur ce téléphone, en attente d’envoi`
                      : review
                        ? `${String(review)} saisie${review > 1 ? 's' : ''} à vérifier`
                        : 'Aucune saisie en attente'
                }
                end={
                  <StatusBadge status={waiting ? (online ? 'pending' : 'offline') : 'confirmed'} />
                }
                onClick={() => go('/envois')}
              />
            </li>
          </ul>
          <div className="nx-stack" style={{ marginTop: 16 }}>
            <Button
              block
              icon="receipt"
              disabled={sync.status !== 'ready'}
              onClick={() => go('/memo')}
            >
              Mémo de soirée
            </Button>
            <Button variant="secondary" block icon="qr" onClick={() => go('/qr/lire')}>
              Lire le QR d’un collègue
            </Button>
          </div>
        </Card>
      </div>
      <EmptyState icon="sparkle" title="Les écrans de service arrivent avec le Lot 1">
        Commandes, tables et comptoirs s’appuieront sur ces mêmes composants.
      </EmptyState>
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
    approvalCodeMinutes: 'Code d’accord (min)',
    confirmationMinutes: 'Confirmation liée à l’opération (min)',
  };
  return (
    <AppShell title="Plateforme">
      <header className="nx-stack nx-stack--sm">
        <span className="nx-eyebrow">Super Admin · double authentification active</span>
        <h1 className="nx-title">Espace plateforme</h1>
      </header>
      <Card
        title="Paramètres de sécurité en vigueur (D35)"
        action={<Badge tone="confirmed">Confirmé</Badge>}
      >
        {error ? (
          <Banner tone="error" title="Lecture impossible">
            {error}
          </Banner>
        ) : !policy ? (
          <div className="nx-stack">
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </div>
        ) : (
          <dl className="nx-kv">
            {Object.entries(labels).map(([k, l]) => (
              <Fragment key={k}>
                <dt>{l}</dt>
                <dd className="nx-num">{policy[k] ?? '—'}</dd>
              </Fragment>
            ))}
          </dl>
        )}
      </Card>
    </AppShell>
  );
}

/** Catalogue vivant du design system : chaque composant, chaque état. */
export function CatalogueScreen() {
  const s = useSession();
  const toast = useToast();
  const [seg, setSeg] = useState<'all' | 'open' | 'done'>('all');
  const [check, setCheck] = useState(true);
  const [pw, setPw] = useState('nuit-de-conakry');
  const [phone, setPhone] = useState<PhoneValue>({ country: 'GN', national: '62' });
  const [code, setCode] = useState('482');
  const [dialog, setDialog] = useState(false);
  const body = (
    <>
      <header className="nx-stack nx-stack--sm">
        <span className="nx-eyebrow">Design system · étape 0.11</span>
        <h1 className="nx-title">Composants NOCTIS</h1>
        <p className="nx-lead">
          Jetons G2, logo D6, Manrope. Chaque état porte une icône et un texte.
        </p>
      </header>
      <Card title="Identité">
        <div className="nx-row nx-row--wrap" style={{ gap: 32 }}>
          <Logo variant="stacked" size={16} />
          <Logo size={22} />
          <Logo variant="mark" size={28} />
          <img
            src="/icon-192.png"
            width={72}
            height={72}
            alt="Icône de l’application"
            style={{ borderRadius: 16 }}
          />
        </div>
        <div
          className="nx-grid"
          style={{ marginTop: 20, gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}
        >
          {[
            ['Minuit', '#0F0B26'],
            ['Fond', '#0B0719'],
            ['Carte', '#141029'],
            ['Violet', '#9747FC'],
            ['Menthe', '#81F7BB'],
            ['Ambre', '#FD9F3C'],
            ['Corail', '#FE605F'],
          ].map(([n, c]) => (
            <div key={n} className="nx-swatch">
              <span className="nx-swatch__chip" style={{ background: c }} />
              <strong>{n}</strong>
              <span className="nx-subtle nx-num">{c}</span>
            </div>
          ))}
        </div>
      </Card>
      <div className="nx-grid">
        <Card title="Boutons">
          <div className="nx-stack">
            <Button block size="lg" iconEnd="arrowRight">
              Principal
            </Button>
            <Button block variant="secondary" icon="refresh">
              Secondaire
            </Button>
            <Button block busy>
              Chargement
            </Button>
            <Button block variant="danger" icon="logout">
              Action sensible
            </Button>
            <Button block variant="ghost" onClick={() => setDialog(true)}>
              Ouvrir une confirmation
            </Button>
          </div>
        </Card>
        <Card title="États">
          <div className="nx-stack">
            <div className="nx-row nx-row--wrap">
              <StatusBadge status="confirmed" />
              <StatusBadge status="pending" />
              <StatusBadge status="offline" />
            </div>
            <SendSteps step="local" />
            <SendSteps step="sent" />
            <SendSteps step="received" />
            <SendSteps step="review" />
            <div className="nx-row nx-row--between">
              <Amount value={1_250_000} tone="positive" size="lg" />
              <Amount value={45_000} tone="pending" />
            </div>
            <div className="nx-row nx-row--wrap">
              <Button
                variant="secondary"
                onClick={() => toast('confirmed', 'Commande confirmée par le serveur')}
              >
                Toast confirmé
              </Button>
              <Button
                variant="secondary"
                onClick={() => toast('pending', 'Sur ce téléphone, en attente d’envoi')}
              >
                Toast en attente
              </Button>
            </div>
          </div>
        </Card>
        <Card title="Champs">
          <div className="nx-stack">
            <PhoneField
              value={phone}
              onValue={setPhone}
              error={phoneMessage(checkPhone(phone), countryName(phone.country))}
            />
            <PasswordField label="Mot de passe" value={pw} onValue={setPw} />
            <PasswordMeter value={pw} min={15} />
            <TextField label="Note" placeholder="Saisie libre" hint="Aide contextuelle" />
            <CodeField label="Code à 6 chiffres" value={code} onValue={setCode} />
            <Checkbox
              checked={check}
              onChange={setCheck}
              label="Téléphone emprunté"
              description="Ne pas mémoriser ce compte"
            />
            <Segmented
              label="Filtre"
              value={seg}
              onChange={setSeg}
              options={[
                { value: 'all', label: 'Toutes' },
                { value: 'open', label: 'En cours' },
                { value: 'done', label: 'Réglées' },
              ]}
            />
          </div>
        </Card>
        <Card title="Pavé PIN">
          <PinPad onComplete={(p) => toast('info', `PIN saisi : ${'•'.repeat(p.length)}`)} />
        </Card>
        <Card title="Bandeaux, listes, vides">
          <div className="nx-stack">
            <Banner tone="offline" title="Hors ligne">
              Vos saisies restent sur ce téléphone.
            </Banner>
            <Banner tone="pending" title="2 commandes en attente">
              Elles partiront au retour du réseau.
            </Banner>
            <Banner tone="confirmed" title="Tout est envoyé" />
            <ListItem
              icon={<Icon name="receipt" />}
              title="N° 184 · VIP 03"
              subtitle="Awa · 3 articles"
              end={<Amount value={85_000} />}
            />
            <Skeleton height={56} radius={14} />
            <EmptyState icon="receipt" title="Aucune commande">
              Les commandes de la soirée apparaîtront ici.
            </EmptyState>
          </div>
        </Card>
        <Card title={`Icônes (${String(ICON_NAMES.length)})`}>
          <div className="nx-row nx-row--wrap" style={{ gap: 14 }}>
            {ICON_NAMES.map((n) => (
              <span key={n} title={n} className="nx-muted">
                <Icon name={n} size={26} />
              </span>
            ))}
          </div>
        </Card>
      </div>
      <ConfirmDialog
        open={dialog}
        title="Confirmer l’action ?"
        icon="shieldCheck"
        confirmLabel="Confirmer"
        onConfirm={() => {
          setDialog(false);
          toast('confirmed', 'Action confirmée');
        }}
        onCancel={() => setDialog(false)}
      >
        Une confirmation rappelle toujours l’effet exact de l’action.
      </ConfirmDialog>
    </>
  );
  return s.tokens ? (
    <AppShell title="Composants">{body}</AppShell>
  ) : (
    <main className="nx-page nx-page--wide nx-screen">{body}</main>
  );
}
