# 09 · Analyse Nuit Indigo et optimisation des parcours

Date : 21/12/2026. Source analysée (lecture seule) : `Downloads/NOCTIS-Nuit-Indigo` : 12 planches **Indigo** (nouvelle référence visuelle) et 46 **archives** (références fonctionnelles complémentaires), ainsi que `Integration.md`.
Comparaison avec : le code au commit `1a0827d` et la finalisation du Lot 1, le cahier v1, le registre (D1–D54) et la feuille de route.

> Règle appliquée : une image n'active aucune fonction et ne crée aucune règle métier. Les points sans décision deviennent des propositions ⏳ (D55–D62, §7).
> Principe du fondateur : **une action physique doit correspondre, autant que possible, à une seule action dans l'application.**

---

## 1. Conclusions principales

1. **La plupart des écrans Indigo sont déjà couverts par le moteur.** Commande, acceptation, remise partielle (`line.deliver` avec quantité), vente directe atomique (`sale.direct`), paiement par comptoir, remise d'argent en deux temps (D6), annulation avant remise, QR et code de secours. L'écart principal se trouve dans l'**interface**, pas dans les règles.
2. **Le cycle du comptoir coûte trop de gestes.** Accepter et remettre demande aujourd'hui 3 gestes (sélectionner, « Accepter la commande », « Confirmer la remise »). La remise partielle n'a pas d'interface. Cible : **1 geste** depuis la carte de commande.
3. **Le mode Rush n'existe pas.** Il est faisable sans toucher aux droits : c'est une présentation (densité, tri, raccourcis), pas un contournement.
4. **Huit contradictions avec le registre** (§6). Aucune n'est bloquante si les règles validées priment. La plus sensible : l'annulation après remise avec retour au stock (Archive-65), que le moteur traite toujours en perte.
5. **Plusieurs archives relèvent de lots futurs** (casiers, packs, réservations, messagerie vocale, paie, plateforme). Elles sont notées et ne seront pas développées maintenant.
6. **Le découpage du Lot 2 est conservé.** Il est précédé d'une étape **2.0 Comptoir rapide** et d'une étape **2.0b Jetons et coque Nuit Indigo** (§8).

---

## 2. Planches Nuit Indigo (référence visuelle)

| # | Rôle · sujet | Fonctions, boutons, indicateurs | Dans NOCTIS | Écarts et remarques |
|---|---|---|---|---|
| 01 | Gérant principal · Mon comptoir | File en direct (nouvelles, à remettre), délais visibles, bouton principal « Accepter », indicateurs de la soirée (ventes, commandes, en transit), sélecteurs club et comptoir, bascule Rush, état en ligne | Comptoir 1.4 (file, détail, acceptation, remise) ; indicateurs partiels | Primaire « Accepter » seul, alors que la cible est « **Accepter et remettre** » (D56). « +12 % vs soirée précédente » : base de calcul à définir (D61). Bandeau Rush compact à créer. |
| 02 | Serveur · Table partagée, commande, QR | Ajout sur la facture d'un collègue avec accord, panier, QR de commande hors ligne, code de secours | D46, `tab.share_request/decide`, QR signé et code de 8 caractères (D45) | Le code affiché a 16 caractères (K7M2-9X4P-B3DC-85J2), contre 8 pour D45 : **D45 prime**, l'image est illustrative. |
| 03 | Gérant · Vente directe | Client debout, produits, quantités, espèces, « Encaisser et remettre » | `sale.direct` (vente, encaissement et sortie en une opération) | Accès à rendre direct (1 geste) et favoris à ajouter. |
| 04 | Gérant · Remise progressive | 12 réservées, 6 remises, 6 restent réservées ; disponible 76 | Moteur : `line.deliver` avec quantité ; **aucune interface** | Stepper de quantité à créer. Calcul vérifié : 88 / 12 / 76, puis 82 / 6 / 76. |
| 05 | Gérant · Paiement par comptoir | Facture de 130 000 FG sur deux comptoirs ; le Bar 1 encaisse 100 000 FG, la Terrasse garde son solde | `payment.record` par comptoir (D6 Standard, Lot 2) | « Encaisser le total » à prévoir (3 → 2 gestes). |
| 06 | Gérant · Remise d'argent | 80 000 FG déclarés, 75 000 FG comptés → écart −5 000 FG à examiner ; client quitte | `cash_handover` en deux temps (D6) | Conforme. |
| 07 | Gérant · Annulation avant remise | Demande du serveur, traitée par le gérant qui a accepté la ligne ; réservation libérée à la validation | `line.cancel_request` / `line.cancel` / `line.cancel_decline` | Conforme (S19, contrôle n° 2). |
| 08 | Gérant · Stock du frigo | 28 restantes + 60 reçues = 88 après validation | Stock : Lot 3 | Risque de double comptage (le tableau montre déjà 88) : la réception compte **une seule fois**, à la validation. |
| 09 | Gérant principal · Relève du comptoir | Deux comptages distincts (sortant, entrant), auteurs conservés | Lot 2 (S12) | Conforme à la feuille de route. |
| 10 | Gérant principal · Clôture provisoire | Écart de caisse visible et traçable | Synthèse provisoire 1.8 ; clôture : Lot 3 | Conforme. |
| 11 | Patron · Synthèse de soirée | 630 000 FG détenus, dont 290 000 FG en transit | Synthèse 1.8 (argent détenu et en transit) | Ne pas additionner le transit au détenu : déjà respecté par le domaine. |
| 12 | Super Admin · Clubs et abonnements | Un abonnement par club (D52), motif obligatoire, données métier protégées | S80, D52 | Statut « Suspendu » absent des phases D4 (D62). |

---

## 3. Archives (références fonctionnelles)

État : ✔ existe · ◐ partiel · ○ absent, prévu dans un lot · ✖ contraire au registre ou hors périmètre.

| Planche | Rôle · sujet | État | Lot | Apport utile ou remarque |
|---|---|---|---|---|
| 7 | Serveur · Téléphone emprunté | ○ | 4 | Mode temporaire (S05) ; purge seulement après accusé de réception (D21). |
| 17 | Gérant principal · Supervision des entrées | ○ | 7.5 | Billetterie Pro. |
| 27 | Gérant principal · Réservations VIP | ✖ | 7.4 | Confirmation WhatsApp et fiche client : données personnelles, Pro. Exclu avant le module. |
| 31 | Gérant · Casiers et consignes | ○ | 7.7 | Nouveau domaine (consignes) ; pas avant le module. |
| 33 | Gérant · Consommations hors vente | ○ | 3 | Consommation du personnel : gratuite ou dette ? Décision à prendre au Lot 3. |
| 36 | Gérant principal · Packs et promotions | ○ | 7.6 | Packs et prix horaires (D15). |
| 37 | Gérant · Bouteille ouverte | ○ | 3 | Calcul vérifié : 58 cl restants, coût du shot 6 000 FG. |
| 38 | Gérant principal · Catalogue des boissons | ◐ | 1.7 → 3 | Catalogue minimal fait ; les photos de marques réelles sont interdites (D55). |
| 40 | Gérant principal · Espaces et tarifs VIP | ○ | 2 | Prix par espace ; **comptoir par défaut de l'espace** (D59). |
| 41 | Gérant principal · Synchronisation et conflits | ◐ | 4 | File et états faits ; centre de conflits au Lot 4. |
| 43 | Patron · Appareils et sessions | ◐ | 4 | Sessions vues ; révocation et quarantaine au Lot 4. |
| 47 | Serveur · Messages | ✖ | 7.3 | Notes vocales et accusés de lecture : au-delà de D41. |
| 48 | Gérant principal · Messagerie | ✖ | 7.3 | Idem. |
| 49 | Serveur · Performances et classement | ○ | 6 | Base « ventes encaissées » contraire au registre : le classement est indépendant de qui encaisse (D61). |
| 50 | Gérant principal · Classement des serveurs | ○ | 6 | Idem. |
| 51 | Patron · Paie mensuelle | ○ | 6 | Calcul vérifié (S48). Retenues validées par une personne nommée (D18). |
| 52 | Serveur · Ma caisse et mes versements | ◐ | 1 → 3 | Argent détenu et remises faits ; historique de versements au Lot 3. |
| 53 | Gérant principal · Écarts et régularisations | ◐ | 3 | Écarts visibles ; régularisation par contre-passation avec motif. |
| 56 | Gérant · Dépenses et retraits | ◐ | 3 | `expense.record` existe. Retrait du patron saisi par le gérant : confirmation du patron à décider (Lot 3). |
| 57 | Gérant · Magasin central | ○ | 3 | Calcul vérifié. |
| 58 | Gérant · Transfert de stock | ○ | 3 | Transfert en transit, en deux temps comme l'argent. |
| 60 | Gérant principal · Supervision des comptoirs | ◐ | 1.8 → 2 | Supervision faite ; vue multicomptoir à compléter. |
| 61 | Gérant · Ma caisse | ◐ | 1 → 3 | Calcul vérifié (4,5 M). |
| 65 | Gérant · Annulations | ✖ | 2 | Annulation après remise avec 2 bouteilles intactes remises en stock et 50 000 FG remboursés. Le moteur compte toujours une perte (D58). |
| 73 | Gérant · Stock initial du comptoir | ○ | 3 | Contrôle des restes. |
| 79 | Patron · Paramètres du club | ◐ | 1.7 | Paramètres minimaux faits. |
| 81 | Gérant · Ouverture et prise de service | ✔ | 1.2 | Ouverture par serveur désigné : scénario Lot 2. |
| 88 | Patron · Synthèse financière | ○ | 3 | Après clôture. |
| 91 | Patron · Créances et dettes | ○ | 3 | Crédit (`credit.grant`) existe ; suivi au Lot 3. |
| 92 | Patron · Stocks et inventaires | ○ | 3 | Calcul vérifié (manquant 1). |
| 95 | Patron · Caisses et mouvements | ◐ | 3 | Calcul vérifié (−50 000). |
| 98 | Patron · Suivi de la soirée | ◐ | 1.8 | Calcul vérifié (7,15 M). |
| 100 | Patron · Mes établissements | ◐ | 5 / 7.2 | Vue multi-clubs Pro. |
| 103 | Super Admin · Sécurité | ○ | 5 | Déconnecter un utilisateur d'un club : motif obligatoire et journal. |
| 104 | Super Admin · Assistance | ✖ | 5 | Pièces jointes de tickets : risque de données métier, contraire à D19 sans autorisation du patron. |
| 105 | Super Admin · Revenus de la plateforme | ○ | 5 | 21 M encaissés ici, 28 M sur la planche 115 : incohérence interne des maquettes. |
| 109 | Super Admin · Facturation | ○ | 5 | Tarifs paramétrés (D2, D23). |
| 110 | Super Admin · Abonnements | ◐ | 5 | « Suspendu » hors phases D4 (D62). |
| 111 | Super Admin · Comptes des patrons | ◐ | 5 | Comptes faits (S80). |
| 113 | Super Admin · Création de club | ◐ | 1.7 | « Employés facturés en supplément, 500 000 FG/mois » : un prix ne se fige pas dans l'image (D1, D3, D23). |
| 114 | Super Admin · Liste des établissements | ✔ | 1 | Paginée (D52). |
| 115 | Super Admin · Vue générale | ○ | 5 | Voir 105. |
| 134 | Serveur · Prise de commande | ◐ | 1.3 | Choix obligatoire d'un gérant de comptoir : étape inutile. On prend le **comptoir par défaut de l'espace** (D59). |
| 135 | Serveur · Suivi et règlement | ◐ | 1 | États « Reçue / Remise / Servie » redondants : vocabulaire officiel seulement (`Sur ce téléphone` → `Envoyée` → `Reçue` → `À vérifier`). |
| 136 | Serveur · Accueil, espaces et tables | ✔ | 1.6 | D46. |
| 137 | Serveur · Hors ligne et profil | ✖ | — | « Elles seront perdues si vous vous déconnectez » : contraire à D21 (rien n'est perdu ; la déconnexion attend l'accusé de réception). |

---

## 4. Tableau transversal priorisé

Interactions : nombre de gestes sur l'écran utile, mesurés dans le code actuel. P1 : avant le Lot 2 (étape 2.0). P2 : pendant le Lot 2. P3 : lots suivants.

| P | Fonctionnalité | Parcours actuel | Problème | Parcours optimisé | Gestes avant → après | Risques | Lot | Décision |
|---|---|---|---|---|---|---|---|---|
| P1 | Accepter et remettre (serveur au comptoir) | Sélectionner la commande, « Accepter la commande », « Confirmer la remise » | 3 gestes et 2 envois ; en rush, une commande acceptée peut rester non remise | Bouton principal sur la carte : **Accepter et remettre**. Une opération atomique : contrôle du stock, acceptation, réservation puis sortie, responsabilité, facture, notification, journal. Bouton verrouillé dès le toucher ; même UUIDv7 au renvoi | 3 → **1** | Remise déclarée sans réalité physique : l'action reste réservée au gérant du comptoir, comme aujourd'hui | 2.0 | **D56** |
| P1 | Accepter uniquement (serveur encore en salle) | Sélectionner, « Accepter la commande » | 2 gestes | Bouton secondaire sur la carte | 2 → **1** | Aucun | 2.0 | D56 |
| P1 | Confirmer une remise complète | Sélectionner la commande, « Confirmer la remise » | 2 gestes | Bouton « Remettre » sur la carte « À remettre » | 2 → **1** | Aucun | 2.0 | — |
| P1 | Remise partielle | Impossible dans l'interface (le moteur accepte une quantité) | Une table servie en plusieurs fois oblige à attendre | « Remettre partiellement » : stepper prérempli au reste, puis valider. Le reste reste réservé | ∞ → **2–3** | Erreur de quantité : stepper borné au reste à remettre | 2.0 | — |
| P1 | Refuser une ligne | Sélectionner, refuser, motif | Motif obligatoire, liste courte manquante | Menu de la carte, motifs rapides (rupture, erreur, autre) | 3 → 2–3 | Motif vide : interdit | 2.0 | — |
| P1 | Vente directe (client debout) | Ouvrir l'écran, produits, quantités, « Encaisser et remettre » | Accès indirect, pas de favoris | Bouton fixe « Vente directe » et favoris du comptoir | ouverture 2 → **1** ; favori **1** | Aucun : `sale.direct` est déjà atomique | 2.0 | — |
| P1 | Mode Rush | Inexistant | Écran chargé en pleine affluence | Bascule par appareil : file compacte, attente d'abord, délais visibles, actions agrandies, animations coupées, recherche rapide | — | Ne contourne ni droit, ni stock, ni autorisation | 2.0 | **D57** |
| P1 | Commande du serveur (3 articles) | Espace, table, comptoir, articles, envoyer (≈ 6 gestes ; 0,7 s automatisé) | Choix du comptoir répété | Comptoir par défaut de l'espace, modifiable | 6 → **5** ; < 15 s | Mauvais comptoir : modifiable avant envoi | 2.0 / 2 | **D59** |
| P2 | Encaisser une facture au comptoir | Facture, montant, mode, confirmer | 3 gestes | « Encaisser le total » prérempli ; montant libre en second | 3 → **2** | Encaisser la part d'un autre comptoir : refus serveur (D6) | 2 | — |
| P2 | Encaisser et remettre (facture) | Deux actions séparées | Deux gestes quand tout se passe ensemble | Bouton combiné affiché seulement si la ligne est prête et payée sur place ; deux opérations, un seul envoi | 2 → **1** | Paiement et remise restent indépendants dans le registre | 2 | D56 |
| P2 | Voir la facture d'une table | Accueil, table, facture | — | Toucher la table | **1–2** | — | 2 | — |
| P2 | Table partagée | Demande au titulaire, accord | Conforme | Notification actionnable chez le titulaire | 2 → 2 | Hors ligne : accord consigné par le gérant (S66) | 2 | — |
| P2 | Changement de table | Absent | — | Déplacer le groupe ; facture, prix et dettes inchangés (S18) | — → 2 | Prix d'espace : figés sur les lignes | 2 | — |
| P2 | Relève du comptoir | Absente | — | Comptage sortant, puis entrant ; auteurs conservés | — → 2 étapes | Argent en transit non transféré en silence | 2 | — |
| P2 | Annulation après remise | Perte systématique | Bouteilles intactes perdues pour le stock | Perte par défaut ; retour au stock sur contrôle explicite ; remboursement tracé | — | Fraude par faux retour | 2 | **D58** |
| P3 | Recherche rapide (commande, serveur, table) | Recherche équipe seulement | — | Champ unique en mode Rush, composants existants | — | — | 2.0 | — |
| P3 | Classement des serveurs | Absent | Archives sur ventes encaissées | Ventes remises attribuées au vendeur ; pourboires exclus | — | Biais selon qui encaisse | 6 | **D61** |
| P3 | Retrait du patron, consommation du personnel | `expense.record` | Qui confirme ? | À décider au Lot 3 | — | — | 3 | Lot 3 |

---

## 5. Analyse des mouvements (11 questions)

Légende : **D** déclenche · **V** valide · **R** responsable · **I** informations · **A** gestes actuels → cible · **Au** automatisable · **G** groupable · **C** confirmations indispensables · **Imp** impact caisse, stock et rapports · **E** erreurs, annulation, coupure · **Cor** correction sans perte d'historique.

1. **Commande** : D serveur · V gérant du comptoir · R serveur (titulaire de la facture) · I table, articles, quantités · A ≈ 6 → 5 · Au prix figé, comptoir par défaut · G plusieurs lignes en une commande · C aucune (envoi) · Imp réservation à l'acceptation (D16) · E hors ligne : `Sur ce téléphone`, QR, code ; renvoi idempotent · Cor annulation de ligne, motif.
2. **Vente directe** : D gérant · V lui-même (mission de vente) · R gérant · I articles, mode · A 2+n → 1+n · Au prix, sortie · G vente, encaissement, sortie (`sale.direct`) · C aucune · Imp caisse +, stock −, ventes · E bouton verrouillé, même clé · Cor contre-passation avec motif.
3. **Paiement** : D serveur ou gérant · V gérant du comptoir (réception) · R qui encaisse · I facture, montant, mode · A 3 → 2 · Au total prérempli · G avec la remise si simultanée · C montant · Imp caisse ou argent détenu · E renvoi idempotent · Cor contre-passation.
4. **Remise d'argent** : D serveur (déclare) · V destinataire (montant compté) · R émetteur jusqu'à réception (en transit) · I montant · A 2 + 2 · Au rien · G plusieurs paiements en une remise · C **compté par le destinataire** (D6) · Imp transit → caisse ; écart · E déclaration hors ligne : en attente · Cor écart examiné, jamais corrigé en silence.
5. **Annulation** : D serveur (demande) ou gérant · V gérant qui a accepté la ligne (S19) · R auteur · I ligne, motif · A 3 → 2 · Au libération de réservation · G plusieurs lignes · C motif · Imp avant remise : réservation libérée ; après : perte (D58) · E demande hors ligne en attente · Cor contre-passation.
6. **Crédit** : D gérant · V personne autorisée (`credit.grant`) · R qui autorise · I client, montant, échéance · A 3 · Au non · G non · C **autorisation** · Imp créance, pas de caisse · E refus si droit absent · Cor remboursement par écriture (Lot 3).
7. **Dépense** : D gérant · V selon le plafond · R auteur · I montant, motif, pièce · A 3 · Au non · G non · C motif · Imp caisse − · E — · Cor contre-passation.
8. **Retrait du patron** : D patron (ou gérant pour lui) · V **à décider** (confirmation du patron) · R patron · I montant · A — · Au non · G non · C confirmation nommée · Imp caisse − · E — · Cor contre-passation (Lot 3).
9. **Remise physique** : D gérant du comptoir · V lui-même · R gérant · I quantité · A 2 → 1 (totale), 2–3 (partielle) · Au quantité restante préremplie · G avec l'acceptation (D56) · C aucune · Imp stock sorti au coût figé, ventes · E stock insuffisant : refus · Cor annulation après remise (D58).
10. **Approvisionnement** : D magasin · V destinataire (réception) · R émetteur en transit · I articles, quantités, état · A — · Au calcul du stock · G par bon · C quantité reçue · Imp stock · E réception comptée une seule fois (Indigo-08) · Cor contre-passation (Lot 3).
11. **Stock (contrôle des restes)** : D gérant ou serveur désigné · V gérant principal · R compteur · I comptage · A — · Au attendu calculé dans `domain` (C2) · G par frigo · C écart · Imp écart de stock · E — · Cor nouveau comptage, historique gardé (Lot 3).
12. **Liqueur (bouteille ouverte)** : D gérant · V — · R comptoir · I ml · A — · Au ml restants, coût du shot · G — · C — · Imp stock en ml · E — · Cor (Lot 3).
13. **Facture partagée** : D serveur · V titulaire · R chaque serveur pour ses lignes · I table, facture · A 2 · Au notification · G — · C **accord du titulaire** · Imp aucun · E sans réponse : pas d'ajout (S66) · Cor —.
14. **Changement de table** : D serveur ou gérant · V — · R titulaire · I nouvelle table · A 2 · Au prix figés · G groupe entier · C aucune · Imp aucun · E hors ligne en attente · Cor déplacement inverse, journal (Lot 2).
15. **Relève** : D gérant sortant · V gérant entrant (comptage) · R chacun pour sa période · I deux comptages · A 2 étapes · Au attendu · G — · C deux comptages distincts · Imp transfert de responsabilité · E coupure : relève en attente, rien n'est transféré en silence · Cor écart examiné (Lot 2).
16. **Ouverture** : D gérant ou serveur désigné (mission) · V gérant principal · R ouvreur · I restes, fonds de caisse · A — · Au — · G — · C comptage · Imp fonds de caisse · E — · Cor (S31–S32 faits).
17. **Clôture** : D gérant principal · V patron (lecture) · R gérant principal · I comptages · A — · Au synthèse · G — · C écarts visibles · Imp rapports · E soirée jamais coupée (D22) · Cor (Lot 3).
18. **Salaire** : D patron · V patron · R patron · I base, primes, avances · A — · Au calcul (S48) · G — · C **retenue validée par une personne nommée** (D18) · Imp dette employé · E — · Cor (Lot 6).
19. **Billetterie** : Pro (7.5) ; dérogation validée par une personne nommée (D8).
20. **Hors ligne** : D tout appareil · V serveur à la synchronisation · R auteur · I opération signée · A identique en ligne · Au envoi automatique · G — · C rien n'est appliqué sans le serveur, le code seul ne déclenche aucune écriture financière ni de stock (D45) · Imp en attente · E durée (D42, D54) · Cor `À vérifier`, rien n'est supprimé (D21).

---

## 6. Contradictions avec les décisions validées

| Planche | Image | Décision qui prime | Traitement |
|---|---|---|---|
| Indigo-02 | Code de secours de 16 caractères | D45 : 8 caractères | Garder 8. |
| Archive-137 | « Perdues si vous vous déconnectez » | D21 | Message conforme : la déconnexion attend l'envoi. |
| Archive-65 | Retour en stock et remboursement après remise | Moteur : perte | D58 à arbitrer. |
| Archive-135 | Reçue / Remise / Servie | Vocabulaire officiel | Non repris. |
| Archive-134 | Choix obligatoire du gérant | Principe d'une action | Comptoir par défaut (D59). |
| Indigo-12, Archive-110 | « Suspendu » | Phases D4 | D62. |
| Archive-113 | Prix fixé dans l'image | D1, D3, D23 | Paramètre versionné. |
| Archive-49/50 | Classement sur ventes encaissées | Registre : indépendant de l'encaisseur | D61. |
| Archive-104 | Pièces jointes au support | D19 | Exclu sans autorisation du patron. |
| Archive-27, 47, 48 | WhatsApp, fiche client, vocal | Lots Pro, données personnelles | Exclus avant leurs modules. |
| Toutes | Marques réelles, portraits réalistes | Image de marque | Photos du club, visuels génériques ou initiales (D55). |
| D5 | G2/G3 comme référence | — | Remplacé par Nuit Indigo (D55). |

---

## 7. Décisions proposées (⏳)

- **D55** : Nuit Indigo remplace G2/G3 (D5) comme référence visuelle. Le hibou D6 et Manrope sont conservés. Violet pour agir, or pour le VIP, menthe avec libellé pour confirmé, ambre pour en attente. Ni marque réelle, ni portrait réaliste : photo du compte ou initiales.
- **D56** : « **Accepter et remettre** » = une opération serveur atomique (`line.serve`) avec un seul UUIDv7. Elle réunit le contrôle du stock, l'acceptation, la réservation et la sortie au coût figé. *À arbitrer* : si le stock ne couvre pas toute la quantité, l'action est **refusée entièrement** avec la proposition « Accepter uniquement » ou « Remettre partiellement » (recommandé), ou elle remet automatiquement le disponible. Le bouton combiné « Encaisser et remettre » d'une facture envoie deux opérations dans un même envoi ; paiement et remise restent distincts.
- **D57** : **mode Rush** par appareil, activé à la main. Une suggestion apparaît au-delà d'un seuil de commandes en attente (paramètre du club, 8 par défaut). Il ne change que la présentation : jamais un droit, une autorisation financière ou un contrôle de stock.
- **D58** : **annulation après remise**. Par défaut, c'est une perte (comportement actuel). Retour au stock seulement pour un article **intact et fermé**, sur contrôle explicite du gérant qui a accepté la ligne, avec motif. Le remboursement est une sortie de caisse distincte, avec auteur.
- **D59** : **comptoir par défaut par espace**. La commande part vers le comptoir de l'espace, modifiable avant l'envoi. Aucun choix de gérant n'est demandé au serveur.
- **D60** : favoris du comptoir. Les 8 articles les plus vendus de la soirée précédente, épinglables par le gérant principal.
- **D61** : bases de calcul. Le **classement** et les « ventes du serveur » se fondent sur les ventes **remises**, attribuées au titulaire de la commande, annulations déduites, pourboires exclus et sans tenir compte de qui encaisse. La **comparaison** « vs soirée précédente » se fait avec la dernière soirée clôturée du même jour de la semaine, à la même heure écoulée depuis l'ouverture.
- **D62** : « Suspendu » = affichage de la phase D4 « consultation et export » après la grâce. Aucun nouvel état.
- **D54** (déjà proposée) : fin d'une soirée ouverte pour la durée hors ligne.

Reportées, sans décision maintenant : retrait du patron et consommation du personnel (Lot 3), casiers (7.7), messagerie vocale (7.3), réservations et WhatsApp (7.4), déconnexion d'un utilisateur par le Super Admin (Lot 5, avec motif et journal).

---

## 8. Plan d'intégration progressive

Principe : aucune réécriture du moteur. Toute écriture passe par `applyOperation`. Les jetons sont dans `packages/ui`. Les écrans sont migrés un par un, avec des captures avant et après.

| Étape | Contenu | Réutilise | Critères |
|---|---|---|---|
| **2.0 Comptoir rapide** | Actions sur la carte (Accepter et remettre, Accepter, Remettre, Remettre partiellement, Refuser) ; opération `line.serve` (D56) ; stepper de quantité ; vente directe en 1 geste ; favoris ; mode Rush ; recherche rapide | `line.decide`, `line.deliver`, `sale.direct`, file en direct, réveil (`wakeClub`) | Accepter et remettre en 1 geste ; double toucher et renvoi → 1 opération ; stock insuffisant → refus clair ; remise 6/12 → 6 réservées ; Rush sans aucun droit nouveau (test) ; 3 articles en moins de 15 s mesurés sur téléphone tactile |
| **2.0b Jetons et coque Nuit Indigo** | Jetons de couleur, rayon et densité ; coque : barre latérale (ordinateur), navigation basse (mobile), sélecteurs club et comptoir distincts, état en ligne, notifications, bandeau Rush compact | `packages/ui`, Manrope, D6 | Contraste AA ; cibles ≥ 48 px ; 320 à 1920 px ; aucun nom coupé ; menus filtrés par les droits réels |
| **2.0c Écrans du Lot 1 migrés** | Comptoir, commande serveur, synthèse, équipe, supervision | Composants de liste existants | Recapture des écrans modifiés seulement ; scénarios `demo:lot1` et `demo:lot1c` verts |
| **2.1 et suivantes** | Découpage du Lot 2 validé, directement en Nuit Indigo, avec les 11 scénarios imposés | — | Critères de la feuille de route et points de vigilance |

Ordre de risque : 2.0 touche le flux d'argent et de stock (tests d'abord : domaine, intégration PostgreSQL, Playwright avec coupure). 2.0b et 2.0c sont visuels et ne changent aucune règle.
