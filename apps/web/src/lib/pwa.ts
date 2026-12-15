// Service worker : mise à jour proposée, jamais imposée. Règle D21 : aucune mise à jour n'est appliquée
// tant que des saisies attendent leur envoi (la boîte d'envoi arrive à l'étape 0.12 ; elle est vide ici).
import { registerSW } from 'virtual:pwa-register';

export const pendingOutbox = () => 0;

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const update = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (pendingOutbox() === 0) void update(true);
    },
  });
}
