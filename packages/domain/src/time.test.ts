import { describe, expect, it } from 'vitest';
import {
  businessDateForOpening,
  BUSINESS_TIMEZONE,
  offlineDeadline,
  plannedNightEnd,
} from './time.ts';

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

describe('D54 · fin prévue et autorisation hors ligne', () => {
  const policy = { offlineMaxHours: 16, offlineAfterNightHours: 8 };
  const H = 3_600_000;
  it('06:00 par défaut le lendemain ; une heure du soir tombe le jour même ; fuseau respecté', () => {
    expect(plannedNightEnd('2026-12-20').toISOString()).toBe('2026-12-21T06:00:00.000Z');
    expect(plannedNightEnd('2026-12-20', '04:30').toISOString()).toBe('2026-12-21T04:30:00.000Z');
    expect(plannedNightEnd('2026-12-20', '23:30').toISOString()).toBe('2026-12-20T23:30:00.000Z');
    // Fuseau d'un autre établissement (UTC+1 en hiver) : 06:00 locales = 05:00 UTC.
    expect(plannedNightEnd('2026-12-20', '06:00', 'Europe/Paris').toISOString()).toBe(
      '2026-12-21T05:00:00.000Z',
    );
  });
  it('fin prévue propre à la soirée + 8 h de tolérance (D10) ; prolongée tant que le serveur confirme', () => {
    const planned = plannedNightEnd('2026-12-20', '04:00');
    const night = { businessDate: '2026-12-20', serviceEndedAt: null, plannedEndAt: planned };
    const before = Date.parse('2026-12-21T01:00:00Z');
    expect(offlineDeadline(before, night, policy)).toBe(planned.getTime() + 8 * H);
    // Soirée toujours ouverte après la fin prévue : chaque contact repousse l'échéance (jamais de fermeture).
    const late = Date.parse('2026-12-21T09:00:00Z');
    expect(offlineDeadline(late, night, policy)).toBe(late + 8 * H);
  });
});
