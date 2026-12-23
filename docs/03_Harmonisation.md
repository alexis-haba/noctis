# NOCTIS — Harmonisation des sources

Version 1.0 · 14 décembre 2026 · Décision [D27](01_Registre_decisions.md)

Ce document tranche **une fois pour toutes** les contradictions entre les sources d'origine. Il fixe aussi le vocabulaire officiel et les données de démonstration. Les sources d'origine ne sont pas modifiées. En cas de doute, ce document et le registre des décisions font foi.

## 1. Ordre de priorité des sources

1. [Registre des décisions](01_Registre_decisions.md).
2. Ce document d'harmonisation.
3. Cahier des charges v1 (S01–S80, annexes A–G).
4. Matrice Permissions v1, pour les droits.
5. Parcours v1 (E01–E55), pour l'enchaînement des écrans.
6. Maquettes : G3 (089–174) pour la mise en page, G2 (036–088) pour les jetons visuels.
7. Documents 01–07.
8. Schéma SQL v0.1 : point de départ technique seulement, entièrement refondu (D24).
9. Obsolètes, consultés pour le contenu seulement : maquettes G1 (001–035, 175–178), prototypes HTML, `05_Reference/Cahier des charges bar.pdf`.

## 2. Contradictions tranchées

| # | Sujet | Ce qui fait foi | Ce qui est écarté | Réf. |
|---|---|---|---|---|
| C1 | Modèle de prix | Prix **par rôle et par formule**, par établissement : Standard (patron 0 / GP 250 000 / G 150 000 / S 50 000) et Pro (patron 500 000 / associé 200 000 / GP 350 000 / G 250 000 / S 100 000), tous paramétrables | Forfait Pro de 10 comptes (doc 05, maquettes 163/165/166, SQL `tarif`) ; patron gratuit en Pro (030/032) ; offres Essentiel / Premium / Personnalisé (G1) | D1, D3, D23 |
| C2 | Offre gratuite | **Aucune** offre gratuite permanente ; essai de 30 jours, une fois par établissement | « Gratuit » comme offre de repli (doc 05, 166, 171) | D2 |
| C3 | Fin d'abonnement | Grâce de 7 j → consultation et export pendant 90 j → archivage avec préavis ; une soirée ouverte n'est jamais interrompue | Retour au gratuit (doc 05, 171) ; suspension immédiate (053) | D4, D22 |
| C4 | Acompte VIP | Paramètre par club, **obligatoire par défaut** ; une demande sans acompte reste « provisoire » | « Acompte facultatif » comme règle unique (149/150) | D7 |
| C5 | Promotions SaaS | Gestes manuels en V1 ; promotions configurables ensuite | Engagement −10 % / −15 % et codes promo au lancement (032, 054) | D15 |
| C6 | Activation | Lien ou code d'invitation, puis mot de passe, puis PIN à 6 chiffres ; SMS pour la récupération seulement | Activation par SMS (164) | D11 |
| C7 | Droits individuels | Rôle + missions + ajustements bornés par le plafond du rôle | Cases à cocher libres par employé (163), interprétées comme des ajustements bornés | D14 |
| C8 | Paiement entre comptoirs | Standard : par comptoir ; Pro : centralisé avec reversements ; transferts confirmés | Question ouverte des docs 03 et 06 | D6 |
| C9 | Pourboire | Champ **vide par défaut**, rempli uniquement sur instruction du client ; rattaché au paiement | Pourboire pré-rempli (103) | S68 |
| C10 | Entrée « Mixte » | Deux régimes : **gratuite** ou **payante**, plus une dérogation Pro par événement | « Mixte » (004, 176) | S09 |
| C11 | Associés | Variante du patron, Pro uniquement, droits bornés | Absence dans le SQL v0.1 | D1, S01 |
| C12 | Prix par espace et par période | Prix par **espace** (et section VIP), programmation horaire Pro, packs | Un seul prix par format (SQL v0.1) | S34, S64 |
| C13 | Paie | Dettes calculées et retenues proposées, toujours validées par une personne | « Aucune retenue automatique » comme seule règle | D18 |
| C14 | Accès du support | Autorisation explicite du patron, plus un périmètre et une durée | Accès sur simple approbation interne | D19 |
| C15 | Double entrée hors ligne | Refusée, sauf dérogation journalisée ; un seul poste ou des séries réparties | Acceptation puis signalement (doc 01, D4) | D8 |
| C16 | Soirées par jour | Plusieurs soirées par date métier, une seule en exploitation à la fois ; une soirée traverse minuit sans changer d'identité | `UNIQUE(club, jour)` du SQL v0.1 | D28 |

## 3. Écarts de données des maquettes (à ne pas reproduire)

| Écart | Valeur retenue |
|---|---|
| Prestige Club payant (047, 089) ou gratuit (132, 147, 151) | **Payant** (D20) |
| « Nuit Indigo » le 12 ou le 19 décembre | Données fictives régénérées par le *seed* ; aucune date reprise des maquettes |
| PIN à 6 chiffres (042) ou à 4 chiffres (162) | **6 chiffres** |
| Guiluxe à 20 000, 25 000 ou 30 000 FG | Normal : prix par espace (C12) |
| Logos « Midnight Pulse » et « N » (G1) | **Hibou D6** uniquement |
| Fond bordeaux néon (G3) | Fond **Minuit** de G2, néon atténué (D5) |

## 4. Écarts du schéma SQL v0.1 corrigés en v0.2

| Problème constaté (exécuté) | Correction prévue |
|---|---|
| Serveur refusé comme titulaire d'une caisse provisoire (S32) | Titulaire autorisé selon le rôle **ou** la mission |
| Une seule tenue par comptoir et par soirée (S12/S13) | Postes successifs avec relève (normale, provisoire, forcée) |
| Affectation supérieure au paiement acceptée | Contrainte « total affecté ≤ montant confirmé », vérifiée en transaction |
| Stock négatif accepté | Contrôle du disponible sur **toutes** les sorties ; exception tracée seulement |
| Prix figé et paiement confirmé modifiables | Triggers d'immutabilité ; corrections par contre-passation |
| RLS absente | RLS sur toutes les tables des clubs, avec un rôle applicatif sans `BYPASSRLS` |
| Pas d'état ni de quantités par ligne | Lignes avec états, quantités commandée / réservée / remise / annulée |
| Paiement incomplet | Payeur, encaisseur, transit, monnaie, solde client, trop-perçu |
| Un seul crédit par vente | Crédits multiples rattachés aux lignes |
| Super Admin non journalisable | Audit sur un compte plateforme, et non sur un membre |
| `tarif.inclus` typé en montant | Grille par rôle versionnée (D23) |
| Idempotence limitée aux transferts | Journal d'opérations pour toutes les écritures |
| Pas de marquage des données de démonstration | Clubs de démonstration isolés (S80) |

## 5. Vocabulaire officiel et glossaire du code

L'interface utilise uniquement le **terme officiel**. Le code utilise la traduction anglaise indiquée.

| Terme officiel (interface) | Variantes rencontrées, à ne plus utiliser | Code |
|---|---|---|
| Établissement, club | Boîte, bar (pour l'établissement) | `club` |
| Formule Standard / Pro | Gratuit, Essentiel, Premium, offre | `plan` (`standard`, `pro`) |
| Abonnement | Licence | `subscription` |
| Compte facturé | Licence, siège | `billable_seat` |
| Patron, associé | Propriétaire, gérant-propriétaire | `owner`, `partner` |
| Gérant principal | GP, manager principal | `head_manager` |
| Gérant | Barman, caissier | `manager` |
| Serveur | Serveuse, commercial | `waiter` |
| Mission | Délégation, rôle temporaire | `mission` |
| Remplacement du gérant principal (mission d'une soirée, D32) | Intérim, GP par intérim | `mission` de type `head_manager_replacement` |
| Clôture exceptionnelle (par le patron, D32) | Fermeture forcée | `exceptional_close` |
| Ajustement de droit (accord ou restriction du patron, D14) | Permission spéciale | `permission_adjustment` |
| Droits effectifs (diagnostic) | Permissions, habilitations | `rights` (`rightsReport`) |
| Accord nominatif (crédit, remise, dérogation, D34) | Autorisation, validation, visa | `approval` (`own`, `confirmation`, `code`) |
| Code d'accord (usage unique, lié à une opération) | Code de validation, OTP | `approval_code` |
| Affectation d'emplacement (gérant ↔ emplacement de stock) | Habilitation stock | `stock_assignment` |
| Position du serveur (détenu, en transit, à remettre par comptoir, D33) | Caisse du serveur | `waiter_position` |
| Téléphone emprunté (session limitée à la soirée, D35) | Appareil prêté, session invité | `borrowed` (session) |
| Paramètres de sécurité (versionnés, bornés, D35) | Politique de mots de passe | `security_policy` |
| Réserve privée (exclue des affectations automatiques, D37) | Cave du patron | `private` (stock_location) |
| À vérifier : droit retiré entre la saisie et la réception | Opération suspecte | `RIGHTS_CHANGED` |
| Mémo de soirée (opération de démonstration 0.12) | Note, message | `night_memo` |
| Boîte d'envoi (saisies du téléphone en attente) | File, outbox, brouillons | `outbox` |
| Catégorie officielle du catalogue central (D70) | Rayon, famille | `catalog_category` |
| Pays et sa configuration versionnée (D71) | Marché, région | `market`, `market_version` |
| Coffre local (clé de l'appareil protégée par le PIN) | Trousseau, keystore | `vault` |
| Session remplacée (connexion sur un autre appareil, S06) | Session expulsée | `SESSION_REPLACED` |
| Récupération du compte (mot de passe oublié, D38) | Réinitialisation, reset | `recovery` |
| Procédure assistée (lien remis par un responsable, D38) | Déblocage manuel | `assisted` (canal de `recovery`) |
| Remplacer la session (confirmation, D39) | Forcer la connexion | `replace_session`, `login_ticket` |
| Fournisseur de messages (SMS, e-mail) | Passerelle | `messaging`, `provider` |
| Mémo de soirée (note d'équipe, D41) | Message, post-it | `memo` |
| Synchronisation (envoi de la boîte d'envoi, flux des changements) | Sync, rafraîchissement | `sync`, `cursor` |
| QR d'une saisie (transmise par un collègue, D43) | Code-barres, ticket | `qr`, `relay`, `relayed_by` |
| QR découpé en parties (D45) | QR multiple | `NXP` (partie), `splitQr`, `QrAssembler` |
| Code de secours (huit caractères, D45) | Code court, PIN de commande | `rescue code` (`rescueCode`, `normalizeRescue`) |
| Vue de service (copie de la soirée gardée sur l'appareil, Lot 1) | Cache, instantané | `service snapshot` (`ServiceSnapshot`), `view` |
| Tampon de la vue (réveil des appareils) | Version, horodatage | `stamp` (`/club/service/wait`) |
| Demande d'annulation (validée par le gérant concerné) | Ticket d'annulation | `cancel_request` (`line.cancel_request`, `line.cancel_decline`) |
| Espace, table ordinaire, table VIP (D46) | Zone, salle, carré | `area`, `venue_table`, `vip_section` (`area.save`, `table.save`) |
| Vente directe (client debout, au comptoir) | Vente comptoir | `sale.direct` (commande `kind = 'direct'`) |
| Saisie portée par un autre compte (D43) | Saisie étrangère | `carried`, `CARRIED_BY_OTHER` |
| Clé de l'appareil (signature des saisies, D43) | Certificat | `device key`, `public_key` |
| Invitation | Lien d'inscription, parrainage | `invitation` |
| Appareil, code d'appareil (D12) | Téléphone, terminal | `device`, `short_code` |
| Session (une seule par compte) | Connexion | `session` |
| Soirée | Nuit, journée, service | `night` |
| Espace | Zone | `area` |
| Section VIP | Carré VIP | `vip_section` |
| Table | Place | `venue_table` (nom réservé en SQL) |
| Comptoir | Bar (pour le poste de service) | `counter` |
| Poste (tenue d'un comptoir par une personne) | Shift, session de caisse | `shift` |
| Caisse d'entrée | Billetterie (pour la caisse) | `shift` de type `entry` |
| Magasin | Réserve, dépôt | `storeroom` |
| Frigo | Chambre froide, glacière | `fridge` |
| Emplacement (magasin, frigo, comptoir) | Stock | `stock_location` |
| Étagère (stock d'un comptoir) | Rayon | `counter_shelf` |
| Format (de vente) | Article, déclinaison | `sale_format` |
| Réglages (écran de configuration) | Paramètres, administration | `settings` (route `/reglages`) |
| Groupe | Client, tablée | `party` |
| Facture (note du client) | Addition, ticket, vente | `tab` |
| Fonds de caisse | Fond | `float` (transfert `safe_to_counter`) |
| Commande | Demande, bon | `service_order` (nom réservé en SQL) |
| Ligne | Article | `order_line` |
| Réservation (de stock) | Blocage | `stock_reservation` |
| Remise (de la boisson) | Livraison, service | `delivery` |
| Remise d'argent (au comptoir) | Versement, dépôt | `cash_handover` |
| Encaissement, paiement | Règlement, recette | `payment` |
| Affectation (d'un paiement) | Imputation | `allocation` |
| Monnaie à rendre, solde client | Reste, avoir client | `change_due`, `customer_balance` |
| Crédit (dette d'un client) | Ardoise | `credit` |
| Transfert (argent ou stock) | Mouvement | `transfer` |
| En transit | En attente de dépôt | `in_transit` |
| Coffre | Caisse principale | `safe` |
| Retrait, collecte | Prélèvement | `withdrawal`, `collection` |
| Dépense, avance de frais | Sortie de caisse | `expense`, `expense_advance` |
| Écart | Manquant, différence | `variance` |
| Clôture (provisoire, définitive) | Fermeture, fin de service | `closing` |
| Relève | Passation | `handover` (`shift_handover`) |
| Sous-catégorie | Sous-famille | `subcategory` |
| Examen d’un écart (contestation, recomptage, arbitrage) | Révision, réclamation | `variance_review` (`contest`, `recount`, `arbitrate`) |
| Mode d’approvisionnement (simple, double contrôle) | Mode magasin | règle `stock.supply_mode` (`simple`, `dual`) ; ancien réglage `storeroom_mode` (D100) |
| Prise en charge du stock (reprise automatique, intelligente, stricte, D99) | Passation, inventaire d’ouverture | `stock_takeover` (`auto`, `smart`, `strict`) ; incident `stock_incident` ; contrôle demandé `stock_check_request` ; procédure exceptionnelle `stock_takeover_bypass` |
| Règle de gestion (D100) | Paramètre, option | `business_rule` (portées `club`, `area`, `counter`, `location`) |
| Bouteille entamée, dose (D99, 3.4) | Bouteille ouverte, mesure | `open_bottle`, `bottle_event`, format `dose_ml` |
| Caisse provisoire | Caisse temporaire | `shift` de type `provisional` (mission `provisional_till`) |
| Mise en quarantaine (saisie hors période) | Rejet automatique | `quarantine_item` (`quarantine.resolve`) |
| Régularisation | Rectification | `adjustment` |
| Contre-passation | Annulation comptable | `reversal` |
| Registre | Journal des mouvements | `ledger` |
| Opération (envoyée par un appareil) | Action, requête | `operation` |
| Reçu (provisoire, duplicata) | Ticket de caisse | `receipt` |
| Billet, série, passage, dérogation | Entrée, ticket | `ticket`, `ticket_series`, `admission`, `admission_override` |
| Réservation VIP | Booking | `booking` |
| Lot (de stock) | Arrivage | `stock_lot` |
| Dette du personnel, retenue | Débit salarial | `staff_debt`, `payroll_deduction` |
| Demande d'ajout à une facture (facture partagée, D50) | Partage, co-facture | `tab_share` |
| Code de secours, déclaration par code (D45, D51) | Code de repli, ticket papier | `rescue_code`, `rescue_declaration` |
| QR compact (D51) | QR v2 | `NX2` (préfixe), `compact` |
| Accepter et remettre (D56) | Servir, valider | `line.serve` |
| Quantité refusée (D56) | Reliquat, manquant | `refused_qty` |
| Mode Rush (D57) | Mode coup de feu | `rush` |
| Comptoir par défaut d’un espace (D59) | Bar attitré | `default_counter_id` |
| Favori (du comptoir, personnel), produit fréquent (D60) | Raccourci | `favorite_list` (portée `counter` ou `member`), `frequent` |
| Devenir du produit annulé (D58) | Sort | `outcome` |
| Maintenance programmée (D64) | Panne, coupure | `maintenance_window` |
| Impayé qualifié, responsable du recouvrement (D83) | Dette du serveur | `unpaid_case`, `recovery_member_id`, `credit_author_ids` |
| Dossier de suivi d’un écart, traitement confié (D75) | Dossier clos | `variance_assignment`, `variance.assign` |
| Entrant absent, caisse confiée à un autre gérant (D79) | Relève annulée | `handover_reroute`, transfert `rerouted` |
| Constat de remise d’une ligne orpheline (D80) | Validation forcée | `observedReason` (`line.serve`) |
| Espèces tardives (D77) | Argent perdu | `late_cash` |

**États affichés :** Confirmé · En attente · Hors ligne. Pour un envoi : Sur ce téléphone → Envoyée → Reçue → À vérifier.

## 6. Données de démonstration de référence

Les trois établissements fictifs de D20 (Le Baobab, Prestige Club, Club Horizon) remplacent toutes les données des maquettes. Ils sont détaillés au §0 de la [feuille de route](02_Feuille_de_route.md). Noms des personnes, produits et prix : générés par le *seed*, fictifs et marqués « démonstration ».
