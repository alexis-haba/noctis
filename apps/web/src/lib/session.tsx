// État d'authentification de l'application (D11, D35, S06).
// - Session personnelle : jeton de rafraîchissement chiffré dans le coffre local par la clé K (PIN).
//   Avant la création du PIN, il vit seulement dans l'onglet (sessionStorage).
// - Téléphone emprunté : rien n'est mémorisé (mémoire seulement), pas de PIN, fin avec la soirée.
// - Une seule session par compte : SESSION_REPLACED mène à l'écran « Session remplacée ».
import { DEFAULT_COUNTRY, fromE164, type PhoneValue } from '@noctis/domain';
import { approvalCodeFor, DEFAULT_SECURITY_POLICY, type OperationEnvelope } from '@noctis/domain';
import { DeviceVault, type VaultRecord } from '@noctis/sync';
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
import { api, ApiFailure } from './api.ts';
import { deviceId, platform, ROLE_LABEL } from './device.ts';
import { reportNetwork } from './online.ts';
import { go } from './router.tsx';

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  scope: 'full' | 'mfa_setup';
  sessionKind: 'personal' | 'borrowed';
  replacedOtherDevice?: boolean;
}
/** D39 : identifiants vérifiés, session active sur un autre appareil : confirmation demandée (maquette 169). */
export interface ReplaceRequired {
  confirmRequired: 'replace_session';
  displayName: string;
  ticket: string;
  expiresAt: string;
  otherSession: { platform: string; kind: 'personal' | 'borrowed'; lastUsedAt: string };
}
export interface PendingReplace extends ReplaceRequired {
  phone: string;
  borrowed: boolean;
  isPlatform: boolean;
}
export interface Membership {
  clubId: string;
  clubName: string;
  memberId: string;
  status: string;
  role: string | null;
  demo: boolean;
}
export interface Me {
  accountId: string;
  displayName: string;
  deviceId: string;
  scope: 'full' | 'mfa_setup';
  sessionKind: 'personal' | 'borrowed';
  activeClubId: string | null;
  clubs: Membership[];
  email?: string | null;
  emailVerified?: boolean;
}
export interface SessionState {
  tokens: Tokens | null;
  me: Me | null;
  /** Déverrouillée hors ligne : données locales seulement, jetons à renouveler au retour du réseau. */
  offline: boolean;
  /** Le compte est-il du personnel de la plateforme (Super Admin) ? */
  platform: boolean;
}

const PENDING = 'noctis.session';
const LAST_PHONE = 'noctis.lastPhone';
export const vault = new DeviceVault();
const empty: SessionState = { tokens: null, me: null, offline: false, platform: false };

interface Ctx extends SessionState {
  ready: boolean;
  profiles: VaultRecord[];
  replacedOtherDevice: boolean;
  /** D39 : connexion en attente de « Remplacer la session ». */
  pendingReplace: PendingReplace | null;
  /** Renvoie 'confirm' quand une session est active ailleurs : rien n'est fermé avant confirmation. */
  login(input: {
    phone: string;
    password: string;
    borrowed: boolean;
    totp?: string;
  }): Promise<Tokens | 'confirm'>;
  confirmReplace(): Promise<Tokens>;
  cancelReplace(): void;
  reloadMe(): Promise<void>;
  activate(input: { invitationToken: string; password: string; phone?: string }): Promise<void>;
  createPin(pin: string): Promise<void>;
  /**
   * D34 : code d'accord à usage unique pour UNE opération, calculé sur cet appareil (même hors ligne).
   * null : appareil sans clé d'accord (PIN créé avant cette version, ou téléphone emprunté).
   */
  approvalCode(env: OperationEnvelope, permissionKey: string): Promise<string | null>;
  unlock(accountId: string, pin: string): Promise<{ offline: boolean }>;
  selectClub(clubId: string): Promise<void>;
  logout(): Promise<void>;
  /** Verrouille sans se déconnecter : le PIN sera redemandé ; rien n'est effacé (maquette 169). */
  lock(): void;
  /** Clé du compte (coffre déverrouillé par le PIN) : chiffre les saisies locales ; null avant le PIN. */
  accountKey: CryptoKey | null;
  /** Dernier compte de la session (écran « Session remplacée » : saisies restées sur ce téléphone). */
  lastAccountId: string | null;
  call<T>(path: string, body?: unknown): Promise<T>;
  refreshProfiles(): Promise<void>;
  roleLine(): string;
}

const SessionCtx = createContext<Ctx | null>(null);
export function useSession(): Ctx {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('SessionProvider manquant');
  return c;
}

/** Dernier numéro utilisé sur ce téléphone (E.164 ; ancien format : chiffres guinéens nationaux). */
export function lastPhone(): PhoneValue {
  const v = localStorage.getItem(LAST_PHONE) ?? '';
  if (!v) return { country: DEFAULT_COUNTRY, national: '' };
  return v.startsWith('+') ? fromE164(v) : { country: 'GN', national: v };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>(empty);
  const [ready, setReady] = useState(false);
  const [profiles, setProfiles] = useState<VaultRecord[]>([]);
  const [replaced, setReplaced] = useState(false);
  const [pendingReplace, setPendingReplace] = useState<PendingReplace | null>(null);
  const key = useRef<CryptoKey | null>(null);
  const [accountKey, setAccountKey] = useState<CryptoKey | null>(null);
  const setKey = useCallback((k: CryptoKey | null) => {
    key.current = k;
    setAccountKey(k);
  }, []);
  const [lastAccountId, setLastAccountId] = useState<string | null>(null);
  useEffect(() => {
    if (state.me?.accountId) setLastAccountId(state.me.accountId);
  }, [state.me?.accountId]);
  const stateRef = useRef(state);
  stateRef.current = state;

  const refreshProfiles = useCallback(async () => {
    setProfiles(await vault.profiles());
  }, []);

  const persist = useCallback(async (s: SessionState) => {
    setState(s);
    const t = s.tokens;
    if (!t || t.sessionKind === 'borrowed') {
      sessionStorage.removeItem(PENDING);
      return;
    }
    const accountId = s.me?.accountId;
    if (key.current && accountId) {
      await vault.storeRefresh(accountId, key.current, t.refreshToken);
      sessionStorage.removeItem(PENDING);
    } else sessionStorage.setItem(PENDING, JSON.stringify({ tokens: t, platform: s.platform }));
  }, []);

  const handleAuthError = useCallback((e: unknown) => {
    if (!(e instanceof ApiFailure)) return;
    if (e.offline) reportNetwork(false);
    if (e.code === 'SESSION_REPLACED') {
      setKey(null);
      setState(empty);
      sessionStorage.removeItem(PENDING);
      go('/session-remplacee', { replace: true });
    } else if (
      e.code === 'SESSION_ENDED' ||
      e.code === 'SESSION_REVOKED' ||
      e.code === 'SESSION_PASSWORD_RESET' ||
      e.code === 'ACCOUNT_DISABLED'
    ) {
      setKey(null);
      setState(empty);
      sessionStorage.removeItem(PENDING);
      go(`/connexion?raison=${e.code}`, { replace: true });
    }
  }, []);

  /** Appel authentifié avec renouvellement automatique du jeton d'accès. */
  const call = useCallback(
    async <T,>(path: string, body?: unknown): Promise<T> => {
      const s = stateRef.current;
      let t = s.tokens;
      if (!t) throw new ApiFailure(401, 'UNAUTHENTICATED', 'Authentification requise');
      // Déverrouillée hors ligne : pas encore de jeton d'accès ; on le renouvelle au retour du réseau.
      if (!t.accessToken && t.refreshToken) {
        try {
          const next = await api<Tokens>('/auth/refresh', {
            body: { refreshToken: t.refreshToken },
          });
          reportNetwork(true);
          let fresh: SessionState = { ...stateRef.current, tokens: next };
          try {
            const me = await api<Me>('/me', { token: next.accessToken });
            fresh = { ...fresh, me, offline: false };
          } catch {
            /* accès limité (appareil retiré…) : on garde l'état local, l'envoi reste possible */
          }
          stateRef.current = fresh;
          await persist(fresh);
          t = next;
        } catch (e) {
          handleAuthError(e);
          throw e;
        }
      }
      try {
        const r = await api<T>(path, {
          token: t.accessToken,
          ...(body === undefined ? {} : { body }),
        });
        reportNetwork(true);
        return r;
      } catch (e) {
        if (e instanceof ApiFailure && e.code === 'SESSION_EXPIRED') {
          try {
            const next = await api<Tokens>('/auth/refresh', {
              body: { refreshToken: t.refreshToken },
            });
            await persist({ ...stateRef.current, tokens: next });
            return await api<T>(path, {
              token: next.accessToken,
              ...(body === undefined ? {} : { body }),
            });
          } catch (e2) {
            handleAuthError(e2);
            throw e2;
          }
        }
        handleAuthError(e);
        throw e;
      }
    },
    [handleAuthError, persist],
  );

  const loadMe = useCallback(async (tokens: Tokens, isPlatform: boolean): Promise<SessionState> => {
    const me = await api<Me>('/me', { token: tokens.accessToken });
    return { tokens, me, offline: false, platform: isPlatform || tokens.scope === 'mfa_setup' };
  }, []);

  // Démarrage : session de l'onglet, sinon comptes enrôlés (PIN), sinon connexion.
  useEffect(() => {
    void (async () => {
      await refreshProfiles();
      const raw = sessionStorage.getItem(PENDING);
      if (raw) {
        try {
          const saved = JSON.parse(raw) as { tokens: Tokens; platform: boolean };
          setState(await loadMe(saved.tokens, saved.platform));
        } catch (e) {
          sessionStorage.removeItem(PENDING);
          handleAuthError(e);
        }
      }
      setReady(true);
    })();
  }, [handleAuthError, loadMe, refreshProfiles]);

  // Retour au premier plan : vérifier que la session n'a pas été remplacée ou fermée.
  useEffect(() => {
    const check = () => {
      if (
        document.visibilityState === 'visible' &&
        stateRef.current.tokens &&
        !stateRef.current.offline
      )
        void call('/me').catch(() => undefined);
    };
    document.addEventListener('visibilitychange', check);
    const t = setInterval(check, 30_000);
    return () => {
      document.removeEventListener('visibilitychange', check);
      clearInterval(t);
    };
  }, [call]);

  /** Suite commune d'une connexion réussie (directe ou après « Remplacer la session »). */
  const afterLogin = useCallback(
    async (tokens: Tokens, o: { phone: string; borrowed: boolean; isPlatform: boolean }) => {
      reportNetwork(true);
      if (!o.borrowed) localStorage.setItem(LAST_PHONE, o.phone);
      setKey(null);
      setReplaced(tokens.replacedOtherDevice === true);
      const isPlatform = o.isPlatform || tokens.scope === 'mfa_setup';
      const s = await loadMe(tokens, isPlatform);
      // Un compte déjà enrôlé ici avec PIN : la clé locale reste valable, le PIN sera redemandé au prochain verrouillage.
      await persist({
        ...s,
        platform: isPlatform || (s.me?.clubs.length === 0 && tokens.sessionKind === 'personal'),
      });
      return tokens;
    },
    [loadMe, persist],
  );

  const login: Ctx['login'] = useCallback(
    async ({ phone, password, borrowed, totp }) => {
      const r = await api<Tokens | ReplaceRequired>('/auth/login', {
        body: {
          phone,
          password,
          deviceId: deviceId(),
          platform: platform(),
          borrowed,
          ...(totp ? { totp } : {}),
        },
      });
      reportNetwork(true);
      const isPlatform = Boolean(totp);
      if ('confirmRequired' in r) {
        setPendingReplace({ ...r, phone, borrowed, isPlatform });
        return 'confirm';
      }
      setPendingReplace(null);
      return afterLogin(r, { phone, borrowed, isPlatform });
    },
    [afterLogin],
  );

  const confirmReplace: Ctx['confirmReplace'] = useCallback(async () => {
    const p = pendingReplace;
    if (!p) throw new ApiFailure(401, 'LOGIN_TICKET_INVALID', 'Demande expirée : reconnectez-vous');
    const tokens = await api<Tokens>('/auth/login/confirm', {
      body: { ticket: p.ticket, deviceId: deviceId() },
    });
    setPendingReplace(null);
    return afterLogin(tokens, p);
  }, [afterLogin, pendingReplace]);

  const cancelReplace = useCallback(() => {
    setPendingReplace(null);
  }, []);

  const reloadMe = useCallback(async () => {
    const t = stateRef.current.tokens;
    if (t?.accessToken) setState(await loadMe(t, stateRef.current.platform));
  }, [loadMe]);

  const activate: Ctx['activate'] = useCallback(
    async ({ invitationToken, password, phone }) => {
      const tokens = await api<Tokens>('/auth/activate', {
        body: {
          invitationToken,
          password,
          deviceId: deviceId(),
          platform: platform(),
          ...(phone ? { phone } : {}),
        },
      });
      setKey(null);
      setReplaced(tokens.replacedOtherDevice === true);
      await persist(await loadMe(tokens, false));
    },
    [loadMe, persist],
  );

  const roleLine = useCallback(() => {
    const me = stateRef.current.me;
    if (!me) return '';
    if (stateRef.current.platform) return 'Plateforme NOCTIS';
    const m = me.clubs.find((c) => c.clubId === me.activeClubId) ?? me.clubs[0];
    return m ? `${ROLE_LABEL[m.role ?? ''] ?? 'Membre'} · ${m.clubName}` : '';
  }, []);

  /** Clé d'accord reçue en base64url → octets. */
  const base64urlBytes = (t: string) =>
    Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
  const approvalCode: Ctx['approvalCode'] = useCallback(async (env, permissionKey) => {
    const s = stateRef.current;
    const me = s.me;
    const m = me?.clubs.find((c) => c.clubId === me.activeClubId);
    if (!me || !m || !key.current || env.clubId !== m.clubId) return null;
    const secret = await vault.readApprovalKey(me.accountId, key.current).catch(() => null);
    if (!secret) return null;
    return approvalCodeFor(base64urlBytes(secret), env, {
      permissionKey,
      approverMemberId: m.memberId,
    });
  }, []);

  const createPin: Ctx['createPin'] = useCallback(
    async (pin) => {
      const s = stateRef.current;
      if (!s.tokens || !s.me)
        throw new ApiFailure(401, 'UNAUTHENTICATED', 'Authentification requise');
      const r = await call<{ approvalKey?: string }>('/device/pin', { pin });
      const k = await vault.enrol(
        { accountId: s.me.accountId, displayName: s.me.displayName, subtitle: roleLine() },
        pin,
      );
      setKey(k);
      await vault.storeRefresh(s.me.accountId, k, s.tokens.refreshToken);
      if (r.approvalKey) await vault.storeApprovalKey(s.me.accountId, k, r.approvalKey);
      sessionStorage.removeItem(PENDING);
      await refreshProfiles();
    },
    [call, refreshProfiles, roleLine],
  );

  const unlock: Ctx['unlock'] = useCallback(
    async (accountId, pin) => {
      const max = DEFAULT_SECURITY_POLICY.pinMaxFailures;
      try {
        // En ligne, le serveur fait foi (compteur et blocage D35).
        const tokens = await api<Tokens>('/auth/pin/unlock', {
          body: { accountId, deviceId: deviceId(), pin },
        });
        reportNetwork(true);
        const local = await vault.unlock(accountId, pin, max);
        setKey(local.ok ? local.key : null);
        const s = await loadMe(tokens, false);
        await persist(s);
        if (local.ok) await vault.storeRefresh(accountId, local.key, tokens.refreshToken);
        return { offline: false };
      } catch (e) {
        if (!(e instanceof ApiFailure)) throw e;
        if (e.code === 'PIN_INVALID') {
          const local = await vault.unlock(accountId, pin, max);
          throw new ApiFailure(401, 'PIN_INVALID', 'PIN incorrect', {
            remaining: !local.ok && local.reason === 'invalid' ? local.remaining : undefined,
          });
        }
        if (e.code === 'PIN_LOCKED') {
          await vault.markLocked(accountId);
          await refreshProfiles();
          throw e;
        }
        if (
          e.code === 'SESSION_REPLACED' ||
          e.code === 'SESSION_REVOKED' ||
          e.code === 'DEVICE_REVOKED'
        ) {
          handleAuthError(e);
          throw e;
        }
        if (!e.offline) throw e;
        // Hors ligne : déverrouillage local (la première connexion, elle, a exigé Internet).
        reportNetwork(false);
        const local = await vault.unlock(accountId, pin, max);
        if (!local.ok) {
          await refreshProfiles();
          if (local.reason === 'locked')
            throw new ApiFailure(
              423,
              'PIN_LOCKED',
              'PIN bloqué : connectez-vous avec votre mot de passe dès le retour du réseau',
            );
          if (local.reason === 'not_enrolled')
            throw new ApiFailure(401, 'PIN_NOT_SET', 'Aucun PIN sur ce téléphone pour ce compte');
          throw new ApiFailure(401, 'PIN_INVALID', 'PIN incorrect', {
            remaining: 'remaining' in local ? local.remaining : 0,
          });
        }
        setKey(local.key);
        const refreshToken = (await vault.readRefresh(accountId, local.key)) ?? '';
        setState({
          tokens: {
            accessToken: '',
            refreshToken,
            accessExpiresAt: new Date(0).toISOString(),
            scope: 'full',
            sessionKind: 'personal',
          },
          me: {
            accountId,
            displayName: local.record.displayName,
            deviceId: deviceId(),
            scope: 'full',
            sessionKind: 'personal',
            activeClubId: null,
            clubs: [],
          },
          offline: true,
          platform: false,
        });
        return { offline: true };
      }
    },
    [handleAuthError, loadMe, persist, refreshProfiles],
  );

  const selectClub: Ctx['selectClub'] = useCallback(
    async (clubId) => {
      await call('/session/club', { clubId });
      const t = stateRef.current.tokens;
      if (t) await persist(await loadMe(t, false));
    },
    [call, loadMe, persist],
  );

  const logout: Ctx['logout'] = useCallback(async () => {
    try {
      if (stateRef.current.tokens?.accessToken) await call('/auth/logout', {});
    } catch {
      /* la session locale est fermée de toute façon */
    }
    setKey(null);
    sessionStorage.removeItem(PENDING);
    setState(empty);
    go('/connexion', { replace: true });
  }, [call]);

  const lock = useCallback(() => {
    // Le jeton reste dans le coffre (chiffré par K) ; les saisies restent sur ce téléphone.
    setKey(null);
    sessionStorage.removeItem(PENDING);
    setState(empty);
    go('/deverrouiller', { replace: true });
  }, [setKey]);

  const value = useMemo<Ctx>(
    () => ({
      ...state,
      lock,
      accountKey,
      lastAccountId,
      ready,
      profiles,
      replacedOtherDevice: replaced,
      pendingReplace,
      login,
      confirmReplace,
      cancelReplace,
      reloadMe,
      activate,
      createPin,
      approvalCode,
      unlock,
      selectClub,
      logout,
      call,
      refreshProfiles,
      roleLine,
    }),
    [
      state,
      lock,
      accountKey,
      lastAccountId,
      ready,
      profiles,
      replaced,
      pendingReplace,
      login,
      confirmReplace,
      cancelReplace,
      reloadMe,
      activate,
      createPin,
      approvalCode,
      unlock,
      selectClub,
      logout,
      call,
      refreshProfiles,
      roleLine,
    ],
  );
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
