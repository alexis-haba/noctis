/**
 * Moteur de synchronisation (étape 0.12). Indépendant du transport (D9) : HTTP en production, transport
 * simulé dans les essais, relais local plus tard.
 *
 * - Saisie : UUIDv7 + séquence de l'appareil dès la saisie, signature de l'appareil, chiffrement, puis
 *   stockage local ; aucune attente du réseau.
 * - Envoi exclusif (verrou) : à l'ouverture, au retour au premier plan, à l'événement « online », à intervalle
 *   régulier et sur « Réessayer ». Même opération renvoyée → même résultat (idempotence du serveur).
 * - Réponse : Reçue (appliquée), À vérifier (quarantaine ou refus), jamais supprimée sans accusé (D21).
 * - Flux de changements par curseur ; décalage d'horloge ; durée hors ligne (D10) ; mode « envoi seulement ».
 * - QR : une opération signée lue sur un autre appareil est vérifiée hors ligne, puis transmise telle quelle.
 */
import {
  envelopeSchema,
  PAYLOADS,
  withApprovalCode,
  type OperationEnvelope,
  type OperationType,
  type Payload,
} from '@noctis/domain';
import { scopeOf, seal, unseal, type OpView, type Outbox } from './outbox.ts';
import { decodeQr, encodeQr } from './compact.ts';
import {
  exportPublicKey,
  signEnvelope,
  uuidv7,
  verifyEnvelope,
  type MemoChange,
  type SignedOp,
  type SyncRequest,
  type SyncResponse,
  type WebKey,
  type WebKeyPair,
} from './protocol.ts';

/** Échec du transport. offline : rien n'est parti ; ambiguous : la requête a pu arriver (réponse perdue). */
export class TransportError extends Error {
  readonly kind: 'offline' | 'ambiguous' | 'refused';
  readonly code: string | undefined;
  constructor(kind: 'offline' | 'ambiguous' | 'refused', message: string, code?: string) {
    super(message);
    this.kind = kind;
    this.code = code;
  }
}

export interface Transport {
  sync(req: SyncRequest): Promise<SyncResponse>;
  /** Clés publiques des appareils des membres de l'établissement (vérification des QR hors ligne). */
  deviceKeys(): Promise<Record<string, string>>;
  registerDeviceKey(publicKey: string): Promise<void>;
}

/** Saisie refusée par l'appareil lui-même (D10, révocation) ; le message est affichable tel quel. */
export class CaptureRefused extends Error {
  readonly code: 'OFFLINE_TOO_LONG' | 'SEND_ONLY';
  constructor(code: 'OFFLINE_TOO_LONG' | 'SEND_ONLY', message: string) {
    super(message);
    this.code = code;
  }
}

export interface SyncState {
  /** Sur ce téléphone (pas encore partie). */
  local: number;
  /** Envoyée, sans réponse du serveur. */
  sent: number;
  received: number;
  review: number;
  lastContactAt: number | null;
  offlineUntil: number | null;
  /** D10 : au-delà de la durée hors ligne, lecture seule et envoi. */
  readOnly: boolean;
  mode: 'normal' | 'drain';
  clockOffsetMs: number;
  online: boolean;
  flushing: boolean;
  lastError: string | null;
}

export interface FlushReport {
  sent: number;
  received: number;
  review: number;
  replays: number;
  error: string | null;
}

export interface EngineOptions {
  outbox: Outbox;
  transport: Transport;
  accountId: string;
  clubId: string;
  memberId: string;
  deviceId: string;
  /** Clé du compte (coffre, protégée par le PIN ; ou clé locale d'un téléphone emprunté). */
  key: WebKey;
  signing: WebKeyPair;
  now?: () => number;
  /** Exclusion entre onglets (Web Locks dans le navigateur). */
  lock?: <T>(fn: () => Promise<T>) => Promise<T>;
  onChange?: () => void;
}

const KEYS_TTL_MS = 10 * 60_000;

/** Taille d'un envoi, bien en deçà de la limite du serveur (1 Mio). */
const MAX_BATCH_BYTES = 600_000;
/** D68 : opérations portant ou décidant des images, synchronisées indépendamment des opérations métier. */
const MEDIA_OPS = new Set(['product.photo', 'product.photo_refuse', 'catalog.propose']);

export class SyncEngine {
  readonly scope: string;
  private readonly o: EngineOptions;
  private readonly now: () => number;
  private chain: Promise<unknown> = Promise.resolve();
  private online = true;
  private flushing = false;
  private lastError: string | null = null;

  constructor(o: EngineOptions) {
    this.o = o;
    this.scope = scopeOf(o.accountId, o.clubId);
    this.now = o.now ?? Date.now;
  }

  private meta = (k: string) => `${k}:${this.scope}`;

  private lock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.o.lock) return this.o.lock(fn);
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private changed() {
    this.o.onChange?.();
  }

  setOnline(v: boolean): void {
    this.online = v;
    this.changed();
  }

  /** Enregistre la clé publique de l'appareil (une fois) et met en cache les clés des collègues. */
  async init(): Promise<void> {
    try {
      const pub = await exportPublicKey(this.o.signing.publicKey);
      if ((await this.o.outbox.getMeta<string>('deviceKeyRegistered')) !== pub) {
        await this.o.transport.registerDeviceKey(pub);
        await this.o.outbox.setMeta('deviceKeyRegistered', pub);
      }
      await this.refreshKeys(true);
    } catch (e) {
      if (!(e instanceof TransportError)) throw e;
    }
  }

  private async refreshKeys(force = false): Promise<void> {
    const at = await this.o.outbox.getMeta<number>(this.meta('deviceKeysAt'));
    if (!force && at && this.now() - at < KEYS_TTL_MS) return;
    const keys = await this.o.transport.deviceKeys();
    await this.o.outbox.setMeta(`deviceKeys:${this.o.clubId}`, keys);
    await this.o.outbox.setMeta(this.meta('deviceKeysAt'), this.now());
  }

  async state(): Promise<SyncState> {
    const rows = await this.o.outbox.list(this.scope, this.o.key).catch(() => [] as OpView[]);
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    const lastContactAt = (await this.o.outbox.getMeta<number>(this.meta('lastContact'))) ?? null;
    const offlineUntil = (await this.o.outbox.getMeta<number>(this.meta('offlineUntil'))) ?? null;
    return {
      local: count('local'),
      sent: count('sent'),
      received: count('received'),
      review: count('review'),
      lastContactAt,
      offlineUntil,
      readOnly: offlineUntil !== null && this.now() > offlineUntil,
      mode: (await this.o.outbox.getMeta<'normal' | 'drain'>(this.meta('mode'))) ?? 'normal',
      clockOffsetMs: (await this.o.outbox.getMeta<number>(this.meta('clockOffset'))) ?? 0,
      online: this.online,
      flushing: this.flushing,
      lastError: this.lastError,
    };
  }

  // ---------------------------------------------------------------- saisie
  /**
   * D34 : prépare et signe une opération SANS la mettre dans la boîte d'envoi (elle attend un accord).
   * Elle est conservée chiffrée sur ce téléphone ; `release` la remet dans la boîte d'envoi.
   */
  async prepare<T extends OperationType>(type: T, payload: Payload<T>): Promise<SignedOp> {
    const op = await this.sealed(type, payload);
    await this.saveView(`held:${op.env.id}`, op);
    return op;
  }
  /** Opération préparée remise à l'envoi (accord reçu) ; idempotent. */
  async release(operationId: string): Promise<OperationEnvelope | null> {
    const op = await this.loadView<SignedOp>(`held:${operationId}`);
    if (!op) return null;
    await this.o.outbox.put(this.scope, this.o.accountId, this.o.key, op);
    await this.o.outbox.deleteMeta(this.meta(`view:held:${operationId}`));
    this.changed();
    return op.env;
  }
  /**
   * D34 (code) : l'opération préparée reçoit le code dicté par le responsable, puis part. Même identifiant,
   * même séquence, même heure : seul le champ du code change (le code ne couvre pas son propre champ).
   */
  async releaseWithCode(operationId: string, code: string): Promise<OperationEnvelope | null> {
    const op = await this.loadView<SignedOp>(`held:${operationId}`);
    if (!op) return null;
    const env = withApprovalCode(op.env, code);
    const sig = await signEnvelope(this.o.signing.privateKey, env);
    await this.o.outbox.put(this.scope, this.o.accountId, this.o.key, { env, sig });
    await this.o.outbox.deleteMeta(this.meta(`view:held:${operationId}`));
    this.changed();
    return env;
  }
  /** Opération préparée abandonnée (refus, retrait, expiration) : jamais envoyée. */
  async discard(operationId: string): Promise<void> {
    await this.o.outbox.deleteMeta(this.meta(`view:held:${operationId}`));
  }

  async capture<T extends OperationType>(type: T, payload: Payload<T>): Promise<OperationEnvelope> {
    const op = await this.sealed(type, payload);
    await this.o.outbox.put(this.scope, this.o.accountId, this.o.key, op);
    this.changed();
    return op.env;
  }

  private async sealed<T extends OperationType>(type: T, payload: Payload<T>): Promise<SignedOp> {
    const st = await this.state();
    if (st.mode === 'drain')
      throw new CaptureRefused(
        'SEND_ONLY',
        'Nouvelles saisies bloquées sur cet appareil. Les saisies en attente sont tout de même transmises.',
      );
    if (st.readOnly)
      throw new CaptureRefused(
        'OFFLINE_TOO_LONG',
        'Hors ligne depuis trop longtemps : consultation et envoi seulement. Reconnectez-vous à Internet pour saisir à nouveau.',
      );
    const now = this.now();
    const env = envelopeSchema.parse({
      id: uuidv7(now),
      clubId: this.o.clubId,
      type,
      schemaVersion: 1,
      deviceId: this.o.deviceId,
      deviceSeq: await this.o.outbox.nextSeq(),
      memberId: this.o.memberId,
      occurredAt: new Date(now).toISOString(),
      clockOffsetMs: st.clockOffsetMs,
      capturedOffline: !this.online,
      source: 'app',
      payload: PAYLOADS[type].parse(payload),
    });
    const sig = await signEnvelope(this.o.signing.privateKey, env);
    return { env, sig };
  }

  // ---------------------------------------------------------------- envoi
  flush(): Promise<FlushReport> {
    return this.lock(() => this.flushNow());
  }

  private async flushNow(): Promise<FlushReport> {
    const report: FlushReport = { sent: 0, received: 0, review: 0, replays: 0, error: null };
    this.flushing = true;
    this.changed();
    try {
      const tried = new Set<string>();
      for (let round = 0; round < 50; round++) {
        const rows = await this.o.outbox.toSend(this.scope, 100);
        const ops: SignedOp[] = [];
        const before = new Map<string, string>();
        let bytes = 0;
        let cut = false;
        const read = [];
        for (const r of rows) {
          // Scellée par une autre clé : laissée intacte, elle partira avec la session qui la détient.
          const s = await this.o.outbox.tryRead(this.o.key, r);
          if (s) read.push({ r, s });
        }
        // D68 : les médias (photos, propositions) partent après les opérations métier, dans des lots à part.
        // (Une opération métier déjà tentée pendant cet envoi ne retient plus les médias.)
        const business = read.some((x) => !MEDIA_OPS.has(x.s.op.env.type) && !tried.has(x.r.id));
        for (const { r, s } of read) {
          if (business && MEDIA_OPS.has(s.op.env.type)) {
            cut = true;
            continue;
          }
          // D66 : lot borné en taille (photos) sous la limite du serveur ; le reste part au tour suivant.
          const size = JSON.stringify(s.op).length;
          if (ops.length > 0 && bytes + size > MAX_BATCH_BYTES) {
            cut = true;
            break;
          }
          bytes += size;
          ops.push(s.op);
          tried.add(r.id);
          before.set(r.id, r.status);
        }
        if (round > 0 && ops.length === 0) break;
        await this.o.outbox.setStatus([...before.keys()], 'sent', { attempt: true });
        this.changed();
        const cursor = (await this.o.outbox.getMeta<string>(this.meta('cursor'))) ?? null;
        let res: SyncResponse;
        try {
          res = await this.o.transport.sync({ operations: ops, cursor });
        } catch (e) {
          if (!(e instanceof TransportError)) throw e;
          // Rien n'est parti : retour à « Sur ce téléphone ». Réponse perdue : « Envoyée », renvoi plus tard.
          if (e.kind !== 'ambiguous')
            for (const [id, s] of before)
              if (s === 'local') await this.o.outbox.setStatus([id], 'local');
          this.online = e.kind !== 'offline';
          this.lastError = e.message;
          report.error = e.message;
          return report;
        }
        report.sent += ops.length;
        for (const r of res.results) {
          if (!before.has(r.id)) continue;
          const status = r.status === 'applied' ? 'received' : 'review';
          await this.o.outbox.setStatus([r.id], status, { errorCode: r.errorCode });
          if (r.message) await this.o.outbox.remember(this.o.key, r.id, r.message);
          if (status === 'received') report.received += 1;
          else report.review += 1;
          if (r.replay) report.replays += 1;
        }
        const now = this.now();
        await this.o.outbox.putChanges(this.scope, this.o.key, res.changes);
        await this.o.outbox.setMeta(this.meta('cursor'), res.cursor);
        await this.o.outbox.setMeta(this.meta('lastContact'), now);
        await this.o.outbox.setMeta(this.meta('offlineUntil'), Date.parse(res.offlineUntil));
        await this.o.outbox.setMeta(this.meta('mode'), res.mode);
        await this.o.outbox.setMeta(this.meta('clockOffset'), Date.parse(res.serverTime) - now);
        this.online = true;
        this.lastError = null;
        // Lot complet ou coupé par la taille : il en reste peut-être ; sinon tout est parti.
        if (rows.length < 100 && !cut) break;
      }
      await this.refreshKeys().catch(() => undefined);
      return report;
    } finally {
      this.flushing = false;
      this.changed();
    }
  }

  // ---------------------------------------------------------------- QR
  /** Texte du QR d'une saisie de cet appareil (opération signée, identique à celle qui sera envoyée). */
  async qrFor(id: string): Promise<string> {
    const row = await this.o.outbox.row(id);
    if (row?.scope !== this.scope) throw new Error('Saisie introuvable sur ce téléphone');
    return encodeQr((await this.o.outbox.read(this.o.key, row)).op);
  }

  /**
   * QR lu sur cet appareil : vérifié HORS LIGNE avec la clé publique de l'appareil d'origine, puis gardé pour
   * envoi. Un QR modifié est refusé ; un QR déjà lu n'est stocké qu'une fois.
   */
  async relay(
    text: string,
  ): Promise<
    | { status: 'stored' | 'duplicate'; env: OperationEnvelope }
    | { status: 'invalid' | 'other_club' | 'unknown_device'; env?: OperationEnvelope }
  > {
    const op = decodeQr(text);
    if (!op) return { status: 'invalid' };
    if (op.env.clubId !== this.o.clubId) return { status: 'other_club' };
    const deviceId = op.env.deviceId;
    let keys =
      (await this.o.outbox.getMeta<Record<string, string>>(`deviceKeys:${this.o.clubId}`)) ?? {};
    if (deviceId && !keys[deviceId]) {
      await this.refreshKeys(true).catch(() => undefined);
      keys =
        (await this.o.outbox.getMeta<Record<string, string>>(`deviceKeys:${this.o.clubId}`)) ?? {};
    }
    const pub = deviceId ? keys[deviceId] : undefined;
    if (!pub) return { status: 'unknown_device', env: op.env };
    if (!(await verifyEnvelope(pub, op.env, op.sig))) return { status: 'invalid', env: op.env };
    const status = await this.o.outbox.put(this.scope, this.o.accountId, this.o.key, op, {
      relayed: true,
    });
    this.changed();
    return { status, env: op.env };
  }

  // ---------------------------------------------------------------- vues copiées
  /** Copie locale CHIFFRÉE d'une vue lue sur le serveur (lecture hors ligne). */
  async saveView(name: string, value: unknown): Promise<void> {
    await this.o.outbox.setMeta(this.meta(`view:${name}`), await seal(this.o.key, value));
  }
  async loadView<T>(name: string): Promise<T | undefined> {
    const v = await this.o.outbox.getMeta<{ iv: Uint8Array; data: Uint8Array }>(
      this.meta(`view:${name}`),
    );
    if (!v) return undefined;
    try {
      return await unseal<T>(this.o.key, v.iv, v.data);
    } catch {
      return undefined;
    }
  }

  list(): Promise<OpView[]> {
    return this.o.outbox.list(this.scope, this.o.key);
  }
  feed(): Promise<MemoChange[]> {
    return this.o.outbox.changes(this.scope, this.o.key);
  }
}
