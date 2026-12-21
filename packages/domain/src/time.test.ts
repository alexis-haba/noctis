import { describe, expect, it } from 'vitest';
import { businessDateForOpening, BUSINESS_TIMEZONE, offlineDeadline } from './time.ts';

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

describe('D42 — échéance du travail hors ligne', () => {
  const policy = { offlineMaxHours: 16, offlineAfterNightHours: 8 };
  const at = (iso: string) => Date.parse(iso);
  it('soirée du 19 ouverte : jusqu’au 20 à 06 h + 8 h = 14 h', () => {
    const now = at('2026-12-19T23:30:00Z');
    expect(
      new Date(
        offlineDeadline(now, { businessDate: '2026-12-19', serviceEndedAt: null }, policy),
      ).toISOString(),
    ).toBe('2026-12-20T14:00:00.000Z');
  });
  it('soirée prolongée au-delà de 06 h : jamais interrompue, l’échéance avance avec le contact', () => {
    const now = at('2026-12-20T07:00:00Z');
    expect(offlineDeadline(now, { businessDate: '2026-12-19', serviceEndedAt: null }, policy)).toBe(
      now + 8 * 3_600_000,
    );
  });
  it('fin de service à 04 h : jusqu’à 12 h', () => {
    const now = at('2026-12-20T05:00:00Z');
    const d = offlineDeadline(
      now,
      { businessDate: '2026-12-19', serviceEndedAt: new Date('2026-12-20T04:00:00Z') },
      policy,
    );
    expect(new Date(d).toISOString()).toBe('2026-12-20T12:00:00.000Z');
  });
  it('sans soirée, ou soirée finie depuis longtemps : dernier contact + 16 h', () => {
    const now = at('2026-12-21T10:00:00Z');
    expect(offlineDeadline(now, null, policy)).toBe(now + 16 * 3_600_000);
    expect(
      offlineDeadline(
        now,
        { businessDate: '2026-12-19', serviceEndedAt: new Date('2026-12-20T04:00:00Z') },
        policy,
      ),
    ).toBe(now + 16 * 3_600_000);
  });
});
