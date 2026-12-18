import { describe, expect, it } from 'vitest';
import {
  checkPhone,
  formatNational,
  fromE164,
  splitPhone,
  toE164,
  type PhoneValue,
} from './phone.ts';

const gn = (national: string): PhoneValue => ({ country: 'GN', national });

describe('téléphones internationaux (D48)', () => {
  it('collage de +224… : l’indicatif quitte le champ', () => {
    expect(splitPhone('+224600000004', 'GN')).toEqual(gn('600000004'));
    expect(splitPhone('+224 600 00 00 04', 'GN')).toEqual(gn('600000004'));
    expect(splitPhone('00224-600-00-00-04', 'GN')).toEqual(gn('600000004'));
    expect(splitPhone('(+224) 600.00.00.04', 'GN')).toEqual(gn('600000004'));
  });

  it('indicatif collé sans « + » : retiré seulement si la longueur l’exige', () => {
    expect(splitPhone('224600000004', 'GN')).toEqual(gn('600000004'));
    expect(splitPhone('622400000', 'GN')).toEqual(gn('622400000'));
  });

  it('un autre indicatif change le pays sans ambiguïté', () => {
    expect(splitPhone('+33 6 12 34 56 78', 'GN')).toEqual({ country: 'FR', national: '612345678' });
    expect(splitPhone('+221 77 123 45 67', 'GN')?.country).toBe('SN');
    // Indicatif partagé (+1) : le numéro tranche (Toronto → Canada).
    expect(splitPhone('+1 416 555 0123', 'GN')?.country).toBe('CA');
    // Depuis l'Amérique du Nord, 011 est le préfixe international.
    expect(splitPhone('011 224 600 00 00 04', 'US')).toEqual(gn('600000004'));
  });

  it('indicatif en cours de frappe : le champ garde le texte', () => {
    expect(splitPhone('+', 'GN')).toBeNull();
    expect(splitPhone('+2', 'GN')).toBeNull();
  });

  it('formatage progressif selon le pays', () => {
    expect(formatNational(gn('600'))).toBe('600');
    expect(formatNational(gn('600000004'))).toBe('600 00 00 04');
    expect(formatNational({ country: 'FR', national: '0612345678' })).toBe('06 12 34 56 78');
  });

  it('validation par pays et enregistrement unique en E.164', () => {
    expect(checkPhone(gn(''))).toBe('empty');
    expect(checkPhone(gn('6000'))).toBe('too_short');
    expect(checkPhone(gn('6000000041'))).toBe('too_long');
    expect(toE164(gn('600000004'))).toBe('+224600000004');
    // Préfixe national français retiré, zéro significatif italien conservé.
    expect(toE164({ country: 'FR', national: '0612345678' })).toBe('+33612345678');
    expect(toE164({ country: 'IT', national: '3123456789' })).toBe('+393123456789');
    expect(toE164({ country: 'CI', national: '0701020304' })).toBe('+2250701020304');
    expect(toE164(gn('6000'))).toBeNull();
  });

  it('relecture d’un numéro enregistré', () => {
    expect(fromE164('+224600000004')).toEqual(gn('600000004'));
    expect(fromE164('+33612345678').country).toBe('FR');
  });

  it('aucun indicatif dupliqué : préfixe séparé, national seul dans le champ, E.164 unique', () => {
    const cases = [
      ['+224600000004', 'GN', '+224', '600 00 00 04', '+224600000004'],
      ['00224600000004', 'GN', '+224', '600 00 00 04', '+224600000004'],
      ['+33612345678', 'FR', '+33', '06 12 34 56 78', '+33612345678'],
      ['+221771234567', 'SN', '+221', '77 123 45 67', '+221771234567'],
    ] as const;
    for (const [raw, country, dial, national, e164] of cases) {
      const v = splitPhone(raw, 'GN');
      expect(v).not.toBeNull();
      if (!v) continue;
      expect(v.country).toBe(country);
      expect(v.national).not.toContain(dial.slice(1));
      expect(formatNational(v)).toBe(national);
      expect(formatNational(v).startsWith(dial)).toBe(false);
      expect(toE164(v)).toBe(e164);
    }
  });
});
