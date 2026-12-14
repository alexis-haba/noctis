import { describe, expect, it } from 'vitest';
import { BUSINESS_TIMEZONE } from './index.ts';

describe('domain', () => {
  it('utilise le fuseau de Conakry, reconnu par le moteur JavaScript', () => {
    expect(BUSINESS_TIMEZONE).toBe('Africa/Conakry');
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: BUSINESS_TIMEZONE,
      hour: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(new Date('2026-12-14T23:30:00Z'));
    // Conakry = UTC+0, sans heure d'été.
    expect(parts.find((p) => p.type === 'hour')?.value).toBe('23');
  });
});
