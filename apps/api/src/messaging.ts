// D38 : envoi de messages (SMS, e-mail) par un fournisseur interchangeable. Le fournisseur actif de chaque
// canal est une version de platform.messaging_setting publiée par le Super Admin (jamais modifiée).
// Les secrets d'un fournisseur réel restent dans l'environnement du serveur, jamais dans la base.
// Le fournisseur simulé n'envoie rien : il dépose le message dans un fichier local (.local/messages),
// et il est REFUSÉ hors développement et tests (aucun envoi silencieusement perdu en production).
import type pg from 'pg';
import { ApiError } from './errors.ts';

export type Channel = 'sms' | 'email';

export interface OutgoingMessage {
  channel: Channel;
  /** Numéro E.164 ou adresse e-mail. */
  to: string;
  subject?: string;
  text: string;
  /** Usage, pour le fichier simulé et les statistiques (jamais le contenu dans les journaux). */
  purpose: 'recovery' | 'email_verify';
}

export interface SendReceipt {
  provider: string;
  simulated: boolean;
  providerMessageId: string;
}

export interface MessageProvider {
  readonly name: string;
  readonly channel: Channel;
  readonly simulated: boolean;
  send(m: OutgoingMessage): Promise<SendReceipt>;
}

/** Fournisseurs connus par canal (ce que l'écran du Super Admin peut proposer). */
export const KNOWN_PROVIDERS: Record<Channel, readonly string[]> = {
  sms: ['simulated', 'orange_sms'],
  email: ['simulated'],
};

export type ProviderFactory = (
  channel: Channel,
  settings: Record<string, unknown>,
) => MessageProvider;

// ---------------------------------------------------------------- fournisseur simulé
export class SimulatedProvider implements MessageProvider {
  readonly name = 'simulated';
  readonly simulated = true;
  readonly channel: Channel;
  private readonly sink: (m: OutgoingMessage & { at: string; id: string }) => void;
  private seq = 0;
  constructor(channel: Channel, sink: (m: OutgoingMessage & { at: string; id: string }) => void) {
    this.channel = channel;
    this.sink = sink;
  }
  send(m: OutgoingMessage): Promise<SendReceipt> {
    this.seq += 1;
    const id = `sim-${Date.now().toString(36)}-${String(this.seq)}`;
    this.sink({ ...m, at: new Date().toISOString(), id });
    return Promise.resolve({ provider: this.name, simulated: true, providerMessageId: id });
  }
}

// ---------------------------------------------------------------- Orange SMS API (Guinée)
/**
 * API SMS d'Orange Developer, offre « SMS Guinée Conakry » (envois vers tous les opérateurs guinéens).
 * Jeton OAuth 2 (client_credentials), puis demande d'envoi sortante. Non activé : il faut un contrat,
 * un compte développeur et un lot de SMS acheté (D38). Les identifiants viennent de l'environnement.
 */
export interface OrangeSmsConfig {
  clientId: string;
  clientSecret: string;
  /** Numéro expéditeur au format tel:+224…, fourni par Orange avec le contrat. */
  senderAddress: string;
  /** Nom affiché à la place du numéro, s'il est autorisé par le contrat. */
  senderName?: string;
  baseUrl?: string;
}

export class OrangeSmsProvider implements MessageProvider {
  readonly name = 'orange_sms';
  readonly channel = 'sms' as const;
  readonly simulated = false;
  private readonly cfg: OrangeSmsConfig;
  private readonly fetchFn: typeof fetch;
  private token: { value: string; until: number } | null = null;
  constructor(cfg: OrangeSmsConfig, fetchFn: typeof fetch = fetch) {
    this.cfg = cfg;
    this.fetchFn = fetchFn;
  }
  private get base() {
    return this.cfg.baseUrl ?? 'https://api.orange.com';
  }
  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now() + 30_000) return this.token.value;
    const basic = Buffer.from(`${this.cfg.clientId}:${this.cfg.clientSecret}`).toString('base64');
    const r = await this.fetchFn(`${this.base}/oauth/v3/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: 'grant_type=client_credentials',
    });
    if (!r.ok) throw new Error(`Orange : jeton refusé (${String(r.status)})`);
    const j = (await r.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error('Orange : jeton absent');
    this.token = { value: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }
  async send(m: OutgoingMessage): Promise<SendReceipt> {
    const token = await this.accessToken();
    const sender = this.cfg.senderAddress;
    const r = await this.fetchFn(
      `${this.base}/smsmessaging/v1/outbound/${encodeURIComponent(sender)}/requests`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          outboundSMSMessageRequest: {
            address: `tel:${m.to}`,
            senderAddress: sender,
            ...(this.cfg.senderName ? { senderName: this.cfg.senderName } : {}),
            outboundSMSTextMessage: { message: m.text },
          },
        }),
      },
    );
    if (r.status !== 201) throw new Error(`Orange : envoi refusé (${String(r.status)})`);
    const j = (await r.json()) as { outboundSMSMessageRequest?: { resourceURL?: string } };
    const url = j.outboundSMSMessageRequest?.resourceURL ?? '';
    return {
      provider: this.name,
      simulated: false,
      providerMessageId: url.split('/').pop() ?? '',
    };
  }
}

// ---------------------------------------------------------------- choix du fournisseur actif
export interface MessagingOptions {
  /** Fabriques disponibles sur ce serveur (un fournisseur sans identifiants n'y figure pas). */
  factories: Partial<Record<string, ProviderFactory>>;
  /** Vrai seulement en développement et en tests. */
  allowSimulated: boolean;
}

export class Messaging {
  private readonly pool: pg.Pool;
  private readonly o: MessagingOptions;
  private readonly now: () => number;
  private readonly cache = new Map<string, MessageProvider>();
  constructor(pool: pg.Pool, o: MessagingOptions, now: () => number = Date.now) {
    this.pool = pool;
    this.o = o;
    this.now = now;
  }

  /** Version en vigueur pour un canal ; sans version publiée : le fournisseur simulé. */
  async current(
    channel: Channel,
  ): Promise<{ version: number; provider: string; settings: Record<string, unknown> }> {
    const r = await this.pool.query<{
      version: number;
      provider: string;
      settings: Record<string, unknown>;
    }>(
      `SELECT version, provider, settings FROM platform.messaging_setting
        WHERE channel = $1 AND effective_from <= $2 ORDER BY effective_from DESC, version DESC LIMIT 1`,
      [channel, new Date(this.now())],
    );
    return r.rows[0] ?? { version: 0, provider: 'simulated', settings: {} };
  }

  /** Fournisseurs utilisables sur ce serveur, par canal (pour l'écran du Super Admin). */
  available(channel: Channel): string[] {
    return KNOWN_PROVIDERS[channel].filter(
      (p) => this.o.factories[p] && (p !== 'simulated' || this.o.allowSimulated),
    );
  }

  async provider(channel: Channel): Promise<MessageProvider> {
    const cur = await this.current(channel);
    const key = `${channel}:${String(cur.version)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const factory = this.o.factories[cur.provider];
    if (!factory || (cur.provider === 'simulated' && !this.o.allowSimulated))
      throw new ApiError(
        503,
        'MESSAGING_UNAVAILABLE',
        channel === 'sms'
          ? "L'envoi de SMS est momentanément indisponible. Utilisez une autre méthode de récupération."
          : "L'envoi d'e-mails est momentanément indisponible. Utilisez une autre méthode de récupération.",
      );
    const p = factory(channel, cur.settings);
    this.cache.set(key, p);
    return p;
  }

  async send(m: OutgoingMessage): Promise<SendReceipt> {
    const p = await this.provider(m.channel);
    try {
      return await p.send(m);
    } catch {
      throw new ApiError(
        503,
        'MESSAGING_FAILED',
        "Le message n'a pas pu être envoyé. Réessayez dans un instant ou utilisez une autre méthode.",
      );
    }
  }
}
