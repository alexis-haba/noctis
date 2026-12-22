import { describe, expect, it } from 'vitest';
import { normalizeRescue, QrAssembler, RESCUE_ALPHABET, rescueCode, splitQr } from './rescue.ts';

describe('D45 — code de secours', () => {
  it('8 caractères XXXX-XXXX, déterministe, alphabet sans I, L, O, U', async () => {
    const a = await rescueCode('NX1:abc');
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(await rescueCode('NX1:abc')).toBe(a);
    expect(await rescueCode('NX1:abd')).not.toBe(a);
    expect(RESCUE_ALPHABET).toHaveLength(32);
  });

  it('la clé de contrôle détecte toute faute sur un caractère', async () => {
    const code = (await rescueCode('NX1:commande-184')).replace('-', '');
    expect(normalizeRescue(code)).not.toBeNull();
    for (let i = 0; i < 8; i++)
      for (const ch of RESCUE_ALPHABET) {
        if (ch === code[i]) continue;
        const wrong = code.slice(0, i) + ch + code.slice(i + 1);
        expect(normalizeRescue(wrong), wrong).toBeNull();
      }
  });

  it('saisie tolérante : minuscules, espaces, O pour 0, I ou L pour 1', async () => {
    let found = '';
    for (let i = 0; i < 400 && !found; i++) {
      const c = await rescueCode(`NX1:${String(i)}`);
      if (/[01]/.test(c)) found = c;
    }
    expect(found).not.toBe('');
    const typed = found.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l').replace('-', ' ');
    expect(normalizeRescue(typed)).toBe(found);
  });

  it('collisions : 500 saisies d’un appareil dans une soirée, aucune en pratique', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(await rescueCode(`NX1:saisie-${String(i)}`));
    expect(seen.size).toBe(500);
  });
});

describe('D45 — QR découpé', () => {
  it('un contenu court reste un seul QR ; un contenu dense est découpé en 2 à 4, lus dans le désordre', () => {
    expect(splitQr('NX1:court', 'g')).toEqual(['NX1:court']);
    const long = `NX1:${'x'.repeat(1500)}`;
    const parts = splitQr(long, '019b76da-a800-7a93-bbda-34843d01dd0f');
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(parts.length).toBeLessThanOrEqual(4);
    const asm = new QrAssembler();
    const shuffled = [...parts].reverse();
    let out: ReturnType<QrAssembler['push']> = null;
    for (const p of shuffled) out = asm.push(p);
    expect(out).toEqual({ done: long });
    expect(asm.push('NX1:direct')).toEqual({ done: 'NX1:direct' });
    expect(asm.push('bonjour')).toBeNull();
  });

  it('une espace en fin de morceau (alphabet base45) est conservée ; seule la fin de ligne du lecteur est retirée', () => {
    const text = `NX2:${'A'.repeat(637)} ${'B'.repeat(641)} `;
    const parts = splitQr(text, '019b76da-a800-7a93-bbda-34843d01dd0f');
    expect(parts.length).toBe(2);
    expect(parts[0]?.endsWith(' ')).toBe(true);
    const asm = new QrAssembler();
    let out: ReturnType<QrAssembler['push']> = null;
    for (const p of parts) out = asm.push(`${p}\r\n`);
    expect(out).toEqual({ done: text });
  });
});
