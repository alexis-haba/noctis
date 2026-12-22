// Nuit Indigo (planches 01 et 02) : barre supérieure du grand écran (établissement et comptoir, mode Rush,
// lecture de QR, connexion, accords, plein écran, durée de la soirée), en-tête du téléphone et bandeau
// d'ambiance. Seules des fonctions existantes y figurent : rien n'est activé par sa seule présence à l'image.
import { ConnectionPill, Icon, Logo } from '@noctis/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { useOnline } from '../lib/online.ts';
import { go } from '../lib/router.tsx';
import { useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import { useRush } from './counter-actions.tsx';

/** Établissement et comptoir de l'utilisateur (le comptoir seulement s'il en tient un). */
export function useContextLabel(): { club: string; counter: string | null; many: boolean } {
  const s = useSession();
  const sync = useSync();
  const snap = useService().snap;
  const counter =
    snap?.counters.find((c) => c.id === snap.myShift?.counterId)?.name ??
    snap?.counters.find((c) => c.shift?.holderId === snap.me.memberId)?.name ??
    null;
  return {
    club: sync.scope?.clubName ?? '',
    counter,
    many: (s.me?.clubs.length ?? 0) > 1,
  };
}

/** Durée écoulée depuis l'ouverture de la soirée (h min). */
function NightClock() {
  const night = useService().snap?.night;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!night || night.status !== 'operating') return null;
  const min = Math.max(0, Math.floor((now - new Date(night.openedAt).getTime()) / 60_000));
  const label = `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
  return (
    <span
      className="nx-topbar__clock"
      title="Soirée ouverte depuis"
      aria-label={`Soirée ouverte depuis ${label}`}
    >
      <Icon name="clock" />
      {label}
    </span>
  );
}

function ContextChip() {
  const ctx = useContextLabel();
  if (!ctx.club) return null;
  const body = (
    <>
      <Icon name="building" />
      <span className="nx-topbar__ctx-text">
        {ctx.club}
        {ctx.counter ? ` · ${ctx.counter}` : ''}
      </span>
      {ctx.many && <Icon name="chevronDown" />}
    </>
  );
  return ctx.many ? (
    <button
      type="button"
      className="nx-topbar__ctx"
      onClick={() => go('/club')}
      aria-label={`Changer d’établissement · ${ctx.club}`}
    >
      {body}
    </button>
  ) : (
    <span className="nx-topbar__ctx">{body}</span>
  );
}

export function RushToggle({ memberId }: { memberId: string }) {
  const [rush, setRush] = useRush(memberId);
  return (
    <button
      type="button"
      className="nx-topbar__rush"
      role="switch"
      aria-checked={rush}
      aria-label="Mode Rush"
      onClick={() => setRush(!rush)}
    >
      <Icon name="bolt" />
      <span className="nx-hide-phone">Mode&nbsp;</span>Rush
      <span className="nx-switch" aria-hidden />
    </button>
  );
}

function FullscreenButton() {
  const [full, setFull] = useState(
    () => typeof document !== 'undefined' && !!document.fullscreenElement,
  );
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  if (typeof document === 'undefined' || !document.fullscreenEnabled) return null;
  return (
    <button
      type="button"
      className="nx-iconbtn"
      aria-label={full ? 'Quitter le plein écran' : 'Plein écran'}
      onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen();
      }}
    >
      <Icon name="expand" />
    </button>
  );
}

/** Barre supérieure (grand écran) et en-tête compact (téléphone). */
export function TopBar({ title, rush }: { title: string; rush: boolean }) {
  const s = useSession();
  const online = useOnline();
  const snap = useService().snap;
  const sync = useSync();
  const waiting = sync.items.filter((o) => o.status === 'local' || o.status === 'sent').length;
  const deciding = (snap?.approvals ?? []).filter(
    (a) => a.approverId === snap?.me.memberId && a.status === 'pending',
  ).length;
  const inClub = !s.platform && !!snap;
  return (
    <header className="nx-topbar">
      <span className="nx-row nx-topbar__lead">
        <span className="nx-hide-desktop">
          <Logo size={15} />
        </span>
        {inClub ? <ContextChip /> : <strong className="nx-h2">{title}</strong>}
      </span>
      <span className="nx-row nx-topbar__tools">
        {s.tokens?.sessionKind === 'borrowed' && (
          <span className="nx-topbar__flag">
            <Icon name="smartphone" />
            Emprunté
          </span>
        )}
        {inClub && rush && (
          <span className="nx-hide-phone">
            <RushToggle memberId={snap.me.memberId} />
          </span>
        )}
        {inClub && (
          <button
            type="button"
            className="nx-iconbtn nx-hide-phone"
            aria-label="Lire un QR"
            onClick={() => go('/qr/lire')}
          >
            <Icon name="qr" />
          </button>
        )}
        <button
          type="button"
          className="nx-topbar__conn"
          onClick={() => go('/envois')}
          aria-label={waiting ? `Envois · ${String(waiting)} en attente` : 'Envois'}
        >
          <ConnectionPill online={online && !s.offline} />
          {waiting > 0 && <span className="nx-topbar__badge">{waiting}</span>}
        </button>
        {inClub && (
          <button
            type="button"
            className="nx-iconbtn nx-hide-phone"
            aria-label={deciding ? `Accords · ${String(deciding)} à décider` : 'Accords'}
            onClick={() => go('/accords')}
          >
            <Icon name="bell" />
            {deciding > 0 && <span className="nx-topbar__badge">{deciding}</span>}
          </button>
        )}
        <span className="nx-hide-phone">
          <FullscreenButton />
        </span>
        <span className="nx-hide-phone">
          <NightClock />
        </span>
      </span>
    </header>
  );
}

/** Bandeau d'ambiance : établissement, soirée, état du service ; action principale à droite. */
export function HeroBanner({
  action,
  eyebrow,
  title,
  state: fixedState,
  phone = true,
}: {
  action?: ReactNode;
  eyebrow?: string;
  /** Hors établissement (plateforme) : titre et sous-titre de la section, sans soirée. */
  title?: string;
  state?: string;
  phone?: boolean;
}) {
  const sync = useSync();
  const night = useService().snap?.night ?? null;
  const state = !night
    ? 'Soirée non ouverte'
    : night.status === 'operating'
      ? 'Service en direct'
      : night.status === 'service_ended'
        ? 'Service terminé'
        : 'Soirée clôturée';
  return (
    <section className={phone ? 'nx-hero' : 'nx-hero nx-hide-phone'} aria-label="Soirée">
      <div className="nx-hero__text">
        <span className="nx-hero__club">{eyebrow ?? sync.scope?.clubName ?? ''}</span>
        <strong className="nx-hero__title">{title ?? night?.label ?? 'NOCTIS'}</strong>
        <span
          className="nx-hero__state"
          data-live={(!title && night?.status === 'operating') || undefined}
        >
          {fixedState ?? (title ? '' : state)}
        </span>
      </div>
      {action && <div className="nx-hero__action">{action}</div>}
    </section>
  );
}
