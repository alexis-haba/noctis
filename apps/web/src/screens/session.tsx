// Après la connexion : téléphone emprunté (maquettes 128, 169), session remplacée (128), choix du club,
// et confirmation « Remplacer la session » avant de fermer l'autre session (D39, maquette 169).
import {
  Badge,
  Banner,
  Button,
  Card,
  formatDuration,
  Icon,
  ListItem,
  Skeleton,
  useCountdown,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useState } from 'react';
import { ApiFailure, errorText } from '../lib/api.ts';
import { PLATFORM_LABEL, ROLE_LABEL } from '../lib/device.ts';
import { useOnline } from '../lib/online.ts';
import { outbox } from '../lib/outbox.ts';
import { go } from '../lib/router.tsx';
import { useSession, vault } from '../lib/session.tsx';
import { refreshMaintenance } from '../lib/maintenance.ts';
import { isSuspended, primeClubInfo, subscriptionSeen, type ClubInfo } from './access.tsx';
import { AuthLayout, SessionNote } from './layout.tsx';

/** Aiguillage : PIN à créer, club à choisir, plateforme ou accueil. */
export function AfterLogin() {
  const s = useSession();
  useEffect(() => {
    void (async () => {
      const to = (p: string) => {
        go(p, { replace: true });
      };
      if (!s.tokens || !s.me) {
        to('/connexion');
        return;
      }
      if (s.tokens.scope === 'mfa_setup') {
        to('/2fa/configurer');
        return;
      }
      if (s.platform) {
        to('/plateforme');
        return;
      }
      if (s.tokens.sessionKind === 'personal') {
        const rec = await vault.get(s.me.accountId);
        if (!rec || rec.lockedAt) {
          to('/pin/creer');
          return;
        }
      }
      // D64 : maintenance en cours → écran dédié (jamais « hors ligne ») ; le service reprend à la fin.
      if ((await refreshMaintenance()).active) {
        to('/maintenance');
        return;
      }
      const active = s.me.clubs.filter((c) => c.status === 'active' && c.role);
      // D63 : plus aucun établissement actif (accès suspendu ou retiré).
      if (active.length === 0 && s.me.clubs.length > 0) {
        to('/acces-refuse?raison=membre');
        return;
      }
      if (!s.me.activeClubId && active.length === 1 && active[0])
        await s.selectClub(active[0].clubId);
      const clubId = s.me.activeClubId ?? (active.length === 1 ? active[0]?.clubId : null);
      if (!clubId) {
        to('/club');
        return;
      }
      // D62, D63 : phase de consultation → écran « Abonnement expiré », une fois par session.
      if (!subscriptionSeen()) {
        const info = await s.call<ClubInfo>('/club').catch(() => null);
        if (info) primeClubInfo(info);
        if (info && isSuspended(info.phase)) {
          to('/abonnement');
          return;
        }
      }
      to('/accueil');
    })();
  }, []);
  return (
    <AuthLayout hero="compact">
      <div className="nx-stack" aria-busy="true">
        <Skeleton height={34} width="70%" />
        <Skeleton height={18} width="90%" />
        <Skeleton height={72} radius={14} />
        <Skeleton height={72} radius={14} />
      </div>
    </AuthLayout>
  );
}

export function BorrowedScreen() {
  const s = useSession();
  useEffect(() => {
    if (s.ready && !s.tokens) go('/connexion', { replace: true });
  }, [s.ready, s.tokens]);
  if (!s.me) return null;
  const name = s.me.displayName;
  return (
    <AuthLayout hero="compact">
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Téléphone emprunté</h1>
      </header>
      <div className="nx-hero-icon nx-pop">
        <Icon name="smartphone" />
      </div>
      <p className="nx-row" style={{ justifyContent: 'center', gap: 10 }}>
        <Icon name="user" className="nx-muted" />
        <strong>{name}</strong>
      </p>
      <Card accent>
        <div className="nx-row nx-row--between">
          <h2 className="nx-h2">Mode temporaire</h2>
          <Badge tone="violet" icon="clock">
            Activé
          </Badge>
        </div>
        <ul className="nx-list" style={{ marginTop: 14 }}>
          {[
            'Le mot de passe n’est pas enregistré sur ce téléphone.',
            'Pas de code PIN : ce téléphone n’est pas le vôtre.',
            'La session se ferme d’elle-même à la fin de la soirée.',
          ].map((t) => (
            <li key={t} className="nx-row" style={{ alignItems: 'flex-start', gap: 12 }}>
              <Icon name="check" style={{ color: 'var(--nx-mint)', flex: 'none' }} />
              <span className="nx-muted">{t}</span>
            </li>
          ))}
        </ul>
      </Card>
      {s.replacedOtherDevice && (
        <Banner tone="pending" title="Session fermée sur votre autre appareil" icon="swap">
          Une seule session active par compte : votre téléphone habituel devra se reconnecter.
        </Banner>
      )}
      <div className="nx-stack">
        <Button
          size="lg"
          block
          iconEnd="arrowRight"
          onClick={() => go('/apres-connexion', { replace: true })}
        >
          Continuer
        </Button>
        <Button variant="secondary" block icon="logout" onClick={() => void s.logout()}>
          Se déconnecter
        </Button>
      </div>
    </AuthLayout>
  );
}

export function ReplacedScreen() {
  const online = useOnline();
  const s = useSession();
  // Saisies du compte restées sur ce téléphone (comptage sans clé : elles restent chiffrées, D21).
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    void outbox.unconfirmed(s.lastAccountId ? { accountId: s.lastAccountId } : {}).then(setPending);
  }, [s.lastAccountId]);
  return (
    <AuthLayout hero="compact" foot={<SessionNote />}>
      <div className="nx-hero-icon nx-pop" data-tone="pending">
        <Icon name="userSwap" />
      </div>
      <header className="nx-stack nx-stack--sm nx-center">
        <h1 className="nx-title">Session remplacée</h1>
        <p className="nx-lead">
          Votre compte vient d’être ouvert sur un autre appareil. Une seule session active par
          compte : celle de ce téléphone a été fermée.
        </p>
      </header>
      <Card>
        <ListItem
          icon={<Icon name="smartphone" />}
          title="Ce téléphone"
          subtitle={
            pending
              ? `${String(pending)} saisie${pending > 1 ? 's' : ''} en attente, conservée${pending > 1 ? 's' : ''} ici : elle${pending > 1 ? 's' : ''} partir${pending > 1 ? 'ont' : 'a'} à votre reconnexion.`
              : 'Aucune saisie en attente : rien n’est perdu.'
          }
          end={
            pending ? (
              <Badge tone="pending">En attente</Badge>
            ) : (
              <Badge tone="confirmed">À jour</Badge>
            )
          }
        />
      </Card>
      <Banner tone="info" title="Ce n’était pas vous ?">
        Reconnectez-vous ici puis changez votre mot de passe, et prévenez votre gérant principal.
      </Banner>
      <div className="nx-stack">
        <Button
          size="lg"
          block
          icon="user"
          disabled={!online}
          onClick={() => go('/connexion', { replace: true })}
        >
          Me reconnecter ici
        </Button>
        {!online && <p className="nx-subtle nx-center">La reconnexion exige Internet.</p>}
      </div>
    </AuthLayout>
  );
}

export function ClubScreen() {
  const s = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (s.ready && !s.tokens) go('/connexion', { replace: true });
  }, [s.ready, s.tokens]);
  const clubs = s.me?.clubs.filter((c) => c.status === 'active' && c.role) ?? [];
  async function pick(id: string, name: string) {
    setBusy(id);
    setError(null);
    try {
      await s.selectClub(id);
      toast('confirmed', `Établissement : ${name}`);
      go('/accueil', { replace: true });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  return (
    <AuthLayout hero="compact">
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Choisir l’établissement</h1>
        <p className="nx-lead">
          Vous travaillez dans plusieurs établissements. Où êtes-vous ce soir ?
        </p>
      </header>
      {error && (
        <Banner tone="error" title="Choix impossible">
          {error}
        </Banner>
      )}
      <ul className="nx-list">
        {clubs.map((c) => (
          <li key={c.clubId}>
            <ListItem
              icon={<Icon name="building" />}
              title={c.clubName}
              subtitle={ROLE_LABEL[c.role ?? ''] ?? ''}
              end={
                busy === c.clubId ? <span className="nx-spinner" /> : <Icon name="chevronRight" />
              }
              onClick={() => void pick(c.clubId, c.clubName)}
            />
          </li>
        ))}
      </ul>
    </AuthLayout>
  );
}

const hour = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(iso))
    .replace(':', ' h ');

/**
 * D39 (maquette 169) : identifiants vérifiés, une session est active sur un autre appareil. Rien n'est fermé
 * avant « Remplacer la session » ; « Annuler » laisse l'autre appareil intact.
 */
export function ReplaceSessionScreen() {
  const s = useSession();
  const p = s.pendingReplace;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const seconds = useMemo(
    () => (p ? Math.max(0, Math.round((Date.parse(p.expiresAt) - Date.now()) / 1000)) : null),
    [p],
  );
  const left = useCountdown(seconds);
  useEffect(() => {
    if (!p) go('/connexion', { replace: true });
  }, [p]);
  useEffect(() => {
    if (p && seconds !== null && left === 0) setExpired(true);
  }, [left, p, seconds]);
  if (!p) return null;

  async function replace() {
    setBusy(true);
    setError(null);
    try {
      const t = await s.confirmReplace();
      if (t.scope === 'mfa_setup') go('/2fa/configurer', { replace: true });
      else if (t.sessionKind === 'borrowed') go('/telephone-emprunte', { replace: true });
      else if (p?.isPlatform) go('/plateforme', { replace: true });
      else go('/apres-connexion', { replace: true });
    } catch (e) {
      if (e instanceof ApiFailure && e.code === 'LOGIN_TICKET_INVALID') setExpired(true);
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function cancel() {
    s.cancelReplace();
    go('/connexion', { replace: true });
  }
  const other = p.otherSession;
  const device = PLATFORM_LABEL[other.platform] ?? 'Appareil';
  return (
    <AuthLayout back="/connexion" foot={<SessionNote />} hero="none">
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">{p.borrowed ? 'Téléphone emprunté' : 'Remplacer la session ?'}</h1>
      </header>
      <div className="nx-hero-icon nx-pop">
        <Icon name="smartphone" />
      </div>
      <p className="nx-row" style={{ justifyContent: 'center', gap: 10 }}>
        <Icon name="user" className="nx-muted" />
        <strong>{p.displayName.replace(/\s*\(fictif\)/, '')}</strong>
      </p>
      {p.borrowed && (
        <Card>
          <div className="nx-row nx-row--between">
            <h2 className="nx-h2">Mode temporaire</h2>
            <Badge tone="violet" icon="check">
              Activé
            </Badge>
          </div>
          <p className="nx-muted" style={{ marginTop: 8 }}>
            Le mot de passe ne sera pas enregistré.
          </p>
        </Card>
      )}
      <Card title="Session active ailleurs">
        <ListItem
          icon={<Icon name={other.platform === 'desktop' ? 'laptop' : 'smartphone'} />}
          title={other.kind === 'borrowed' ? `${device} (emprunté)` : device}
          subtitle={`Dernière activité à ${hour(other.lastUsedAt)}`}
        />
      </Card>
      <Banner tone="pending" title="Une seule session autorisée" icon="alert">
        Continuer déconnectera l’autre appareil. Ses saisies en attente y restent et repartiront dès
        sa reconnexion.
      </Banner>
      {error && (
        <Banner tone="error" title="Remplacement impossible">
          {error}
        </Banner>
      )}
      {expired ? (
        <div className="nx-stack">
          <Banner tone="info" title="Demande expirée">
            Rien n’a été changé. Reconnectez-vous pour recommencer.
          </Banner>
          <Button size="lg" block icon="user" onClick={cancel}>
            Revenir à la connexion
          </Button>
        </div>
      ) : (
        <div className="nx-stack">
          <Button size="lg" block icon="swap" busy={busy} onClick={() => void replace()}>
            Remplacer la session
          </Button>
          <Button variant="ghost" block onClick={cancel} disabled={busy}>
            Annuler
          </Button>
          <p className="nx-subtle nx-center" aria-live="polite">
            Cette demande expire dans {formatDuration(left)}.
          </p>
        </div>
      )}
    </AuthLayout>
  );
}
