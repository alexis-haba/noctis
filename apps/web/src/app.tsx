// Application NOCTIS : aiguillage des écrans par fragment d'URL.
import { ToastProvider } from '@noctis/ui';
import { useEffect } from 'react';
import { go, useRoute } from './lib/router.tsx';
import { SessionProvider, useSession } from './lib/session.tsx';
import { ServiceProvider } from './lib/service.tsx';
import { SyncProvider } from './lib/sync.tsx';
import { useMaintenanceWatch } from './lib/maintenance.ts';
import { ApprovalCodeScreen, ApprovalsScreen } from './screens/approvals.tsx';
import { AccessDeniedScreen, MaintenanceScreen, SubscriptionScreen } from './screens/access.tsx';
import { LoginScreen, MfaScreen, MfaSetupScreen } from './screens/auth.tsx';
import { AccountScreen, HomeScreen, PlatformScreen } from './screens/home.tsx';
import { SettingsScreen } from './screens/settings.tsx';
import { TeamMemberScreen, TeamScreen } from './screens/team.tsx';
import { CounterScreen, DirectSaleScreen } from './screens/counter.tsx';
import { ClosingScreen, CounterStockScreen, HandoverScreen } from './screens/counter-ops.tsx';
import { DeliveriesScreen } from './screens/deliveries.tsx';
import { SuppliersScreen } from './screens/suppliers.tsx';
import { InterventionsScreen } from './screens/interventions.tsx';
import { OpenNightScreen, ServiceHomeScreen } from './screens/night.tsx';
import { MoneyScreen, MyTabsScreen, NewOrderScreen, TabScreen } from './screens/order.tsx';
import { FloorScreen, SupervisionScreen } from './screens/supervision.tsx';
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

/** Accueil : service de la soirée (club) ou tableau de la plateforme (Super Admin). */
function Home() {
  const s = useSession();
  return s.platform ? <HomeScreen /> : <ServiceHomeScreen />;
}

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
  '/maintenance': MaintenanceScreen,
  '/accords': ApprovalsScreen,
  '/accords/code': ApprovalCodeScreen,
  '/abonnement': SubscriptionScreen,
  '/acces-refuse': AccessDeniedScreen,
  '/accueil': Home,
  '/soiree/ouvrir': OpenNightScreen,
  '/commande': NewOrderScreen,
  '/commandes': MyTabsScreen,
  '/facture': TabScreen,
  '/argent': MoneyScreen,
  '/comptoir': CounterScreen,
  '/comptoir/vente': DirectSaleScreen,
  '/comptoir/stock': CounterStockScreen,
  '/stock/livraisons': DeliveriesScreen,
  '/stock/fournisseurs': SuppliersScreen,
  '/comptoir/releve': HandoverScreen,
  '/cloture': ClosingScreen,
  '/interventions': InterventionsScreen,
  '/supervision': SupervisionScreen,
  '/salle': FloorScreen,
  '/compte': AccountScreen,
  '/envois': SyncScreen,
  '/memo': MemoScreen,
  '/qr/afficher': QrShowScreen,
  '/qr/lire': QrScanScreen,
  '/avant-deconnexion': BeforeLogoutScreen,
  '/plateforme': PlatformScreen,
  '/plateforme/catalogue': PlatformScreen,
  '/plateforme/securite': PlatformScreen,
  '/plateforme/pays': PlatformScreen,
  '/reglages': SettingsScreen,
  '/equipe': TeamScreen,
  '/equipe/fiche': TeamMemberScreen,
};

function Root() {
  const { path } = useRoute();
  const s = useSession();
  useMaintenanceWatch();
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
          <ServiceProvider>
            <Root />
          </ServiceProvider>
        </SyncProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
