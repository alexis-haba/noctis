// Boîte d'envoi unique de l'appareil (IndexedDB). Partagée par la synchronisation, l'écran « Session
// remplacée » et le service worker (D21 : aucune mise à jour tant qu'une saisie n'est pas confirmée).
import { Outbox } from '@noctis/sync';

export const outbox = new Outbox();
