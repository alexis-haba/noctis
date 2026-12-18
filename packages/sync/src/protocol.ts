// Protocole de synchronisation (étape 0.12), commun au téléphone et au serveur, sans dépendance au navigateur
// (Web Crypto, présent dans Node 24 et dans les navigateurs). Aucun transport ici : voir engine.ts (D9).
// - Chaque opération est signée par la clé de son appareil d'origine (ECDSA P-256) : un QR relayé par un
//   autre appareil, ou modifié en chemin, se vérifie hors ligne puis sur le serveur.
// - La signature couvre l'identité de l'opération (id, club) et tout son sens (empreinte d'idempotence).
import { canonicalJson, envelopeSchema, type OperationEnvelope } from '@noctis/domain';

const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;
/** Types des clés dérivés de crypto.subtle : identiques dans le navigateur et dans Node (sans lib DOM). */
export type WebKey = Awaited<ReturnType<(typeof crypto.subtle)['importKey']>>;
export interface WebKeyPair {
  privateKey: WebKey;
  publicKey: WebKey;
}
const SIG = { name: 'ECDSA', hash: 'SHA-256' } as const;

/** UUIDv7 attribué sur l'appareil dès la saisie, même hors ligne (invariant 3, D12). */
export function uuidv7(now = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  const ts = BigInt(now);
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function toB64url(bytes: Uint8Array): string {
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Contenu signé : identité + sens de l'opération. La voie d'arrivée (source) et le décalage n'en font pas partie. */
export function signedContent(env: OperationEnvelope): string {
  return canonicalJson({
    id: env.id,
    clubId: env.clubId,
    type: env.type,
    schemaVersion: env.schemaVersion,
    memberId: env.memberId,
    deviceId: env.deviceId,
    deviceSeq: env.deviceSeq,
    occurredAt: new Date(env.occurredAt).toISOString(),
    capturedOffline: env.capturedOffline,
    payload: env.payload,
  });
}

/** Paire de clés de l'appareil : la clé privée n'est jamais exportable. */
export async function generateDeviceKey(): Promise<WebKeyPair> {
  return crypto.subtle.generateKey(ALG, false, ['sign', 'verify']);
}
export async function exportPublicKey(k: WebKey): Promise<string> {
  return toB64url(new Uint8Array(await crypto.subtle.exportKey('spki', k)));
}
export function importPublicKey(spki: string): Promise<WebKey> {
  return crypto.subtle.importKey('spki', fromB64url(spki), ALG, true, ['verify']);
}
export async function signEnvelope(privateKey: WebKey, env: OperationEnvelope): Promise<string> {
  const sig = await crypto.subtle.sign(
    SIG,
    privateKey,
    new TextEncoder().encode(signedContent(env)),
  );
  return toB64url(new Uint8Array(sig));
}
export async function verifyEnvelope(
  publicKey: string | WebKey,
  env: OperationEnvelope,
  sig: string,
): Promise<boolean> {
  try {
    const k = typeof publicKey === 'string' ? await importPublicKey(publicKey) : publicKey;
    return await crypto.subtle.verify(
      SIG,
      k,
      fromB64url(sig),
      new TextEncoder().encode(signedContent(env)),
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- échange avec le serveur
export interface SignedOp {
  env: OperationEnvelope;
  sig: string;
}
export interface SyncRequest {
  operations: SignedOp[];
  /** Curseur du flux de changements (numéro de réception), null au premier appel. */
  cursor: string | null;
}
export type ResultStatus = 'applied' | 'rejected' | 'quarantined';
export interface SyncResult {
  id: string;
  status: ResultStatus;
  errorCode: string | null;
  /** Déjà reçue : réponse rejouée, sans nouvel effet. */
  replay: boolean;
  message?: string;
}
export interface MemoChange {
  kind: 'memo';
  id: string;
  seq: number;
  body: string;
  authorId: string;
  authorName: string;
  writtenAt: string;
  source: string;
  relayedByName: string | null;
  /** D41 (étape 1.9) : consigne prioritaire ; soirée visée (null : consigne générale). */
  priority?: boolean;
  nightId?: string | null;
}
export interface SyncResponse {
  results: SyncResult[];
  changes: MemoChange[];
  cursor: string;
  /** Heure du serveur : décalage de l'horloge du téléphone (invariant 9). */
  serverTime: string;
  /** D10 : au-delà, lecture seule et envoi. */
  offlineUntil: string;
  /** « drain » : appareil révoqué ou membre retiré : envoi des saisies en attente seulement (D21). */
  mode: 'normal' | 'drain';
}

// ---------------------------------------------------------------- QR signé
export const QR_PREFIX = 'NX1:';

/** Opération signée → QR `NX1:` (JSON en base64url). Toujours lu ; écrit seulement en repli de `NX2:`. */
export function encodeQr1(op: SignedOp): string {
  return QR_PREFIX + toB64url(new TextEncoder().encode(JSON.stringify(op)));
}

/** Texte lu → opération signée, ou null si ce n'est pas un QR NOCTIS valide (la signature se vérifie à part). */
export function decodeQr1(text: string): SignedOp | null {
  const t = text.trim();
  if (!t.startsWith(QR_PREFIX)) return null;
  try {
    const raw = JSON.parse(new TextDecoder().decode(fromB64url(t.slice(QR_PREFIX.length)))) as {
      env?: unknown;
      sig?: unknown;
    };
    const env = envelopeSchema.safeParse(raw.env);
    if (!env.success || typeof raw.sig !== 'string' || !/^[A-Za-z0-9_-]{40,200}$/.test(raw.sig))
      return null;
    return { env: env.data, sig: raw.sig };
  } catch {
    return null;
  }
}
