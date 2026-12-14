import { describe, expect, it } from 'vitest';
import { businessDateForOpening, BUSINESS_TIMEZONE } from './time.ts';

describe('date métier', () => {
  it('le fuseau est Africa/Conakry', () => {
    expect(BUSINESS_TIMEZONE).toBe('Africa/Conakry');
  });
  it('une soirée ouverte à 22 h le 14/12 a la date du 14/12', () => {
    expect(businessDateForOpening(new Date('2026-12-14T22:00:00Z'))).toBe('2026-12-14');
  });
  it('une ouverture exceptionnelle à 01 h 30 le 15/12 appartient au 14/12 (avant 06 h)', () => {
    expect(businessDateForOpening(new Date('2026-12-15T01:30:00Z'))).toBe('2026-12-14');
  });
  it('passage de mois et d’année', () => {
    expect(businessDateForOpening(new Date('2027-01-01T02:00:00Z'))).toBe('2026-12-31');
  });
});
