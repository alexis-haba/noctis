import { describe, expect, it } from 'vitest';
import { canGrantAdjustment, decide, MATRIX } from './index.ts';

describe('matrice Permissions v1', () => {
  it('contient les 153 actions importées, avec des valeurs connues', () => {
    expect(MATRIX.filter((r) => !/^D\d+$/.test(r.fiche))).toHaveLength(153);
    const allowed = new Set([
      'Oui',
      'Non',
      'Personnel',
      'Affecté',
      'Origine',
      'Sur accord',
      'Mission',
    ]);
    for (const r of MATRIX)
      for (const v of Object.values(r.roles)) expect(allowed.has(v)).toBe(true);
  });
  it('S19 contrôle : le GP ne peut pas annuler une ligne acceptée par un autre gérant', () => {
    expect(
      decide('head_manager', 's19.valider_une_annulation', { plan: 'standard', origin: false })
        .allowed,
    ).toBe(false);
    expect(
      decide('head_manager', 's19.valider_une_annulation', { plan: 'standard', origin: true })
        .allowed,
    ).toBe(true);
  });
  it('S32 contrôle : un serveur sans mission ne vend pas avant la relève', () => {
    expect(
      decide('waiter', 's32.vendre_avant_la_releve', { plan: 'standard', missionCovers: false })
        .allowed,
    ).toBe(false);
    expect(
      decide('waiter', 's32.vendre_avant_la_releve', { plan: 'standard', missionCovers: true })
        .allowed,
    ).toBe(true);
  });
  it('S02 : un associé sans délégation ne retire pas d’argent', () => {
    expect(
      decide('partner', 's23.collecter_les_especes_disponibles', { plan: 'pro' }).allowed,
    ).toBe(false);
    expect(
      decide('partner', 's23.collecter_les_especes_disponibles', {
        plan: 'pro',
        adjustment: 'grant',
      }).allowed,
    ).toBe(true);
  });
  it('une fonction Pro est refusée en Standard, même au patron', () => {
    expect(decide('owner', 's01.consolider_plusieurs_clubs', { plan: 'standard' }).allowed).toBe(
      false,
    );
    expect(decide('owner', 's01.consolider_plusieurs_clubs', { plan: 'pro' }).allowed).toBe(true);
  });
  it('S77 : personne ne peut effacer le journal financier', () => {
    for (const role of ['owner', 'head_manager', 'manager', 'waiter'] as const)
      expect(
        decide(role, 's77.effacer_le_journal_financier', { plan: 'pro', adjustment: 'grant' })
          .allowed,
      ).toBe(false);
  });
  it('D14 : un ajustement ne dépasse jamais le plafond du rôle', () => {
    expect(canGrantAdjustment('waiter', 's25.accorder_un_credit')).toBe(true); // « Sur accord »
    expect(canGrantAdjustment('waiter', 's23.collecter_les_especes_disponibles')).toBe(false); // « Non »
    expect(
      decide('waiter', 's23.collecter_les_especes_disponibles', {
        plan: 'pro',
        adjustment: 'grant',
      }).allowed,
    ).toBe(false);
  });
  it('une restriction individuelle l’emporte sur le rôle', () => {
    expect(
      decide('owner', 's24.saisir_une_depense', { plan: 'standard', adjustment: 'restrict' })
        .allowed,
    ).toBe(false);
  });
});
