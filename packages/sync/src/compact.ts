/**
 * QR compact `NX2:` (Lot 1, D50 — complément de D45).
 *
 * But : qu'une commande courante tienne dans UN SEUL QR, le découpage restant exceptionnel, sans rien
 * changer aux garanties : la saisie reste signée par l'appareil d'origine et la signature est vérifiée sur
 * le contenu RECONSTRUIT, exactement comme pour `NX1:`. La compression ne fait que changer l'écriture :
 * - l'enveloppe est écrite en JSON canonique (clés triées) ;
 * - chaque UUID canonique (36 caractères) devient 16 octets ;
 * - le tout est compressé (deflate brut, dictionnaire des clés usuelles) ;
 * - la signature ECDSA P-256 est gardée en binaire brut (64 octets au lieu de 86 caractères) ;
 * - les octets sont écrits en Base45 (RFC 9285), que le QR code en mode alphanumérique : 5,5 bits par
 *   caractère au lieu de 8 en mode octet.
 *
 * Toute enveloppe qui ne se reconstruit pas à l'identique est écrite en `NX1:` (repli, jamais d'altération).
 */
import { deflateSync, inflateSync } from 'fflate';
import { canonicalJson, envelopeSchema } from '@noctis/domain';
import { decodeQr1, encodeQr1, fromB64url, toB64url, type SignedOp } from './protocol.ts';

export const QR2_PREFIX = 'NX2:';
const VERSION = 1;
const SIG_BYTES = 64;
const UUID = /"([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})"/g;
/** Repère d'un UUID remplacé : un caractère de contrôle n'apparaît jamais brut dans un JSON. */
const MARK = '\u0001';
/** Repère suivi du rang sur deux caractères (0x30 à 0x6f). */
const SLOT = new RegExp(`${MARK}([0-o])([0-o])`, 'g');
const MAX_UUIDS = 4000;

/** Clés et valeurs fréquentes : le dictionnaire raccourcit surtout les saisies courtes. */
const DICTIONARY = new TextEncoder().encode(
  [
    '{"capturedOffline":false,"clockOffsetMs":0,"clubId":,"deviceId":,"deviceSeq":,"id":,"memberId":',
    ',"occurredAt":"2026-12-16T23:00:00.000Z","payload":{',
    '"counterId":,"discountAuthorization":,"lines":[{"lineId":,"qty":1,"saleFormatId":,"unitDiscountFg":',
    '}],"nightId":,"orderId":,"tab":{"customerLabel":"","isNew":true,"tableId":,"tabId":}',
    '"allocations":[{"amountFg":,"lineId":}],"method":"cash","paymentId":,"reference":',
    '"transferId":,"kind":"cash_handover","fromShiftId":,"toShiftId":,"amountFg":',
    '"decisions":[{"accept":true,"lineId":,"reason":}],"deliveries":[{"deliveryId":,"lineId":,"qty":1}]',
    '"memoId":,"body":,"shareId":,"requestId":,"accept":false',
    '},"schemaVersion":1,"source":"qr","type":"order.create"',
    '"type":"line.decide","type":"line.deliver","type":"payment.record","type":"sale.direct"',
    '"type":"money.transfer.declare","type":"tab.share_request","type":"memo.create"',
  ].join(''),
);

// ------------------------------------------------------------------------------------- Base45
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

export function toBase45(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 2) {
    const a = bytes[i] ?? 0;
    if (i + 1 < bytes.length) {
      let n = a * 256 + (bytes[i + 1] ?? 0);
      const c = n % 45;
      n = (n - c) / 45;
      const d = n % 45;
      const e = (n - d) / 45;
      out += B45.charAt(c) + B45.charAt(d) + B45.charAt(e);
    } else {
      out += B45.charAt(a % 45) + B45.charAt(Math.floor(a / 45));
    }
  }
  return out;
}

export function fromBase45(text: string): Uint8Array | null {
  const v = Array.from({ length: text.length }, (_, i) => B45.indexOf(text.charAt(i)));
  if (v.some((x) => x < 0) || text.length % 3 === 1) return null;
  const out: number[] = [];
  for (let i = 0; i < v.length; i += 3) {
    const c = v[i] ?? 0;
    const d = v[i + 1] ?? 0;
    if (i + 2 < v.length) {
      const n = c + d * 45 + (v[i + 2] ?? 0) * 2025;
      if (n > 0xffff) return null;
      out.push(n >> 8, n & 0xff);
    } else {
      const n = c + d * 45;
      if (n > 0xff) return null;
      out.push(n);
    }
  }
  return Uint8Array.from(out);
}

// ------------------------------------------------------------------------------------- Codage
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Opération signée → `NX2:…`, ou null si l'écriture compacte ne se relit pas à l'identique. */
export function encodeQr2(op: SignedOp): string | null {
  const sig = fromB64url(op.sig);
  if (sig.length !== SIG_BYTES) return null;
  const json = canonicalJson(op.env);
  if (json.includes(MARK)) return null;
  const ids: string[] = [];
  const index = new Map<string, number>();
  const template = json.replace(
    UUID,
    (_m, a: string, b: string, c: string, d: string, e: string) => {
      const u = a + b + c + d + e;
      let k = index.get(u);
      if (k === undefined) {
        k = ids.length;
        index.set(u, k);
        ids.push(u);
      }
      // Rang sur deux caractères (base 64 décalée) : jamais un caractère de contrôle.
      return MARK + String.fromCharCode(0x30 + (k >> 6), 0x30 + (k & 63));
    },
  );
  if (ids.length > MAX_UUIDS) return null;
  const text = new TextEncoder().encode(template);
  const body = new Uint8Array(2 + ids.length * 16 + text.length);
  body[0] = ids.length >> 8;
  body[1] = ids.length & 0xff;
  ids.forEach((u, i) => {
    for (let j = 0; j < 16; j++) body[2 + i * 16 + j] = parseInt(u.slice(j * 2, j * 2 + 2), 16);
  });
  body.set(text, 2 + ids.length * 16);
  const packed = deflateSync(body, { level: 9, dictionary: DICTIONARY });
  const bytes = new Uint8Array(1 + SIG_BYTES + packed.length);
  bytes[0] = VERSION;
  bytes.set(sig, 1);
  bytes.set(packed, 1 + SIG_BYTES);
  const out = QR2_PREFIX + toBase45(bytes);
  // Garde : la relecture doit redonner exactement la même saisie et la même signature.
  const back = decodeQr2(out);
  if (back?.sig !== op.sig || canonicalJson(back.env) !== json) return null;
  return out;
}

/**
 * Nettoie un texte lu : espaces en tête et fins de ligne du lecteur seulement. Une espace finale
 * appartient à l'alphabet base45 (NX2) : la retirer corromprait la saisie.
 */
export function scannedText(text: string): string {
  return text.replace(/^\s+/, '').replace(/[\r\n\t\0]+$/, '');
}

/** `NX2:…` → opération signée (la signature se vérifie à part, sur l'enveloppe reconstruite). */
export function decodeQr2(text: string): SignedOp | null {
  const t = scannedText(text);
  if (!t.startsWith(QR2_PREFIX)) return null;
  try {
    const bytes = fromBase45(t.slice(QR2_PREFIX.length));
    if (!bytes || bytes.length < 1 + SIG_BYTES + 2 || bytes[0] !== VERSION) return null;
    const sig = toB64url(bytes.slice(1, 1 + SIG_BYTES));
    const body = inflateSync(bytes.slice(1 + SIG_BYTES), { dictionary: DICTIONARY });
    const count = ((body[0] ?? 0) << 8) | (body[1] ?? 0);
    if (count > MAX_UUIDS || body.length < 2 + count * 16) return null;
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const h = hex(body.slice(2 + i * 16, 2 + (i + 1) * 16));
      ids.push(
        `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`,
      );
    }
    const template = new TextDecoder('utf-8', { fatal: true }).decode(body.slice(2 + count * 16));
    const state = { missing: false };
    const json = template.replace(SLOT, (_m, a: string, b: string) => {
      const u = ids[((a.charCodeAt(0) - 0x30) << 6) | (b.charCodeAt(0) - 0x30)];
      if (u === undefined) state.missing = true;
      return JSON.stringify(u ?? '');
    });
    if (state.missing || json.includes(MARK)) return null;
    const env = envelopeSchema.safeParse(JSON.parse(json));
    if (!env.success) return null;
    return { env: env.data, sig };
  } catch {
    return null;
  }
}

/** Opération signée → texte du QR : `NX2:` compact, sinon `NX1:`. */
export function encodeQr(op: SignedOp): string {
  return encodeQr2(op) ?? encodeQr1(op);
}

/** Texte lu (`NX2:` ou `NX1:`) → opération signée, ou null. La signature se vérifie à part. */
export function decodeQr(text: string): SignedOp | null {
  return scannedText(text).startsWith(QR2_PREFIX) ? decodeQr2(text) : decodeQr1(text);
}
