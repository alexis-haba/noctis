// Mise en page des écrans d'accès, identité Nuit Indigo (dossier « Authentification », 20 écrans).
// Grand écran : photo d'ambiance à 55 %, logo D6 vectoriel, signature ; formulaire de 430 px au plus.
// Téléphone : bandeau photo réduit (logo et signature), réduit davantage à 320 px ou clavier ouvert.
// La photo n'est jamais une condition : si elle ne charge pas, un dégradé indigo la remplace.
import { ConfirmDialog, ConnectionPill, Icon, Logo } from '@noctis/ui';
import { useState, type ReactNode } from 'react';
import { useOnline } from '../lib/online.ts';
import { go, useRoute } from '../lib/router.tsx';

export function AuthLayout({
  children,
  back,
  hero = 'full',
  foot,
}: {
  children: ReactNode;
  back?: string;
  /** full : bandeau avec signature ; compact : bandeau réduit (PIN, états) ; none : idem compact. */
  hero?: 'full' | 'compact' | 'none';
  foot?: ReactNode;
}) {
  const online = useOnline();
  const { dir, path } = useRoute();
  const [help, setHelp] = useState(false);
  const assistance = (
    <button type="button" className="nx-auth__help" onClick={() => setHelp(true)}>
      <Icon name="headset" size={20} />
      Assistance
    </button>
  );
  return (
    <div className="nx-auth" data-hero={hero === 'full' ? 'full' : 'compact'}>
      <div className="nx-auth__art" aria-hidden>
        <Logo className="nx-auth__brand" />
        <div className="nx-auth__claim">
          <span className="nx-auth__rule" />
          <p className="nx-auth__tagline">La nuit sous contrôle.</p>
          <p className="nx-auth__sig">NOCTIS / NUIT INDIGO</p>
        </div>
      </div>
      <main className="nx-auth__panel">
        <div className="nx-auth__head">
          {back ? (
            <button
              type="button"
              className="nx-auth__back"
              onClick={() => go(back, { back: true })}
            >
              <Icon name="arrowLeft" size={20} />
              Retour
            </button>
          ) : (
            <span className="nx-auth__wide">{assistance}</span>
          )}
          <span className="nx-row" style={{ gap: 'var(--nx-s4)' }}>
            {back && <span className="nx-auth__wide">{assistance}</span>}
            <ConnectionPill online={online} />
          </span>
        </div>
        <div className="nx-auth__banner">
          <Logo className="nx-auth__banner-logo" />
          <p className="nx-auth__banner-tag">La nuit sous contrôle.</p>
        </div>
        <div className="nx-auth__body nx-screen" data-dir={dir} key={path}>
          {children}
        </div>
        <div className="nx-auth__foot">
          {foot}
          <span className="nx-auth__narrow">{assistance}</span>
        </div>
      </main>
      <ConfirmDialog
        open={help}
        icon="headset"
        title="Assistance"
        confirmLabel="J’ai compris"
        cancelLabel="Fermer"
        onConfirm={() => setHelp(false)}
        onCancel={() => setHelp(false)}
      >
        Le gérant principal ou le patron de votre établissement peut vous renvoyer une invitation,
        débloquer votre accès ou fermer une session restée ouverte sur un téléphone perdu.
      </ConfirmDialog>
    </div>
  );
}

export function SessionNote() {
  return (
    <p className="nx-shield-note">
      <Icon name="shieldCheck" size={22} />
      Une seule session active par compte.
    </p>
  );
}
