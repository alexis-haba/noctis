// Primitives d'identité : argon2id (natif Node 24), jetons opaques, TOTP (RFC 6238), base32.
import { argon2, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { truncateDigits } from '@noctis/domain';

// OWASP (2025) : argon2id, m = 19 MiB, t = 2, p = 1.
interface ArgonParams {
  memory: number;
  passes: number;
  parallelism: number;
  tagLength: number;
}
const ARGON: ArgonParams = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 };

function argon(message: string, nonce: Buffer, p: ArgonParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message, nonce, ...p }, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });
}

/** Format PHC : $argon2id$v=19$m=…,t=…,p=…$sel$empreinte */
export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await argon(secret, salt, ARGON);
  return `$argon2id$v=19$m=${ARGON.memory},t=${ARGON.passes},p=${ARGON.parallelism}$${salt.toString('base64url')}$${h.toString('base64url')}`;
}

export async function verifySecret(secret: string, phc: string): Promise<boolean> {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(phc);
  if (!m) return false;
  const expected = Buffer.from(m[5] ?? '', 'base64url');
  const h = await argon(secret, Buffer.from(m[4] ?? '', 'base64url'), {
    memory: Number(m[1]),
    passes: Number(m[2]),
    parallelism: Number(m[3]),
    tagLength: expected.length,
  });
  return h.length === expected.length && timingSafeEqual(h, expected);
}

/** Empreinte factice : vérifier un compte inexistant coûte le même temps (pas d'énumération). */
let dummy: Promise<string> | undefined;
export const dummyHash = () => (dummy ??= hashSecret(randomBytes(16).toString('hex')));

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Jeton opaque ; le préfixe permet de le reconnaître (et de le masquer) dans un texte. */
export const newToken = (prefix: 'nat' | 'nrt' | 'nin' | 'nrc' | 'nlt') =>
  `${prefix}_${randomBytes(32).toString('base64url')}`;

// ---------- Mots de passe et PIN ----------
const COMMON = new Set([
  'motdepasse',
  'motdepasse1',
  'password123',
  'azertyuiop',
  'qwertyuiop',
  '1234567890',
  '0123456789',
  'conakry2026',
  'noctis2026',
  'guinee2026',
]);
/** D35 : longueur minimale selon la politique (15 si le mot de passe est le seul facteur). */
export function passwordProblem(pw: string, minLength: number): string | null {
  if (pw.length < minLength) return `Au moins ${String(minLength)} caractères`;
  if (pw.length > 128) return 'Au plus 128 caractères';
  if (COMMON.has(pw.toLowerCase()) || /^(.)\1+$/.test(pw)) return 'Mot de passe trop courant';
  return null;
}
export function pinProblem(pin: string): string | null {
  if (!/^[0-9]{6}$/.test(pin)) return 'Le PIN compte 6 chiffres';
  if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin))
    return 'PIN trop simple';
  return null;
}

// ---------- Base32 (RFC 4648) et TOTP (RFC 6238, HMAC-SHA1, 6 chiffres, 30 s) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31] ?? '';
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31] ?? '';
  return out;
}
export function fromBase32(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('base32 invalide');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const TOTP_STEP_S = 30;
export const totpStep = (nowMs: number) => Math.floor(nowMs / 1000 / TOTP_STEP_S);
export function totpAt(secret: Uint8Array, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  return truncateDigits(createHmac('sha1', secret).update(msg).digest(), 6);
}
/** Renvoie le pas accepté (fenêtre ±1), ou null. */
export function verifyTotp(secret: Uint8Array, code: string, nowMs: number): number | null {
  const s = totpStep(nowMs);
  for (const step of [s, s - 1, s + 1]) {
    const exp = Buffer.from(totpAt(secret, step));
    const got = Buffer.from(code);
    if (exp.length === got.length && timingSafeEqual(exp, got)) return step;
  }
  return null;
}
