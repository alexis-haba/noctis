// Service worker : mise à jour proposée, jamais imposée. Règle D21 : aucune mise à jour n'est appliquée
// tant que des saisies attendent leur envoi ; elle s'applique d'elle-même une fois la boîte d'envoi vide.
import { registerSW } from 'virtual:pwa-register';
import { outbox } from './outbox.ts';

let apply: ((reload?: boolean) => Promise<void>) | null = null;
let waiting = false;

/** Saisies non confirmées par le serveur sur cet appareil (tous comptes confondus). */
export const pendingOutbox = (): Promise<number> => outbox.unconfirmed();

/** Appelée après chaque envoi : applique une mise à jour en attente si plus rien n'attend. */
export async function applyUpdateIfIdle(): Promise<void> {
  if (!waiting || !apply) return;
  if ((await pendingOutbox()) === 0) {
    waiting = false;
    await apply(true);
  }
}

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  apply = registerSW({
    immediate: true,
    onNeedRefresh() {
      waiting = true;
      void applyUpdateIfIdle();
    },
  });
}
