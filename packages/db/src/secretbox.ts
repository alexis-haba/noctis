// Chiffrement des secrets stockés en base (clé d'accord des appareils, secret TOTP) : AES-256-GCM.
// La clé du serveur vient de NOCTIS_SERVER_KEY (production) ou de .local/secrets/server-key (développement).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { localSecret } from './config.ts';

let cached: Buffer | undefined;
function serverKey(): Buffer {
  cached ??= createHash('sha256')
    .update(process.env['NOCTIS_SERVER_KEY'] ?? localSecret('server-key'))
    .digest();
  return cached;
}

/** Format : version (1 octet) ‖ nonce (12) ‖ étiquette (16) ‖ chiffré. `aad` lie le secret à son usage. */
export function seal(plain: Uint8Array, aad: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', serverKey(), iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}

export function open(sealed: Uint8Array, aad: string): Buffer {
  const b = Buffer.from(sealed);
  if (b[0] !== 1) throw new Error('Format de secret inconnu');
  const d = createDecipheriv('aes-256-gcm', serverKey(), b.subarray(1, 13));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(13, 29));
  return Buffer.concat([d.update(b.subarray(29)), d.final()]);
}
