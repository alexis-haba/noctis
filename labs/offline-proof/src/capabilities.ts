// Relevé des capacités du navigateur utiles au hors ligne, pour la fiche d'essai sur téléphone.

export interface Capability {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly ok: boolean | null; // null = information
}

const yesNo = (b: boolean) => (b ? 'oui' : 'non');
const mb = (n: number | undefined) => (n === undefined ? '?' : `${Math.round(n / 1048576)} Mo`);

export async function capabilities(): Promise<Capability[]> {
  const sw = 'serviceWorker' in navigator;
  const reg = sw ? await navigator.serviceWorker.getRegistration() : undefined;
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : undefined;
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  return [
    { key: 'ua', label: 'Navigateur', value: navigator.userAgent, ok: null },
    {
      key: 'secure',
      label: 'Contexte sécurisé (HTTPS)',
      value: yesNo(window.isSecureContext),
      ok: window.isSecureContext,
    },
    {
      key: 'sw',
      label: 'Service worker actif',
      value: yesNo(Boolean(reg?.active)),
      ok: Boolean(reg?.active),
    },
    {
      key: 'controlled',
      label: 'Page contrôlée par le service worker',
      value: yesNo(Boolean(navigator.serviceWorker?.controller)),
      ok: Boolean(navigator.serviceWorker?.controller),
    },
    {
      key: 'standalone',
      label: 'Ouverte comme application installée',
      value: yesNo(standalone),
      ok: null,
    },
    {
      key: 'idb',
      label: 'IndexedDB',
      value: yesNo('indexedDB' in window),
      ok: 'indexedDB' in window,
    },
    {
      key: 'persisted',
      label: 'Stockage persistant accordé',
      value: yesNo(persisted),
      ok: persisted,
    },
    {
      key: 'quota',
      label: 'Quota / utilisé',
      value: `${mb(est?.quota)} / ${mb(est?.usage)}`,
      ok: null,
    },
    {
      key: 'bgsync',
      label: 'Background Sync',
      value: yesNo(Boolean(reg && 'sync' in reg)),
      ok: null,
    },
    {
      key: 'periodic',
      label: 'Periodic Background Sync',
      value: yesNo(Boolean(reg && 'periodicSync' in reg)),
      ok: null,
    },
    { key: 'locks', label: 'Web Locks', value: yesNo('locks' in navigator), ok: null },
    {
      key: 'crypto',
      label: 'WebCrypto (chiffrement local)',
      value: yesNo(Boolean(crypto?.subtle)),
      ok: Boolean(crypto?.subtle),
    },
    { key: 'bc', label: 'BroadcastChannel', value: yesNo('BroadcastChannel' in window), ok: null },
    { key: 'online', label: 'navigator.onLine', value: yesNo(navigator.onLine), ok: null },
  ];
}
