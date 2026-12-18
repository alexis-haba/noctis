import { describe, expect, it } from 'vitest';
import { count, firstName, greeting, plainName } from './text.ts';

describe('formulations de l’interface', () => {
  it('utilise le prénom réel, sans mention « fictif »', () => {
    expect(plainName('Awa Konaté (fictif)')).toBe('Awa Konaté');
    expect(firstName('Awa Konaté (fictif)')).toBe('Awa');
    expect(firstName('  ')).toBe('');
  });

  it('adapte la salutation à l’heure locale de l’appareil', () => {
    expect(greeting(new Date(2026, 0, 1, 4, 59))).toBe('Bonsoir');
    expect(greeting(new Date(2026, 0, 1, 5, 0))).toBe('Bonjour');
    expect(greeting(new Date(2026, 0, 1, 17, 59))).toBe('Bonjour');
    expect(greeting(new Date(2026, 0, 1, 18, 0))).toBe('Bonsoir');
  });

  it('accorde singulier et pluriel sans parenthèses', () => {
    expect(count(1, 'table occupée', 'tables occupées')).toBe('1 table occupée');
    expect(count(2, 'table occupée', 'tables occupées')).toBe('2 tables occupées');
    expect(count(0, 'facture ouverte', 'factures ouvertes', 'Mes factures')).toBe('Mes factures');
  });
});
