import { useSyncExternalStore } from 'react';

// État de connexion : navigateur + dernier échec réseau constaté par l'application.
let failed = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
export function reportNetwork(ok: boolean): void {
  if (failed === !ok) return;
  failed = !ok;
  emit();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  const on = () => {
    failed = false;
    emit();
  };
  window.addEventListener('online', on);
  window.addEventListener('offline', emit);
  return () => {
    listeners.delete(l);
    window.removeEventListener('online', on);
    window.removeEventListener('offline', emit);
  };
};
const snapshot = () => navigator.onLine && !failed;
export const useOnline = () => useSyncExternalStore(subscribe, snapshot);
