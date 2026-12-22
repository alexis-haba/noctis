import { describe, expect, it } from 'vitest';
import { parseCsv, toRecords } from './sheet.ts';

describe('lecture CSV (import du catalogue)', () => {
  it('détecte le point-virgule, gère les guillemets et normalise les en-têtes', () => {
    const rows = parseCsv(
      '\uFEFFNom;Catégorie;Contenance (ml)\r\n"Bière ""spéciale""; 65";Bière;650\n\n;;\nSoda;Soft;330',
    );
    expect(rows).toEqual([
      ['Nom', 'Catégorie', 'Contenance (ml)'],
      ['Bière "spéciale"; 65', 'Bière', '650'],
      ['Soda', 'Soft', '330'],
    ]);
    expect(toRecords(rows)[0]).toEqual({
      nom: 'Bière "spéciale"; 65',
      categorie: 'Bière',
      'contenance_(ml)': '650',
    });
  });
  it('accepte la virgule comme séparateur', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});
