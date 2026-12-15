// Application NOCTIS : aiguillage des écrans par fragment d'URL.
import { ToastProvider } from '@noctis/ui';
import { useEffect } from 'react';
import { go, useRoute } from './lib/router.tsx';
import { SessionProvider, useSession } from './lib/session.tsx';
import { SyncProvider } from './lib/sync.tsx';
import { LoginScreen, MfaScreen, MfaSetupScreen } from './screens/auth.tsx';
import { AccountScreen, CatalogueScreen, HomeScreen, PlatformScreen } from './screens/home.tsx';
import { ActivateScreen, PinCreateScreen, UnlockScreen } from './screens/pin.tsx';
import { ForgotScreen, RecoverLinkScreen } from './screens/recovery.tsx';
import {
  AfterLogin,
  BorrowedScreen,
  ClubScreen,
  ReplacedScreen,
  ReplaceSessionScreen,
} from './screens/session.tsx';
import {
  BeforeLogoutScreen,
  MemoScreen,
  QrScanScreen,
  QrShowScreen,
  SyncScreen,
} from './screens/sync.tsx';

const SCREENS: Record<string, () => React.JSX.Element | null> = {
  '/connexion': LoginScreen,
  '/mot-de-passe-oublie': ForgotScreen,
  '/recuperer': RecoverLinkScreen,
  '/remplacer-session': ReplaceSessionScreen,
  '/activer': ActivateScreen,
  '/2fa': MfaScreen,
  '/2fa/configurer': MfaSetupScreen,
  '/pin/creer': PinCreateScreen,
  '/deverrouiller': UnlockScreen,
  '/apres-connexion': AfterLogin,
  '/telephone-emprunte': BorrowedScreen,
  '/session-remplacee': ReplacedScreen,
  '/club': ClubScreen,
  '/accueil': HomeScreen,
  '/compte': AccountScreen,
  '/envois': SyncScreen,
  '/memo': MemoScreen,
  '/qr/afficher': QrShowScreen,
  '/qr/lire': QrScanScreen,
  '/avant-deconnexion': BeforeLogoutScreen,
  '/plateforme': PlatformScreen,
  '/catalogue': CatalogueScreen,
};

function Root() {
  const { path } = useRoute();
  const s = useSession();
  useEffect(() => {
    if (!s.ready || SCREENS[path]) return;
    if (s.tokens) go('/apres-connexion', { replace: true });
    else
      go(s.profiles.some((p) => !p.lockedAt) ? '/deverrouiller' : '/connexion', { replace: true });
  }, [path, s.ready, s.tokens, s.profiles]);
  if (!s.ready) return null;
  const Screen = SCREENS[path];
  return Screen ? <Screen /> : null;
}

export function App() {
  return (
    <ToastProvider>
      <SessionProvider>
        <SyncProvider>
          <Root />
        </SyncProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
