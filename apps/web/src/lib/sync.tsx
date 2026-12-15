// Synchronisation hors ligne (étape 0.12) côté application.
// - Une portée par compte et par club ; les saisies sont chiffrées par la clé du compte (PIN) ou, sur un
//   téléphone emprunté, par une clé locale non exportable propre au compte (D11, D21).
// - Chaque saisie est signée par la clé de l'appareil : son QR peut être relayé par un collègue (D9).
// - Envoi : à l'ouverture, au retour au premier plan, au retour du réseau, toutes les 15 s et sur « Réessayer ».
//   Un seul onglet envoie à la fois (Web Locks). Purge locale seulement après accusé du serveur (D21).
import type { OperationEnvelope } from '@noctis/domain';
import {
  generateDeviceKey,
  SyncEngine,
  TransportError,
  type FlushReport,
  type MemoChange,
  type OpView,
  type SyncRequest,
  type SyncResponse,
  type SyncState,
  type Transport,
} from '@noctis/sync';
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
import { ApiFailure } from './api.ts';
import { deviceId, uuidv7 } from './device.ts';
import { reportNetwork } from './online.ts';
import { outbox } from './outbox.ts';
import { applyUpdateIfIdle } from './pwa.ts';
import { useSession } from './session.tsx';

export interface ClubScope {
  clubId: string;
  clubName: string;
  memberId: string;
  role: string | null;
}

type Call = <T>(path: string, body?: unknown) => Promise<T>;

/** Transport HTTP (D9 : le moteur ne dépend que de l'interface Transport). */
class HttpTransport implements Transport {
  private readonly call: () => Call;
  constructor(call: () => Call) {
    this.call = call;
  }
  private async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof ApiFailure)) throw e;
      // Échec réseau : sans réseau, rien n'est parti ; sinon la requête a pu arriver (réponse perdue).
      if (e.offline)
        throw new TransportError(navigator.onLine ? 'ambiguous' : 'offline', e.message, e.code);
      throw new TransportError('refused', e.message, e.code);
    }
  }
  sync(req: SyncRequest): Promise<SyncResponse> {
    return this.run(() => this.call()<SyncResponse>('/club/sync', req));
  }
  async deviceKeys(): Promise<Record<string, string>> {
    return (
      await this.run(() => this.call()<{ keys: Record<string, string> }>('/club/device-keys'))
    ).keys;
  }
  async registerDeviceKey(publicKey: string): Promise<void> {
    await this.run(() => this.call()('/device/key', { publicKey }));
  }
}

const withLock = <T,>(name: string, fn: () => Promise<T>): Promise<T> =>
  'locks' in navigator ? navigator.locks.request(name, fn) : fn();

export type SyncStatus = 'off' | 'needs_pin' | 'ready';

interface Ctx {
  status: SyncStatus;
  scope: ClubScope | null;
  state: SyncState | null;
  items: OpView[];
  feed: MemoChange[];
  /** Saisies non confirmées d'autres comptes sur ce téléphone (prêt) : conservées, jamais lues ici. */
  othersPending: number;
  flush(): Promise<FlushReport | null>;
  captureMemo(body: string): Promise<OperationEnvelope>;
  qrFor(id: string): Promise<string>;
  relay(text: string): ReturnType<SyncEngine['relay']>;
}

const SyncCtx = createContext<Ctx | null>(null);
export function useSync(): Ctx {
  const c = useContext(SyncCtx);
  if (!c) throw new Error('SyncProvider manquant');
  return c;
}

const lastScopeKey = (accountId: string) => `lastScope:${accountId}`;
const RECEIVED_KEEP_MS = 24 * 3600_000;

export function SyncProvider({ children }: { children: ReactNode }) {
  const s = useSession();
  const session = useRef(s);
  session.current = s;
  const callRef = useRef<Call>(<T,>(path: string, body?: unknown) =>
    session.current.call<T>(path, body),
  );
  const [scope, setScope] = useState<ClubScope | null>(null);
  const [engine, setEngine] = useState<SyncEngine | null>(null);
  const [state, setState] = useState<SyncState | null>(null);
  const [items, setItems] = useState<OpView[]>([]);
  const [feed, setFeed] = useState<MemoChange[]>([]);
  const [othersPending, setOthers] = useState(0);
  const accountId = s.me?.accountId ?? null;
  const borrowed = s.tokens?.sessionKind === 'borrowed';

  // Demande au navigateur de ne pas effacer les données locales sous pression d'espace.
  useEffect(() => {
    if ('storage' in navigator && 'persist' in navigator.storage)
      void navigator.storage.persist().catch(() => undefined);
  }, []);

  // Portée : club actif ; hors ligne (déverrouillage local), dernière portée connue de ce compte.
  useEffect(() => {
    const ctl = { live: true };
    void (async () => {
      if (!s.me || !accountId) {
        setScope(null);
        return;
      }
      const m = s.me.clubs.find((c) => c.clubId === s.me?.activeClubId);
      if (m) {
        const sc = { clubId: m.clubId, clubName: m.clubName, memberId: m.memberId, role: m.role };
        await outbox.setMeta(lastScopeKey(accountId), sc);
        if (ctl.live) setScope(sc);
      } else if (s.offline) {
        const sc = await outbox.getMeta<ClubScope>(lastScopeKey(accountId));
        if (ctl.live) setScope(sc ?? null);
      } else if (ctl.live) setScope(null);
    })();
    return () => {
      ctl.live = false;
    };
  }, [s.me, s.offline, accountId]);

  // Moteur : une instance par portée et par clé.
  useEffect(() => {
    const ctl = { live: true };
    setEngine(null);
    void (async () => {
      if (!accountId || !scope) return;
      const key = borrowed ? await outbox.borrowedKey(accountId) : s.accountKey;
      if (!key) return;
      const signing = await outbox.deviceKey(generateDeviceKey);
      const e = new SyncEngine({
        outbox,
        transport: new HttpTransport(() => callRef.current),
        accountId,
        clubId: scope.clubId,
        memberId: scope.memberId,
        deviceId: deviceId(),
        key,
        signing,
        lock: (fn) => withLock(`noctis-sync:${accountId}:${scope.clubId}`, fn),
        onChange: () => window.dispatchEvent(new Event('noctis-sync')),
      });
      e.setOnline(navigator.onLine && !s.offline);
      if (ctl.live) setEngine(e);
    })();
    return () => {
      ctl.live = false;
    };
  }, [accountId, scope, borrowed, s.accountKey, s.offline]);

  const reload = useCallback(async () => {
    const others = await outbox.accountsWithPending();
    let n = 0;
    for (const [a, c] of others) if (a !== accountId) n += c;
    setOthers(n);
    if (!engine) {
      setState(null);
      setItems([]);
      setFeed([]);
      return;
    }
    setState(await engine.state());
    setItems(await engine.list());
    setFeed(await engine.feed());
  }, [engine, accountId]);

  const flush = useCallback(async () => {
    if (!engine) return null;
    const r = await engine.flush();
    const st = await engine.state();
    reportNetwork(st.online);
    if (!r.error) {
      await outbox.purgeReceived(RECEIVED_KEEP_MS);
      await applyUpdateIfIdle();
    }
    await reload();
    return r;
  }, [engine, reload]);

  // Déclencheurs : ouverture, réseau, premier plan, toutes les 15 s, et toute modification locale.
  useEffect(() => {
    void reload();
    if (!engine) return;
    const ctl = { live: true };
    void (async () => {
      if (navigator.onLine && !s.offline) await engine.init();
      if (ctl.live) await flush();
    })();
    const onChange = () => void reload();
    const online = () => {
      engine.setOnline(true);
      void flush();
    };
    const offline = () => engine.setOnline(false);
    const visible = () => {
      if (document.visibilityState === 'visible') void flush();
    };
    window.addEventListener('noctis-sync', onChange);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    const timer = setInterval(() => {
      if (navigator.onLine) void flush();
    }, 15_000);
    return () => {
      ctl.live = false;
      window.removeEventListener('noctis-sync', onChange);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
      clearInterval(timer);
    };
  }, [engine, flush, reload, s.offline]);

  const status: SyncStatus = engine
    ? 'ready'
    : scope && !borrowed && !s.accountKey
      ? 'needs_pin'
      : 'off';

  const value = useMemo<Ctx>(
    () => ({
      status,
      scope,
      state,
      items,
      feed,
      othersPending,
      flush,
      async captureMemo(body) {
        if (!engine) throw new Error('Saisie indisponible');
        const env = await engine.capture('memo.create', {
          memoId: uuidv7(),
          body,
        });
        void flush();
        return env;
      },
      qrFor(id) {
        if (!engine) return Promise.reject(new Error('Saisie indisponible'));
        return engine.qrFor(id);
      },
      async relay(text) {
        if (!engine) return { status: 'invalid' as const };
        const r = await engine.relay(text);
        if (r.status === 'stored') void flush();
        return r;
      },
    }),
    [status, scope, state, items, feed, othersPending, flush, engine],
  );
  return <SyncCtx.Provider value={value}>{children}</SyncCtx.Provider>;
}
