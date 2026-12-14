// Onglet « Contrôles » de NOCTIS_Permissions_v1.xlsx : les 18 cas, transformés en tests (étape 0.10).
// Chaque cas vérifie la décision du point de décision unique. Quand le comportement dépend aussi du moteur
// ou de l'API, le test d'intégration correspondant est cité (packages/db/test, apps/api/test).
import { describe, expect, it } from 'vitest';
import { MATRIX, decide, decideEffective, explain } from './index.ts';

const std = { plan: 'standard' as const };
const row = (key: string) => {
  const r = MATRIX.find((x) => x.key === key);
  if (!r) throw new Error(key);
  return r;
};

describe('onglet Contrôles de la matrice Permissions v1 (18 cas)', () => {
  it('1. S19 · GP · annuler une ligne acceptée par un autre gérant, sans relève → Refuser', () => {
    expect(
      decide('head_manager', 's19.valider_une_annulation', { ...std, origin: false }).allowed,
    ).toBe(false);
    // Intégration : engine.test.ts « seul le gérant d’origine valide l’annulation d’une ligne acceptée ».
  });

  it('2. S19 · GP · il a lui-même accepté la ligne à son comptoir → Autoriser', () => {
    expect(decide('head_manager', 's19.valider_une_annulation', { ...std, origin: true })).toEqual({
      allowed: true,
      basis: "décideur d'origine",
    });
  });

  it('3. S12 · Gérant · le remplacement officiel vient d’expirer → Refuser (aucun droit résiduel)', () => {
    // Mission échue : le serveur ne la compte plus (rights.activeMissions) → ni « affecté », ni mission.
    expect(
      decideEffective('manager', 's12.passer_un_comptoir_a_un_collegue', {
        ...std,
        assigned: false,
        missions: [],
      }).allowed,
    ).toBe(false);
    // Intégration : rights.test.ts « une mission expirée ne laisse aucun droit résiduel » ;
    // scenarios.test.ts « mission de remplacement … aucun droit après ».
  });

  it('4. S31 · Serveur · désigné pour ouvrir, il compte les restes → Autoriser', () => {
    expect(decide('waiter', 's31.ouvrir_la_soiree', { ...std, missionCovers: true }).allowed).toBe(
      true,
    );
    expect(decide('waiter', 's31.ouvrir_la_soiree', { ...std, missionCovers: false }).allowed).toBe(
      false,
    );
  });

  it('5. S32 · Serveur · vendre avec la seule mission d’ouverture → Refuser (mission de vente provisoire requise)', () => {
    // La mission d'ouverture ne couvre pas la vente : missionCovers('provisional_till') est faux.
    expect(
      decide('waiter', 's32.vendre_avant_la_releve', { ...std, missionCovers: false }).allowed,
    ).toBe(false);
    expect(
      decide('waiter', 's32.vendre_avant_la_releve', { ...std, missionCovers: true }).allowed,
    ).toBe(true);
  });

  it('6. S40 · Serveur · lire les brouillons du collègue qui prête le mobile → Refuser', () => {
    // Prêter son téléphone après déconnexion est permis à tous ; aucune action ne donne accès aux saisies d'autrui.
    expect(decide('waiter', 's40.preter_le_telephone_apres_deconnexion', std).allowed).toBe(true);
    expect(MATRIX.some((r) => /brouillon/i.test(r.action) && r.roles.waiter !== 'Non')).toBe(false);
    // Intégration : scenarios.test.ts « appareil emprunté » (AUTHOR_MISMATCH) ; isolation locale : étape 0.12.
  });

  it('7. S66 · Serveur · ajout à la facture d’un collègue sans réponse → Refuser, proposer une facture distincte', () => {
    expect(
      decide('waiter', 's66.autoriser_lajout_a_sa_facture', { ...std, ownRecord: false }).allowed,
    ).toBe(false);
    expect(decide('waiter', 's66.creer_une_facture_independante', std).allowed).toBe(true);
    // Intégration : engine.test.ts « un serveur ne commande pas sur la facture d’un collègue ».
  });

  it('8. S66 · Serveur · le titulaire donne son accord → Autoriser (le gérant accepte encore les lignes)', () => {
    expect(
      decide('waiter', 's66.autoriser_lajout_a_sa_facture', { ...std, ownRecord: true }).allowed,
    ).toBe(true);
    // Les lignes restent « en attente » jusqu'à line.decide par le gérant du comptoir (moteur).
    expect(decide('waiter', 's19.valider_une_annulation', std).allowed).toBe(false);
  });

  it('9. S71 · Gérant · capture reçue sans accès au compte de réception → Refuser (reste à confirmer)', () => {
    expect(decide('manager', 's71.confirmer_la_reception_electronique', std).allowed).toBe(false);
    expect(
      decide('manager', 's71.confirmer_la_reception_electronique', { ...std, adjustment: 'grant' })
        .allowed,
    ).toBe(true);
  });

  it('10. S72 · Gérant · transfert arrivé après un règlement de remplacement → Examiner', () => {
    // Le gérant saisit des versements mixtes au comptoir qu'il tient ; un double paiement est refusé par le
    // registre (OVERPAYMENT) et le paiement électronique reste « à confirmer » pour examen.
    expect(
      decide('manager', 's72.saisir_des_versements_mixtes', { ...std, assigned: true }).allowed,
    ).toBe(true);
    // Intégration : rights.test.ts « contrôle S72 » (OVERPAYMENT, paiement électronique laissé « à confirmer »).
  });

  it('11. S42 · Gérant · écriture arrivée après le verrouillage de la soirée → Examiner', () => {
    expect(
      decide('manager', 's42.proposer_une_correction_apres_cloture', { ...std, assigned: true })
        .allowed,
    ).toBe(true);
    expect(decide('manager', 's42.valider_une_regularisation', std).allowed).toBe(false);
    // Intégration : closing.test.ts (PERIOD_CLOSED → quarantaine, original conservé).
  });

  it('12. S46 · Serveur · messagerie interne sur une boîte Standard → Refuser (fonction Pro)', () => {
    const d = decide('waiter', 's46.ecrire_dans_les_groupes_internes', std);
    expect(d).toEqual({ allowed: false, reason: 'Fonction réservée à la formule Pro' });
    expect(decide('waiter', 's46.ecrire_dans_les_groupes_internes', { plan: 'pro' }).allowed).toBe(
      true,
    );
    expect(explain('waiter', 's46.ecrire_dans_les_groupes_internes', std).origin).toContain(
      'Standard',
    );
  });

  it('13. S53 · Serveur · contrôler les entrées avec une mission de vente seule → Refuser', () => {
    // missionCovers('ticket_control') est faux quand seule la mission ticket_sale est active.
    expect(
      decide('waiter', 's53.controler_un_ticket', { ...std, missionCovers: false }).allowed,
    ).toBe(false);
    expect(decide('waiter', 's53.vendre_un_ticket', { ...std, missionCovers: true }).allowed).toBe(
      true,
    );
  });

  it('14. S68 · Patron · consulter les pourboires privés remis directement → Refuser (aucune collecte)', () => {
    expect(MATRIX.filter((r) => r.fiche === 'S68').every((r) => r.roles.owner === 'Non')).toBe(
      true,
    );
    expect(decide('owner', 's68.reverser_un_pourboire_en_caisse', std).allowed).toBe(false);
  });

  it('15. S77 · Super Admin · consulter les salaires depuis un ticket sans autorisation → Refuser', () => {
    // Accès du support : « Sur accord » du patron (D19) ; jamais d'accès par défaut.
    expect(row('s77.acceder_aux_donnees_pour_assistance').roles.super_admin).toBe('Sur accord');
    expect(MATRIX.filter((r) => r.roles.super_admin === 'Oui').map((r) => r.key)).not.toContain(
      's77.acceder_aux_donnees_pour_assistance',
    );
    // Intégration : identity.test.ts « un compte de plateforme n’accède à aucun club » ;
    // scenarios.test.ts « un profil de plateforme ne lit aucune donnée métier ».
  });

  it('16. S78 · Patron · exporter l’archive de son club → Autoriser (autres établissements exclus)', () => {
    expect(decide('owner', 's78.exporter_larchive_complete', std).allowed).toBe(true);
    expect(decide('head_manager', 's78.exporter_larchive_complete', std).allowed).toBe(false);
    // Intégration : restore.test.ts (export par club sous RLS, empreinte, aucun autre club).
  });

  it('17. S05 · Gérant · vente locale arrivée après la révocation du compte → Examiner', () => {
    expect(decide('owner', 's05.retirer_une_affectation', std).allowed).toBe(true);
    expect(decide('manager', 's05.retirer_une_affectation', std).allowed).toBe(false);
    // Intégration : rights.test.ts et scenarios.test.ts (quarantaine MEMBER_INACTIVE / DEVICE_REVOKED, trace conservée).
  });

  it('18. S80 · Patron · lancer une simulation avec ses employés → Autoriser', () => {
    for (const role of ['owner', 'head_manager', 'manager', 'waiter'] as const)
      expect(decide(role, 's80.simuler_une_soiree', std).allowed).toBe(true);
    // Isolation des soldes fictifs : club « sandbox » (platform.club.kind), Lot 7.
  });
});
