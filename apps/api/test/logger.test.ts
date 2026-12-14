import { describe, expect, it } from 'vitest';
import { redact, scrubText } from '../src/logger.ts';

describe('masquage des journaux (invariant 15)', () => {
  it('masque numéros, codes, jetons et empreintes, sans abîmer adresses ni identifiants', () => {
    expect(scrubText('appel du +224622000101 et du 622 00 01 01')).toBe(
      'appel du [numéro] et du [numéro]',
    );
    expect(scrubText('PIN 482917 saisi')).toBe('PIN [code] saisi');
    expect(scrubText('jeton nat_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')).toBe('jeton [jeton]');
    expect(scrubText('Bearer abc.def')).toBe('Bearer [jeton]');
    expect(scrubText('$argon2id$v=19$m=19456,t=2,p=1$c2Fs$aGFzaA')).toBe('[empreinte]');
    const id = '2e812345-b3a4-487f-9e03-350571234567';
    expect(scrubText(`requête ${id} depuis 127.0.0.1:3180`)).toBe(
      `requête ${id} depuis 127.0.0.1:3180`,
    );
  });
  it('masque les champs sensibles quelle que soit leur valeur', () => {
    const masked = '[masqué]';
    expect(
      redact({ password: 'x', pin: '1', phone: 'y', nested: { refreshToken: 'z', ok: 1 } }),
    ).toEqual({
      password: masked,
      pin: masked,
      phone: masked,
      nested: { refreshToken: masked, ok: 1 },
    });
  });
});
