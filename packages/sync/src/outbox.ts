/**
 * Boîte d'envoi de l'appareil (étape 0.12, D21) — IndexedDB via Dexie.
 *
 * - Isolée par (compte, établissement) : la « portée ». Le contenu de chaque saisie est CHIFFRÉ par la clé
 *   du compte (clé K du coffre, protégée par le PIN) : sur un téléphone prêté, une autre personne ne lit rien.
 * - Seules quelques métadonnées restent en clair (identifiant, état, numéro de séquence, dates) : de quoi
 *   compter les saisies en attente sans déverrouiller, jamais leur contenu.
 * - États : local (« Sur ce téléphone ») → sent (« Envoyée ») → received (« Reçue ») ou review (« À vérifier »).
 *   Rien n'est supprimé avant l'accusé de réception du serveur (purge des seules saisies reçues).
 * - La séquence par appareil est attribuée dès la saisie et ne revient jamais en arrière.
 */
import { Dexie, type Table } from 'dexie';
import type { OperationEnvelope } from '@noctis/domain';
import type { MemoChange, SignedOp, WebKey, WebKeyPair } from './protocol.ts';

export type OpStatus = 'local' | 'sent' | 'received' | 'review';

export interface OutboxRow {
  id: string;
  scope: string;
  accountId: string;
  seq: number;
  type: string;
  status: OpStatus;
  /** Saisie d'une autre personne lue par QR et transmise par cet appareil. */
  relayed: boolean;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  errorCode: string | null;
  iv: Uint8Array;
  data: Uint8Array;
  /** D44 : contenu effacé après confirmation ; seule la référence reste (contre les doublons). */
  purgedAt?: number;
}

interface FeedRow {
  scope: string;
  id: string;
  seq: number;
  iv: Uint8Array;
  data: Uint8Array;
}
interface MetaRow {
  key: string;
  value: unknown;
}
interface KeyRow {
  id: string;
  key: WebKey;
}

class OutboxDb extends Dexie {
  ops!: Table<OutboxRow, string>;
  feed!: Table<FeedRow, [string, string]>;
  meta!: Table<MetaRow, string>;
  keys!: Table<KeyRow, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({
      ops: 'id, scope, accountId, status, [scope+seq]',
      feed: '[scope+id], scope, [scope+seq]',
      meta: 'key',
      keys: 'id',
    });
  }
}

/** D44 : durée de conservation des références d'une saisie effacée (contre les doublons). */
export const REFERENCE_KEEP_MS = 30 * 86_400_000;

const enc = new TextEncoder();
const dec = new TextDecoder();
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer;

export async function seal(
  key: WebKey,
  value: unknown,
): Promise<{ iv: Uint8Array; data: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: buf(iv) },
      key,
      enc.encode(JSON.stringify(value)),
    ),
  );
  return { iv, data };
}
export async function unseal<T>(key: WebKey, iv: Uint8Array, data: Uint8Array): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(iv) }, key, buf(data));
  return JSON.parse(dec.decode(plain)) as T;
}

export const scopeOf = (accountId: string, clubId: string) => `${accountId}:${clubId}`;

/** Ce qu'une saisie garde chiffré : l'opération signée et le dernier message du serveur. */
export interface OpSecret {
  op: SignedOp;
  message?: string;
}

export interface OpView {
  id: string;
  seq: number;
  type: string;
  status: OpStatus;
  relayed: boolean;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  errorCode: string | null;
  env: OperationEnvelope;
  message?: string;
}

export class Outbox {
  private readonly db: OutboxDb;
  constructor(opts: { dbName?: string } = {}) {
    this.db = new OutboxDb(opts.dbName ?? 'noctis-outbox');
  }
  close(): void {
    this.db.close();
  }

  // ---------------------------------------------------------------- métadonnées
  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.db.meta.get(key))?.value as T | undefined;
  }
  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.meta.put({ key, value });
  }
  async deleteMeta(key: string): Promise<void> {
    await this.db.meta.delete(key);
  }

  /** Séquence par appareil : strictement croissante, attribuée dans une transaction (jamais réutilisée). */
  async nextSeq(): Promise<number> {
    return this.db.transaction('rw', this.db.meta, async () => {
      const cur = ((await this.db.meta.get('deviceSeq'))?.value as number | undefined) ?? 0;
      await this.db.meta.put({ key: 'deviceSeq', value: cur + 1 });
      return cur + 1;
    });
  }

  /**
   * Clé locale d'une session SANS PIN (téléphone emprunté) : non exportable, gardée sur l'appareil pour que
   * les saisies survivent à une fermeture forcée (D21). Limite : elle n'est pas protégée par un PIN.
   */
  async borrowedKey(accountId: string): Promise<WebKey> {
    const id = `borrowed:${accountId}`;
    const hit = await this.db.keys.get(id);
    if (hit) return hit.key;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await this.db.keys.put({ id, key });
    return key;
  }

  /** Clé de signature de l'appareil (créée une fois, jamais exportable). */
  async deviceKey(create: () => Promise<WebKeyPair>): Promise<WebKeyPair> {
    const priv = await this.db.keys.get('device:private');
    const pub = await this.db.keys.get('device:public');
    if (priv && pub) return { privateKey: priv.key, publicKey: pub.key };
    const pair = await create();
    await this.db.keys.bulkPut([
      { id: 'device:private', key: pair.privateKey },
      { id: 'device:public', key: pair.publicKey },
    ]);
    return pair;
  }

  // ---------------------------------------------------------------- saisies
  async put(
    scope: string,
    accountId: string,
    key: WebKey,
    op: SignedOp,
    opts: { relayed?: boolean } = {},
  ): Promise<'stored' | 'duplicate'> {
    const sealed = await seal(key, { op } satisfies OpSecret);
    return this.db.transaction('rw', this.db.ops, async () => {
      if (await this.db.ops.get(op.env.id)) return 'duplicate' as const;
      const now = Date.now();
      await this.db.ops.add({
        id: op.env.id,
        scope,
        accountId,
        seq: op.env.deviceSeq ?? 0,
        type: op.env.type,
        status: 'local',
        relayed: opts.relayed === true,
        createdAt: now,
        updatedAt: now,
        attempts: 0,
        errorCode: null,
        ...sealed,
      });
      return 'stored' as const;
    });
  }

  /** Saisies à envoyer (sur ce téléphone ou envoyées sans réponse), dans l'ordre de saisie. */
  async toSend(scope: string, limit = 100): Promise<OutboxRow[]> {
    const rows = await this.db.ops
      .where('scope')
      .equals(scope)
      .filter((r) => r.status === 'local' || r.status === 'sent')
      .toArray();
    return rows.sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq).slice(0, limit);
  }

  async setStatus(
    ids: string[],
    status: OpStatus,
    extra: { errorCode?: string | null; attempt?: boolean } = {},
  ): Promise<void> {
    await this.db.transaction('rw', this.db.ops, async () => {
      for (const id of ids) {
        const r = await this.db.ops.get(id);
        if (!r) continue;
        await this.db.ops.put({
          ...r,
          status,
          updatedAt: Date.now(),
          attempts: r.attempts + (extra.attempt ? 1 : 0),
          ...(extra.errorCode !== undefined ? { errorCode: extra.errorCode } : {}),
        });
      }
    });
  }

  async remember(key: WebKey, id: string, message: string): Promise<void> {
    const r = await this.db.ops.get(id);
    if (!r) return;
    const s = await unseal<OpSecret>(key, r.iv, r.data);
    const sealed = await seal(key, { ...s, message } satisfies OpSecret);
    await this.db.ops.put({ ...r, ...sealed });
  }

  row(id: string): Promise<OutboxRow | undefined> {
    return this.db.ops.get(id);
  }

  async read(key: WebKey, row: OutboxRow): Promise<OpSecret> {
    return unseal<OpSecret>(key, row.iv, row.data);
  }

  /** Déchiffre une saisie ; `null` si elle a été scellée par une autre clé (elle reste intacte, D21). */
  async tryRead(key: WebKey, row: OutboxRow): Promise<OpSecret | null> {
    try {
      return await unseal<OpSecret>(key, row.iv, row.data);
    } catch {
      return null;
    }
  }

  /**
   * Saisies d'une portée lisibles avec cette clé. Une saisie scellée par une autre clé (autre personne sur un
   * téléphone prêté, session avant PIN) n'est ni montrée ni modifiée : elle reste comptée par `unconfirmed`.
   */
  async list(scope: string, key: WebKey): Promise<OpView[]> {
    const rows = await this.db.ops.where('scope').equals(scope).toArray();
    const out: OpView[] = [];
    for (const r of rows.sort((a, b) => b.createdAt - a.createdAt)) {
      const s = await this.tryRead(key, r);
      if (!s) continue;
      out.push({
        id: r.id,
        seq: r.seq,
        type: r.type,
        status: r.status,
        relayed: r.relayed,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        attempts: r.attempts,
        errorCode: r.errorCode,
        env: s.op.env,
        ...(s.message ? { message: s.message } : {}),
      });
    }
    return out;
  }

  /** Comptage SANS clé : saisies non confirmées par le serveur (pour bloquer une mise à jour, prévenir…). */
  /** D65 : dernier échange réussi d'un compte sur cet appareil (tous clubs), sans clé : une date seulement. */
  async lastContactOf(accountId: string): Promise<number | null> {
    const rows = await this.db.meta.where('key').startsWith(`lastContact:${accountId}:`).toArray();
    const at = rows.map((r) => r.value).filter((v): v is number => typeof v === 'number');
    return at.length ? Math.max(...at) : null;
  }

  async unconfirmed(filter: { accountId?: string; scope?: string } = {}): Promise<number> {
    return this.db.ops
      .filter(
        (r) =>
          (r.status === 'local' || r.status === 'sent') &&
          (filter.accountId === undefined || r.accountId === filter.accountId) &&
          (filter.scope === undefined || r.scope === filter.scope),
      )
      .count();
  }

  /** Comptes ayant des saisies non confirmées sur cet appareil (téléphone prêté : rien n'est perdu). */
  async accountsWithPending(): Promise<Map<string, number>> {
    const m = new Map<string, number>();
    await this.db.ops
      .filter((r) => r.status === 'local' || r.status === 'sent')
      .each((r) => m.set(r.accountId, (m.get(r.accountId) ?? 0) + 1));
    return m;
  }

  /**
   * D44 : effacement local APRÈS confirmation définitive du serveur (« Reçue » = enregistrée en base centrale).
   * - Le contenu chiffré est effacé, mais une RÉFÉRENCE (identifiant, état, date) est gardée : un QR relu ou une
   *   copie retrouvée est reconnu comme doublon (« Déjà lue »). Les références tombent après `referenceMs`.
   * - Jamais : une saisie « Sur ce téléphone », « Envoyée » ou « À vérifier » (en attente ou en conflit, D21).
   * - `accountId` limite l'effacement à un compte (téléphone emprunté : effacement immédiat, délai 0).
   */
  async purgeReceived(
    olderThanMs: number,
    opts: { accountId?: string; referenceMs?: number } = {},
  ): Promise<number> {
    const now = Date.now();
    const limit = now - olderThanMs;
    const mine = (r: OutboxRow) => opts.accountId === undefined || r.accountId === opts.accountId;
    const empty = new Uint8Array(0);
    let n = 0;
    await this.db.transaction('rw', this.db.ops, async () => {
      const rows = await this.db.ops
        .filter(
          (r) => r.status === 'received' && r.data.length > 0 && r.updatedAt <= limit && mine(r),
        )
        .toArray();
      for (const r of rows) await this.db.ops.put({ ...r, iv: empty, data: empty, purgedAt: now });
      n = rows.length;
      const refLimit = now - (opts.referenceMs ?? REFERENCE_KEEP_MS);
      await this.db.ops
        .filter((r) => r.status === 'received' && r.purgedAt !== undefined && r.purgedAt < refLimit)
        .delete();
    });
    return n;
  }

  /** Téléphone emprunté, fin de session : copies locales du flux (données du club) effacées pour ce compte. */
  /** Fin d'une session empruntée : flux du club et vues de service copiées (chiffrées) effacés. */
  async purgeFeed(scope: string): Promise<void> {
    await this.db.feed.where('scope').equals(scope).delete();
    await this.db.meta
      .where('key')
      .startsWith('view:')
      .and((m) => m.key.endsWith(`:${scope}`))
      .delete();
  }

  // ---------------------------------------------------------------- flux de changements (chiffré)
  async putChanges(scope: string, key: WebKey, changes: MemoChange[]): Promise<void> {
    for (const c of changes) {
      const sealed = await seal(key, c);
      await this.db.feed.put({ scope, id: c.id, seq: c.seq, ...sealed });
    }
  }
  async changes(scope: string, key: WebKey): Promise<MemoChange[]> {
    const rows = await this.db.feed.where('scope').equals(scope).toArray();
    const out: MemoChange[] = [];
    for (const r of rows.sort((a, b) => b.seq - a.seq))
      out.push(await unseal<MemoChange>(key, r.iv, r.data));
    return out;
  }
}
