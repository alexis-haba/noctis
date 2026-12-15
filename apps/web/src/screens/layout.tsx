// Mise en page des écrans d'accueil : photo d'ambiance (maquette 043, sans logo) + logo D6 vectoriel
// à gauche sur grand écran ; en-tête compact avec logo sur téléphone (maquettes 161–164).
import { ConnectionPill, Icon, Logo } from '@noctis/ui';
import type { ReactNode } from 'react';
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
  hero?: 'full' | 'compact' | 'none';
  foot?: ReactNode;
}) {
  const online = useOnline();
  const { dir, path } = useRoute();
  return (
    <div className="nx-auth">
      <div className="nx-auth__art" aria-hidden>
        <div className="nx-auth__brand">
          <Logo variant="stacked" />
        </div>
      </div>
      <main className="nx-auth__panel nx-screen" data-dir={dir} key={path}>
        <div className="nx-auth__head">
          {back ? (
            <button
              type="button"
              className="nx-link nx-row"
              onClick={() => go(back, { back: true })}
              style={{ textDecoration: 'none', gap: 6 }}
            >
              <Icon name="arrowLeft" />
              Retour
            </button>
          ) : hero === 'compact' ? (
            <Logo size={17} />
          ) : (
            <span />
          )}
          <ConnectionPill online={online} />
        </div>
        {hero === 'full' && (
          <div className="nx-hero">
            <Logo variant="stacked" />
          </div>
        )}
        {children}
        {foot && <div className="nx-auth__foot">{foot}</div>}
      </main>
    </div>
  );
}

export function SessionNote() {
  return (
    <p className="nx-shield-note">
      <Icon name="shieldCheck" size={26} />
      Une seule session active par compte.
    </p>
  );
}
