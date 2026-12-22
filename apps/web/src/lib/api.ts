// Client HTTP de l'API (relayée sous /api par le serveur de l'application). Erreurs : { error: { code, message } }.
import { reportMaintenance, reportServiceOk } from './maintenance.ts';

export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown> | undefined;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
  get offline(): boolean {
    return this.code === 'OFFLINE';
  }
  /** D64 : service suspendu pour maintenance ; les saisies restent sur le téléphone. */
  get maintenance(): boolean {
    return this.code === 'MAINTENANCE';
  }
}

export interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
}

export async function api<T>(path: string, o: CallOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
      },
      ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
      cache: 'no-store',
      ...(o.signal ? { signal: o.signal } : {}),
    });
  } catch {
    throw new ApiFailure(0, 'OFFLINE', 'Pas de connexion Internet');
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const e = (body as { error?: { code?: string; message?: string } } | null)?.error;
    if (!e && res.status >= 502) throw new ApiFailure(0, 'OFFLINE', 'Serveur injoignable');
    const { code, message, ...extra } = (e ?? {}) as Record<string, unknown>;
    // D64 : maintenance de la plateforme, jamais présentée comme une perte de réseau.
    if (code === 'MAINTENANCE')
      reportMaintenance({
        message: typeof message === 'string' ? message : 'Maintenance en cours',
        startsAt: typeof extra['startsAt'] === 'string' ? extra['startsAt'] : '',
        endsAt: typeof extra['endsAt'] === 'string' ? extra['endsAt'] : '',
      });
    throw new ApiFailure(
      res.status,
      typeof code === 'string' ? code : `HTTP_${String(res.status)}`,
      typeof message === 'string' ? message : 'Erreur inattendue',
      extra,
    );
  }
  if (path.startsWith('/club')) reportServiceOk();
  return body as T;
}

export const errorText = (e: unknown): string =>
  e instanceof ApiFailure ? e.message : 'Une erreur inattendue est survenue. Réessayez.';
