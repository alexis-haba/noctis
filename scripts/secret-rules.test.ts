import { describe, expect, it } from 'vitest';
import { scanLine } from './secret-rules.mjs';

const scan = scanLine as (line: string) => string[];

describe('détection des secrets', () => {
  it.each([
    ['const password = "SuperSecret123"', 'Mot de passe en clair'],
    ['postgres://admin:hunter2hunter2@db:5432/x', 'URL avec mot de passe'],
    ['-----BEGIN PRIVATE KEY-----', 'Clé privée'],
    ['AKIAABCDEFGHIJKLMNOP', 'Clé AWS'],
  ])('détecte %s', (line, label) => {
    expect(scan(line)).toContain(label);
  });

  it.each([
    'postgres://${USER}:${NOCTIS_PG_PASSWORD}@127.0.0.1:55432/noctis_dev',
    'const password = process.env.PASSWORD',
    'NOCTIS_PG_DEV_PORT=55432',
    'const token = "x"; // noctis-allow-secret',
  ])("n'alerte pas sur %s", (line) => {
    expect(scan(line)).toEqual([]);
  });
});
