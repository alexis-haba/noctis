// Synchronisation hors ligne (étape 0.12) côté application.
// - Une portée par compte et par club ; les saisies sont chiffrées par la clé du compte (PIN) ou, sur un
//   téléphone emprunté, par une clé locale non exportable propre au compte (D11, D21).
// - Chaque saisie est signée par la clé de l'appareil : son QR peut être relayé par un collègue (D9).
// - Envoi : à l'ouverture, au retour au premier plan, au retour du réseau, toutes les 15 s et sur « Réessayer ».
//   Un seul onglet envoie à la fois (Web Locks). Purge locale seulement après accusé du serveur (D21).
import type { OperationEnvelope, OperationType, Payload } from '@noctis/domain';
import {
  generateDeviceKey,
  scopeOf,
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
  /** Stockage du navigateur presque plein (≥ 90 %) : prévenir avant qu'une saisie soit refusée. */
  storageLow: boolean;
  flush(): Promise<FlushReport | null>;
  captureMemo(
    body: string,
    opts?: { priority?: boolean; nightId?: string },
  ): Promise<OperationEnvelope>;
  /** Saisie métier (Lot 1) : identifiant dès la saisie, signée, chiffrée, envoyée dès que possible. */
  capture<T extends OperationType>(type: T, payload: Payload<T>): Promise<OperationEnvelope>;
  /** D34 : opération préparée (signée, gardée chiffrée ici) qui part qu'avec l'accord du responsable. */
  prepare<T extends OperationType>(type: T, payload: Payload<T>): Promise<OperationEnvelope>;
  /** Accord reçu : l'opération préparée part ; refus, retrait ou expiration : elle est abandonnée. */
  release(operationId: string): Promise<boolean>;
  discard(operationId: string): Promise<void>;
  /** D34 (code) : opération préparée complétée par le code du responsable, puis envoyée. */
  releaseWithCode(operationId: string, code: string): Promise<boolean>;
  /** Copie locale chiffrée d'une vue (lecture hors ligne). */
  saveView(name: string, value: unknown): Promise<void>;
  loadView<T>(name: string): Promise<T | undefined>;
  qrFor(id: string): Promise<string>;
  relay(text: string): ReturnType<SyncEngine['relay']>;
}

const SyncCtx = createContext<Ctx | null>(null);
export function useSync(): Ctx {
  const c = useContext(SyncCtx);
  if (!c) throw new Error('SyncProvider manquant');
  return c;
}

/** Stockage saturé : la saisie n'a PAS été enregistrée ; les saisies déjà enregistrées restent intactes. */
function storageError(e: unknown): Error | null {
  const name = (e as { name?: unknown } | null)?.name;
  const inner = (e as { inner?: { name?: unknown } } | null)?.inner?.name;
  return name === 'QuotaExceededError' || inner === 'QuotaExceededError'
    ? new Error(
        'Stockage du téléphone plein : cette saisie n’a pas été enregistrée. Libérez de l’espace (photos, vidéos), puis recommencez. Vos saisies déjà enregistrées sont conservées.',
      )
    : null;
}
async function isStorageLow(): Promise<boolean> {
  if (!('storage' in navigator) || !('estimate' in navigator.storage)) return false;
  const { usage, quota } = await navigator.storage.estimate().catch(() => ({ usage: 0, quota: 0 }));
  return Boolean(quota && usage !== undefined && usage / quota >= 0.9);
}

const lastScopeKey = (accountId: string) => `lastScope:${accountId}`;
/** D44 : contenu d'une saisie confirmée gardé 24 h ; sur un téléphone emprunté, effacé dès la confirmation. */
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
  const [storageLow, setStorageLow] = useState(false);
  const accountId = s.me?.accountId ?? null;
  const borrowed = s.tokens?.sessionKind === 'borrowed';

  // Demande au navigateur de ne pas effacer les données locales sous pression d'espace.
  useEffect(() => {
    if ('storage' in navigator && 'persist' in navigator.storage)
      void navigator.storage.persist().catch(() => undefined);
  }, []);

  // D44 : fin d'une session sur téléphone emprunté → copies confirmées et flux du club effacés pour ce compte.
  // Les saisies en attente ou à vérifier restent, chiffrées, jusqu'à leur envoi (D21).
  const lastBorrowed = useRef<{ accountId: string; scope: string | null } | null>(null);
  useEffect(() => {
    if (borrowed && accountId) {
      lastBorrowed.current = {
        accountId,
        scope: scope ? scopeOf(accountId, scope.clubId) : (lastBorrowed.current?.scope ?? null),
      };
      return;
    }
    const ended = lastBorrowed.current;
    if (!ended || accountId === ended.accountId) return;
    lastBorrowed.current = null;
    void (async () => {
      await outbox.purgeReceived(0, { accountId: ended.accountId });
      if (ended.scope) await outbox.purgeFeed(ended.scope);
    })();
  }, [borrowed, accountId, scope]);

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
    setStorageLow(await isStorageLow());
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
    if (r.received || r.review)
      window.dispatchEvent(new CustomEvent('noctis-flushed', { detail: r }));
    const st = await engine.state();
    reportNetwork(st.online);
    if (!r.error) {
      if (borrowed && accountId) await outbox.purgeReceived(0, { accountId });
      else await outbox.purgeReceived(RECEIVED_KEEP_MS);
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
      storageLow,
      flush,
      async captureMemo(body, opts = {}) {
        if (!engine) throw new Error('Saisie indisponible');
        try {
          const env = await engine.capture('memo.create', {
            memoId: uuidv7(),
            body,
            ...(opts.nightId ? { nightId: opts.nightId } : {}),
            ...(opts.priority ? { priority: true } : {}),
          });
          void flush();
          return env;
        } catch (e) {
          throw storageError(e) ?? e;
        }
      },
      async capture(type, payload) {
        if (!engine) throw new Error('Saisie indisponible : déverrouillez votre session');
        try {
          const env = await engine.capture(type, payload);
          void flush();
          return env;
        } catch (e) {
          throw storageError(e) ?? e;
        }
      },
      async prepare(type, payload) {
        if (!engine) throw new Error('Saisie indisponible : déverrouillez votre session');
        try {
          return (await engine.prepare(type, payload)).env;
        } catch (e) {
          throw storageError(e) ?? e;
        }
      },
      async release(operationId) {
        if (!engine) return false;
        const env = await engine.release(operationId);
        if (env) void flush();
        return env !== null;
      },
      async releaseWithCode(operationId, code) {
        if (!engine) return false;
        const env = await engine.releaseWithCode(operationId, code);
        if (env) void flush();
        return env !== null;
      },
      async discard(operationId) {
        if (engine) await engine.discard(operationId);
      },
      async saveView(name, value) {
        if (engine) await engine.saveView(name, value).catch(() => undefined);
      },
      async loadView<T>(name: string) {
        return engine ? engine.loadView<T>(name) : undefined;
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
    [status, scope, state, items, feed, othersPending, storageLow, flush, engine],
  );
  return <SyncCtx.Provider value={value}>{children}</SyncCtx.Provider>;
}
