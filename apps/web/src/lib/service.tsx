// Lot 1 : vue de service de la soirée (téléphone du serveur, comptoir, supervision).
// - Lecture : GET /club/service ; copie CHIFFRÉE sur l'appareil (lecture hors ligne).
// - Réveil : attente longue sur le tampon de version du club ; relecture dès qu'une écriture arrive (< 3 s).
// - Écriture : uniquement par la boîte d'envoi (identifiant dès la saisie, signature, envoi idempotent).
//   Une saisie reste « Sur ce téléphone » ou « Envoyée » tant que le serveur ne l'a pas reçue : l'interface
//   ne montre jamais « reçue », « payée » ou « remise » avant la confirmation du serveur.
import type { OperationEnvelope, OperationType, Payload } from '@noctis/domain';
import type { OpView } from '@noctis/sync';
import type { ServiceSnapshot } from '@noctis/sync/service';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiFailure, errorText } from './api.ts';
import { useOnline } from './online.ts';
import { prefetchPhotos } from './photo.ts';
import { useSession } from './session.tsx';
import { useSync } from './sync.tsx';

export type ViewSource = 'live' | 'cache' | 'none';

interface Ctx {
  snap: ServiceSnapshot | null;
  source: ViewSource;
  error: string | null;
  loadedAt: number | null;
  refresh(): Promise<void>;
  /** Saisies de cette personne encore sur ce téléphone, envoyées ou à vérifier (affichage superposé). */
  pending: OpView[];
  capture<T extends OperationType>(type: T, payload: Payload<T>): Promise<OperationEnvelope>;
}

const ServiceCtx = createContext<Ctx | null>(null);
export function useService(): Ctx {
  const c = useContext(ServiceCtx);
  if (!c) throw new Error('ServiceProvider manquant');
  return c;
}

const VIEW = 'service';

/** Copie locale écrite par une version précédente : les listes ajoutées depuis sont vides (jamais absentes). */
function upgrade(v: Partial<ServiceSnapshot> | undefined): ServiceSnapshot | null {
  if (!v) return null;
  return {
    tabShares: [],
    rescueDeclarations: [],
    ...v,
    catalog: (v.catalog ?? []).map((i) => ({ ...i, freeByCounter: { ...i.freeByCounter } })),
  } as ServiceSnapshot;
}

export function ServiceProvider({ children }: { children: ReactNode }) {
  const s = useSession();
  const sync = useSync();
  const online = useOnline();
  const [snap, setSnap] = useState<ServiceSnapshot | null>(null);
  const [source, setSource] = useState<ViewSource>('none');
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const ref = useRef({ s, sync, stamp: '' });
  ref.current.s = s;
  ref.current.sync = sync;
  const ready = sync.status === 'ready' && sync.scope !== null;
  const clubId = sync.scope?.clubId ?? null;

  const refresh = useCallback(async () => {
    const { s: sess, sync: sy } = ref.current;
    if (!sess.tokens) return;
    try {
      const v = await sess.call<ServiceSnapshot>('/club/service');
      ref.current.stamp = v.stamp;
      setSnap(v);
      setSource('live');
      setError(null);
      setLoadedAt(Date.now());
      await sy.saveView(VIEW, v);
    } catch (e) {
      if (e instanceof ApiFailure && (e.offline || e.maintenance)) {
        const cached = upgrade(await sy.loadView<Partial<ServiceSnapshot>>(VIEW));
        if (cached) {
          setSnap((cur) => cur ?? cached);
          setSource((cur) => (cur === 'live' ? 'cache' : cur === 'none' ? 'cache' : cur));
        }
        return;
      }
      setError(errorText(e));
    }
  }, []);

  // Copie locale d'abord (affichage immédiat, même hors ligne), puis lecture du serveur.
  useEffect(() => {
    setSnap(null);
    setSource('none');
    ref.current.stamp = '';
    if (!ready) return;
    const ctl = { live: true };
    void (async () => {
      const cached = upgrade(await ref.current.sync.loadView<Partial<ServiceSnapshot>>(VIEW));
      if (ctl.live && cached) {
        setSnap((cur) => cur ?? cached);
        setSource((cur) => (cur === 'none' ? 'cache' : cur));
      }
      if (ctl.live) await refresh();
    })();
    return () => {
      ctl.live = false;
    };
  }, [ready, clubId, refresh]);

  // Réveil : attente longue sur le tampon ; relecture quand il change.
  useEffect(() => {
    if (!ready || !online || s.offline) return;
    const ctl = { live: true };
    const alive = () => ctl.live;
    void (async () => {
      while (alive()) {
        try {
          const r = await ref.current.s.call<{ stamp: string; changed: boolean }>(
            `/club/service/wait?stamp=${encodeURIComponent(ref.current.stamp)}`,
          );
          if (alive() && r.stamp !== ref.current.stamp) {
            await refresh();
            // Lecture impossible (tampon inchangé) : on patiente au lieu de boucler.
            if (ref.current.stamp !== r.stamp) await new Promise((res) => setTimeout(res, 3_000));
          }
        } catch {
          await new Promise((res) => setTimeout(res, 3_000));
        }
      }
    })();
    return () => {
      ctl.live = false;
    };
  }, [ready, online, s.offline, clubId, refresh]);

  // Après un envoi accepté (ou refusé) : relecture immédiate.
  useEffect(() => {
    const on = () => void refresh();
    window.addEventListener('noctis-flushed', on);
    return () => window.removeEventListener('noctis-flushed', on);
  }, [refresh]);

  // D66 : photos et illustrations du catalogue gardées sur l'appareil pour la prochaine coupure.
  const photoKey = (snap?.catalog ?? []).map((c) => c.photo?.id ?? '').join(',');
  useEffect(() => {
    if (source !== 'live' || !snap) return;
    const refs = snap.catalog.flatMap((c) => (c.photo ? [c.photo] : []));
    if (refs.length > 0) void prefetchPhotos(refs, s.tokens?.accessToken ?? null);
  }, [photoKey, source]);

  // D34 : l'opération préparée part dès l'accord ; refus, retrait ou expiration l'abandonnent.
  // Seul le serveur décide : rien ne part sans un accord enregistré (aucune autorisation implicite).
  useEffect(() => {
    if (!snap?.approvals || source !== 'live') return;
    for (const a of snap.approvals) {
      if (a.requesterId !== snap.me.memberId || a.targetResult) continue;
      if (a.status === 'granted') void sync.release(a.targetOperationId);
      else if (a.status === 'refused' || a.status === 'cancelled' || a.status === 'expired')
        void sync.discard(a.targetOperationId);
    }
  }, [snap, source, sync]);

  const pending = useMemo(
    () =>
      sync.items.filter(
        (o) =>
          (o.status === 'local' || o.status === 'sent' || o.status === 'review') &&
          o.env.memberId === snap?.me.memberId,
      ),
    [sync.items, snap?.me.memberId],
  );

  const value = useMemo<Ctx>(
    () => ({
      snap,
      source,
      error,
      loadedAt,
      refresh,
      pending,
      capture: (type, payload) => sync.capture(type, payload),
    }),
    [snap, source, error, loadedAt, refresh, pending, sync],
  );
  return <ServiceCtx.Provider value={value}>{children}</ServiceCtx.Provider>;
}

// ---------------------------------------------------------------------------------------------- formats
const nf = new Intl.NumberFormat('fr-FR');
export const fgText = (v: number) => `${nf.format(v)} FG`;
export const timeText = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
export const nightTitle = (businessDate: string) => {
  const d = new Date(`${businessDate}T12:00:00Z`);
  const next = new Date(d.getTime() + 86_400_000);
  const day = (x: Date) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric' }).format(x);
  const month = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(next);
  return `Nuit du ${day(d)} au ${day(next)} ${month}`;
};
export { plainName } from './text.ts';
