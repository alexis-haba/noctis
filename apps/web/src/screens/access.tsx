// Écrans d'accès Nuit Indigo 14–16 : abonnement expiré (D62, D63), maintenance (D64), accès refusé (D63).
// Aucune règle nouvelle : le serveur décide (phase D4, droits, maintenance) ; l'interface explique et oriente.
import { Badge, Banner, Button, ConfirmDialog, Icon, ListItem, Skeleton } from '@noctis/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { ROLE_LABEL } from '../lib/device.ts';
import {
  whenText,
  refreshMaintenance,
  useMaintenance,
  type MaintenanceState,
} from '../lib/maintenance.ts';
import { outbox } from '../lib/outbox.ts';
import { go, useRoute } from '../lib/router.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { AuthLayout } from './layout.tsx';

/** Abonnement de l'établissement actif, tel que le serveur le renvoie (GET /club). */
export interface ClubInfo {
  clubId: string;
  name?: string;
  plan?: string;
  phase?: string;
  phaseEndsAt?: string | null;
  me: { memberId: string; role: string | null };
}

const SUSPENDED = new Set(['read_only', 'archived']);
export const isSuspended = (phase: string | undefined) =>
  phase !== undefined && SUSPENDED.has(phase);

// Lecture partagée par l'en-tête et les écrans : une requête toutes les 5 minutes au plus par club.
const infoCache = new Map<string, { at: number; info: ClubInfo }>();

/** Lecture fraîche faite ailleurs (après connexion) : elle remplace la copie en mémoire. */
export function primeClubInfo(info: ClubInfo): void {
  infoCache.set(info.clubId, { at: Date.now(), info });
}

export function useClubInfo(): ClubInfo | null {
  const s = useSession();
  const clubId = s.me?.activeClubId ?? null;
  const cached = clubId ? (infoCache.get(clubId)?.info ?? null) : null;
  const [info, setInfo] = useState<ClubInfo | null>(cached);
  useEffect(() => {
    if (!clubId || !s.tokens || s.platform) return;
    const hit = infoCache.get(clubId);
    if (hit && Date.now() - hit.at < 300_000) {
      setInfo(hit.info);
      return;
    }
    let live = true;
    void s
      .call<ClubInfo>('/club')
      .then((x) => {
        infoCache.set(clubId, { at: Date.now(), info: x });
        if (live) setInfo(x);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [clubId, s.tokens?.accessToken]);
  return info;
}

/** Lu une fois après la connexion : l'écran d'abonnement n'est imposé qu'une fois par session. */
const SEEN = 'noctis:abonnement-vu';
export const subscriptionSeen = () => sessionStorage.getItem(SEEN) === '1';
const markSeen = () => {
  sessionStorage.setItem(SEEN, '1');
};

function Head({
  icon,
  tone,
  title,
  lead,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  tone?: 'pending' | 'error' | 'confirmed';
  title: string;
  lead: ReactNode;
}) {
  return (
    <header className="nx-stack nx-stack--sm">
      <div className="nx-hero-icon nx-hero-icon--start nx-pop" data-tone={tone}>
        <Icon name={icon} />
      </div>
      <h1 className="nx-title">{title}</h1>
      <p className="nx-lead">{lead}</p>
    </header>
  );
}

const dateText = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));

// ---------- A2 · Maintenance en cours (maquette 15) ----------

export function MaintenanceScreen() {
  const s = useSession();
  const m = useMaintenance();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const accountId = s.me?.accountId ?? s.lastAccountId ?? null;
  useEffect(() => {
    void refreshMaintenance();
  }, []);
  useEffect(() => {
    // Saisies de ce compte seulement : rien sur celles d'une autre personne (téléphone prêté).
    if (accountId) void outbox.unconfirmed({ accountId }).then(setPending);
  }, [accountId]);
  const next = () => go(s.tokens ? '/apres-connexion' : '/connexion', { replace: true });

  async function retry() {
    setBusy(true);
    try {
      const st: MaintenanceState = await refreshMaintenance();
      if (!st.active) next();
    } finally {
      setBusy(false);
    }
  }

  const w = m.active;
  return (
    <AuthLayout hero="compact">
      <Head
        icon="wrench"
        title={w ? 'Maintenance en cours' : 'Service rétabli'}
        lead={
          w ? (
            <>
              {w.message}
              {w.endsAt && (
                <>
                  {' '}
                  <strong data-maintenance-end>Fin prévue à {whenText(w.endsAt)}.</strong>
                </>
              )}
            </>
          ) : (
            'La maintenance est terminée : vos saisies en attente partent maintenant.'
          )
        }
      />
      <ListItem
        icon={<Icon name="drive" style={{ color: 'var(--nx-mint)' }} />}
        title="Données locales conservées"
        subtitle={
          pending
            ? `${count(pending, 'saisie en attente reste', 'saisies en attente restent')} sur ce téléphone ; envoi automatique à la fin.`
            : 'Les envois en attente restent sur ce téléphone.'
        }
      />
      <div className="nx-stack">
        <Button size="lg" block iconEnd="arrowRight" busy={busy} onClick={() => void retry()}>
          Réessayer
        </Button>
        {w && s.tokens && (
          <Button variant="secondary" block icon="smartphone" onClick={() => go('/accueil')}>
            Continuer sur ce téléphone
          </Button>
        )}
      </div>
    </AuthLayout>
  );
}

/** Bandeaux de l'espace connecté : maintenance en cours ou annoncée (jamais « Hors ligne »). */
export function MaintenanceBanner() {
  const m = useMaintenance();
  if (m.active)
    return (
      <Banner tone="pending" title="Maintenance en cours" icon="wrench">
        <span data-maintenance>
          {m.active.message}
          {m.active.endsAt ? ` Fin prévue à ${whenText(m.active.endsAt)}.` : ''} Vos saisies restent
          sur ce téléphone et partiront à la fin.
        </span>
      </Banner>
    );
  if (m.upcoming)
    return (
      <Banner
        tone="info"
        title={`Maintenance prévue à ${whenText(m.upcoming.startsAt)}`}
        icon="wrench"
      >
        {m.upcoming.message} Fin prévue à {whenText(m.upcoming.endsAt)}.
      </Banner>
    );
  return null;
}

// ---------- A1 · Abonnement expiré (maquette 14, D62 : phase de consultation D4) ----------

export function SubscriptionScreen() {
  const s = useSession();
  const info = useClubInfo();
  const [renew, setRenew] = useState(false);
  const active = (s.me?.clubs ?? []).filter((c) => c.status === 'active' && c.role);
  if (!info)
    return (
      <AuthLayout hero="compact">
        <div className="nx-stack" aria-busy="true">
          <Skeleton height={64} width={64} radius={18} />
          <Skeleton height={34} width="70%" />
          <Skeleton height={72} radius={14} />
        </div>
      </AuthLayout>
    );
  const owner = info.me.role === 'owner';
  const archived = info.phase === 'archived';
  const plan = info.plan === 'pro' ? 'Pro' : 'Standard';
  const consult = () => {
    markSeen();
    go('/accueil', { replace: true });
  };
  return (
    <AuthLayout hero="compact">
      <Head
        icon="calendarClock"
        title={archived ? 'Abonnement archivé' : 'Abonnement expiré'}
        lead={
          archived
            ? 'La période de consultation est terminée. Les données du club restent conservées.'
            : owner
              ? 'Consultez vos données ou renouvelez l’abonnement du club.'
              : 'Vos données restent consultables. Le renouvellement relève du patron.'
        }
      />
      <ListItem
        icon={<Icon name="building" style={{ color: 'var(--nx-amber)' }} />}
        title={
          <span data-club-plan>
            {info.name} · {plan}
          </span>
        }
        subtitle={
          archived
            ? 'Aucune saisie ni consultation : contactez NOCTIS.'
            : info.phaseEndsAt
              ? `Consultation et export jusqu’au ${dateText(info.phaseEndsAt)}. Aucune nouvelle soirée.`
              : 'Consultation et export de vos données. Aucune nouvelle soirée.'
        }
      />
      {!owner && (
        <ListItem
          icon={<Icon name="user" style={{ color: 'var(--nx-violet-300)' }} />}
          title={ROLE_LABEL[info.me.role ?? ''] ?? 'Membre'}
          subtitle="Prévenez le patron de votre établissement : lui seul peut renouveler."
        />
      )}
      <div className="nx-stack">
        {owner && (
          <Button size="lg" block iconEnd="arrowRight" onClick={() => setRenew(true)}>
            Renouveler mon abonnement
          </Button>
        )}
        {!archived && (
          <Button
            size={owner ? 'md' : 'lg'}
            variant={owner ? 'secondary' : 'primary'}
            block
            onClick={consult}
          >
            Consulter mes données
          </Button>
        )}
        {active.length > 1 && (
          <a className="nx-link nx-center" href="#/club">
            Changer d’établissement
          </a>
        )}
        {archived && active.length <= 1 && (
          <Button variant="secondary" block icon="logout" onClick={() => void s.logout()}>
            Se déconnecter
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={renew}
        icon="calendarClock"
        title="Renouveler l’abonnement"
        confirmLabel="J’ai compris"
        cancelLabel="Fermer"
        onConfirm={() => setRenew(false)}
        onCancel={() => setRenew(false)}
      >
        Le renouvellement se fait avec l’équipe NOCTIS : elle rétablit l’abonnement dès réception du
        règlement. Vos données et les saisies restées sur les téléphones sont conservées.
      </ConfirmDialog>
    </AuthLayout>
  );
}

/** Bandeau de l'espace connecté pendant la phase de consultation (D62). */
export function SubscriptionBanner() {
  const info = useClubInfo();
  if (!info || !isSuspended(info.phase)) return null;
  return (
    <Banner
      tone="pending"
      title="Abonnement expiré"
      icon="calendarClock"
      action={
        <Button variant="secondary" onClick={() => go('/abonnement')}>
          Voir
        </Button>
      }
    >
      Consultation et export seulement : aucune nouvelle soirée ne peut être ouverte.
    </Banner>
  );
}

// ---------- A1 · Accès refusé (maquette 16) ----------

/** Renvoie vers l'écran « Accès refusé » (page refusée par le rôle, ou accès au club retiré). */
export function DeniedRedirect({ page }: { page: string }) {
  useEffect(() => {
    go(`/acces-refuse?page=${encodeURIComponent(page)}`, { replace: true });
  }, [page]);
  return null;
}

export function AccessDeniedScreen() {
  const s = useSession();
  const { params } = useRoute();
  const page = params.get('page');
  const member = params.get('raison') === 'membre';
  const club = s.me?.clubs.find((c) => c.clubId === s.me?.activeClubId);
  const role = club?.role ? (ROLE_LABEL[club.role] ?? club.role) : null;
  const others = (s.me?.clubs ?? []).filter((c) => c.status === 'active' && c.role);
  return (
    <AuthLayout hero="compact">
      <Head
        icon="shieldAlert"
        tone="error"
        title="Accès refusé"
        lead={
          member
            ? 'Votre accès à cet établissement est suspendu ou retiré.'
            : page
              ? `Votre rôle actuel ne permet pas d’ouvrir « ${page} ».`
              : 'Votre rôle actuel ne permet pas d’ouvrir cette page.'
        }
      />
      <ListItem
        icon={<Icon name="user" style={{ color: 'var(--nx-violet-300)' }} />}
        title={
          club ? (
            <span>
              {club.clubName}
              {role ? ` · ${role}` : ''}
            </span>
          ) : (
            'Aucun établissement actif'
          )
        }
        subtitle="Contactez le responsable de votre club."
        end={member ? <Badge tone="error">Retiré</Badge> : undefined}
      />
      <div className="nx-stack">
        {!member || others.length > 0 ? (
          <Button
            size="lg"
            block
            iconEnd="arrowRight"
            onClick={() => go(member ? '/club' : '/accueil', { replace: true })}
          >
            {member ? 'Choisir un autre établissement' : 'Revenir à l’accueil'}
          </Button>
        ) : (
          <Button size="lg" block icon="logout" onClick={() => void s.logout()}>
            Se déconnecter
          </Button>
        )}
        {!member && (
          <a className="nx-link nx-center" href="#/compte">
            Consulter mes droits
          </a>
        )}
      </div>
    </AuthLayout>
  );
}
