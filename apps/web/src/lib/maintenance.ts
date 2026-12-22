// D64 : maintenance de la plateforme, distincte d'une perte de réseau. Lue sur /status (sans session)
// et sur toute réponse « MAINTENANCE » ; les saisies restent sur le téléphone et partiront à la fin.
import { useEffect, useSyncExternalStore } from 'react';

export interface MaintenanceWindow {
  id?: string;
  message: string;
  startsAt: string;
  endsAt: string;
}
export interface MaintenanceState {
  active: MaintenanceWindow | null;
  upcoming: MaintenanceWindow | null;
}

let state: MaintenanceState = { active: null, upcoming: null };
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

function set(next: MaintenanceState): void {
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  emit();
}

/** Réponse « MAINTENANCE » d'une route métier : la fenêtre en cours devient visible. */
export function reportMaintenance(w: MaintenanceWindow): void {
  set({ ...state, active: w });
}
/** Réponse normale d'une route métier : la maintenance est terminée. */
export function reportServiceOk(): void {
  if (state.active) set({ ...state, active: null });
}

export async function refreshMaintenance(): Promise<MaintenanceState> {
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    if (res.ok) {
      const body = (await res.json()) as { maintenance?: MaintenanceState };
      if (body.maintenance) set(body.maintenance);
    }
  } catch {
    /* hors ligne : l'état connu est conservé */
  }
  return state;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useMaintenance = (): MaintenanceState => useSyncExternalStore(subscribe, () => state);

/** Lecture régulière : chaque minute, et toutes les 20 s pendant une maintenance. */
export function useMaintenanceWatch(): void {
  const active = useMaintenance().active !== null;
  useEffect(() => {
    void refreshMaintenance();
    const id = window.setInterval(() => void refreshMaintenance(), active ? 20_000 : 60_000);
    const on = () => void refreshMaintenance();
    window.addEventListener('online', on);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('online', on);
    };
  }, [active]);
}

/** « 05 h 30 », ou « lun. 23 déc. à 05 h 30 » si ce n'est pas aujourd'hui (heure de Conakry). */
export function whenText(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const tz = { timeZone: 'Africa/Conakry' } as const;
  const day = (x: Date) =>
    new Intl.DateTimeFormat('fr-FR', { ...tz, dateStyle: 'short' }).format(x);
  const hm = new Intl.DateTimeFormat('fr-FR', { ...tz, hour: '2-digit', minute: '2-digit' })
    .format(d)
    .replace(':', ' h ');
  if (day(d) === day(new Date(now))) return hm;
  const dd = new Intl.DateTimeFormat('fr-FR', {
    ...tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(d);
  return `${dd} à ${hm}`;
}
