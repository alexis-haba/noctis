# Lot 2 — matrice des critères (état au 23/12/2026)

Statuts :
- **Terminé** : règle serveur testée, et parcours joué dans l'interface.
- **Partiel** : règle testée mais parcours incomplet, ou l'inverse.
- **Manquant** : non réalisé.
- **Reporté** : hors du Lot 2 selon la feuille de route ou le registre.

Un critère n'est jamais compté comme terminé sur la seule foi de l'API.

Abréviations des preuves :
- `db:` → `packages/db/test/…`
- `api:` → `apps/api/test/…`
- `dom:` → `packages/domain/src/…`
- Scénarios (dans l'interface réelle, captures dans `docs/tests/lot2/finalisation/`) :
  - `lot2d` → `pnpm demo:lot2d`
  - `lot2e` → `pnpm demo:lot2e`

## Critères de la feuille de route

| # | Critère | Statut | Preuves (tests · parcours) |
|---|---|---|---|
| 1 | Contrôle n° 2 (S19) : le gérant principal annule une ligne qu'il a lui-même acceptée | Terminé | `dom:permissions/controls.test.ts` (n° 2) · `db:lot2-cancel` (gérant d'origine, successeur) · lot2e P07 (demande puis validation dans l'interface) |
| 2 | Contrôle n° 5 (S32) : caisse provisoire du serveur désigné sous mission de vente | Terminé | `db:lot2-s32` (refus sans mission, ventes, reprise, fin de mission, comptage du stock transmis) · lot2e S32-01/02, D74-01 à 03 (ouverture de la soirée, ouverture de la caisse, reprise par le gérant) |
| 3 | Contrôle n° 8 (S66) : ajout à la facture d'un collègue avec son accord | Terminé | `db:lot1-shared` (D50 : silence, accord, refus) · `dom:controls.test.ts` n° 7 et 8 · scénario lot1c |
| 4 | T02 : VIP 03, deux comptoirs, ajout refusé → facture séparée, annulation par le mauvais gérant refusée puis acceptée | Terminé | `db:lot2-t02` enchaîne toute la recette : ajout refusé avec motif, facture séparée sur la même table VIP, deux comptoirs, soldes distincts au prix VIP figé (2 unités et 1 unité), annulation refusée au gérant du Bar 2 puis acceptée par le gérant d’origine (1 unité et 1 unité). |
| 5 | Annulation par le gérant principal seulement s'il a accepté la ligne ou remplace officiellement | Terminé | `db:lot2-cancel` (« après la fin de son poste, son successeur valide ; un autre gérant, non ») · `db:rights` (D32) |
| 6 | Un remplacement expiré ne laisse aucun droit | Terminé | `db:rights` « une mission expirée ne laisse aucun droit résiduel » |
| 7 | S18 : déplacer un groupe de VIP 05 sans toucher l'autre | Terminé | `db:lot2-transfer` S18 · lot2d (table VIP à plusieurs groupes, changement de table) |
| 8 | S34 : hausse à minuit sans effet sur une ligne de 23 h 55 | Terminé | `db:lot2-transfer` (prix figés) · `db:lot1-config` (S34) · `db:rights` (prix programmé : Pro seulement) |
| 9 | S64 : 10 bouteilles du Super VIP à 30 000 FG retirées au Plein air → 300 000 FG, stock du Plein air | Terminé | `db:lot2-s64` : tarif de l'espace du client à 30 000 FG, ligne à 300 000 FG, stock libre du comptoir de plein air −10, stock des autres comptoirs inchangé. |
| 10 | S65 : 100 / 24 réservées / 12 remises → 88 physiques, 12 réservées, 76 libres | Terminé | `dom:stock.test.ts` · `db:lot2-counter` (remise progressive) · lot2d P04 (tableau du frigo) · lot2e R-01 (reste mis à jour après une remise partielle : 2 sur 3) |
| 11 | S66 : sans réponse, aucun ajout ; **hors ligne, le gérant consigne l'accord des deux serveurs** | Terminé (D85 ✅) | En ligne : `db:lot1-shared`. Hors ligne : `db:lot2-s66` (accord consigné par le gérant, témoin nommé ; refusé aux deux serveurs concernés ; commande arrivée avant l'accord rejouée ; retrait motivé, saisies antérieures valables, suivantes refusées ; droit « Consigner l'accord de deux serveurs » de la matrice) · `db:lot2-outage` (coupures de 5 min, 30 min, 3 h) · lot2e S66-01, S66-02. |
| 12 | S12 : qui tenait le comptoir avant et après, avec les deux comptages | Terminé | `db:lot2-handover` (normale, forcée, saisie tardive) · `db:lot2-d74` · `api:service.test` (lecture à l'aveugle) · lot2d P09, lot2e D74-01 à 03 |
| 13 | S13 : facture de 300 000 FG payée 100 000 reprise avec 200 000 à percevoir, vendeur conservé | Terminé | `db:lot2-transfer` S13 · lot2d S13-01 |
| 14 | S32 : ventes attribuées à leur auteur ; la reprise met fin à la mission sans licence | Terminé | `db:lot2-s32` · lot2e |
| 15 | D6 (Standard) : règlement par comptoir, dépôt de chaque part confirmé par son comptoir | Terminé | `db:lot1-shared` D6 · lot2d P05 |

## Points demandés le 23/12/2026

| Point | Statut | Preuves |
|---|---|---|
| D74 · double comptage indépendant, révélé après les deux validations, trois écarts | Terminé | `db:lot2-d74` (60 000 / 55 000 / 52 000 → −5 000 / −3 000 / −8 000) · `api:service.test` (aucun montant visible avant le recomptage, pour l'entrant, le gérant principal et le patron) · lot2e D74-02, D74-03 |
| Caisse de l'entrant au montant reçu, sans dette automatique | Terminé | `db:lot2-d74` (caisse à 52 000, dette du personnel à 0) · lot2e |
| Contestation, recomptage journalisé, arbitrage | Terminé | `db:lot2-d74` (droits, refus de s'arbitrer soi-même, ALREADY_DONE) · `db:lot2-closing` · lot2e C-02 (arbitrage par l'associé) |
| Stock transmis : physique, réservé, libre, endommagé, justification | Terminé | `db:lot2-d74` (endommagé mis en quarantaine de stock, écart à examiner, auteur conservé) · lot2e D74-01 (étape « Stock transmis »). Les bouteilles ouvertes viendront avec leur module. |
| Approvisionnement simple ou à double contrôle, réglé par le patron | Terminé | `db:lot2-d74` (double contrôle par défaut, refus au gérant principal, mode simple, rejeu sans double sortie) · Réglages → « Approvisionnement » |
| Lignes acceptées non remises, lignes partielles | Terminé | `db:lot2-d74` (l'entrant remet le reste) · lot2e R-01 |
| Annulation demandée après le départ du gérant d'origine | Terminé | `db:lot2-cancel` (successeur au comptoir) |
| Argent encore détenu par les serveurs ; crédits et dettes antérieurs | Terminé | `db:lot2-d74` (créance de la facture inchangée) · lot2d P09 (argent détenu par un serveur) |
| Relève forcée en l'absence du titulaire | Terminé | `db:lot2-handover` (motif, transit au nom du titulaire absent) |
| Retour du gérant après une relève provisoire | Terminé | `db:lot2-d74` (chaîne titulaire → remplaçant → titulaire) |
| Saisies hors ligne reçues après la relève | Terminé | `db:lot2-handover` · `db:lot2-d74` (argent tardif dans l'ancien tiroir, remis par son titulaire) |
| Clôture de bout en bout avec une saisie hors ligne après chaque étape | Terminé | `db:lot2-closing` (5 étapes) · lot2e C-01 à C-05 |
| Chaque anomalie mène directement à son action | Terminé | lot2e C-01 (Décider, Compter, Réceptionner, Examiner, Remettre, Traiter ; refus motivé des saisies tardives) |
| Facture T7 : deux montants entre Accueil et Commandes | Terminé (corrigé) | Les deux écrans affichent le même total (servi + en attente) et précisent « dont … en attente ». L'espace affiché à l'accueil suit désormais les factures du serveur. Preuve : lot2e T7-01 et T7-02. |
| Reste à remettre après une remise partielle | Terminé | lot2e R-01 |
| Boutons et navigation fixe sur téléphone pendant le défilement | Terminé | lot2e D74-01b (bouton au-dessus de la barre fixe, positions mesurées) |
| Planches 06 et 07 | Terminé | lot2e P06-01 (75 000 déclarés, 70 000 comptés → écart −5 000 « à examiner », client à jour), P07-01, P07-02 (conséquences avant validation) |
| Ouverture par le serveur désigné depuis l'interface | Terminé | lot2e S32-01 (et lot1) |
| Partage hors ligne de facture (S66, consignation par le gérant, retrait d'accord) | Terminé (D85 ✅) | Voir le critère n° 11. |
| Contributions individuelles (S67, périmètre du Lot 2) | Terminé (D84 ✅) | `dom:contributions.test` : vente créditée à son auteur après reprise, ajout partagé et relève ; remise partielle ; annulation ; vente directe hors classement ; propriété « somme = ventes ». `api:service.test` (étendue s45 : équipe ou soi-même). Supervision → Serveurs : carte « Contributions de la soirée ». Partage 70/30, défis et primes : Lot 7.10 Pro. |
| Reste dû à la clôture définitive (impayés) | Terminé (D83 ✅) | `db:lot2-after-close` (définitive bloquée, qualification réservée à s41, ALREADY_DONE) · `db:lot2-finalisation` (titulaire, auteurs réels du crédit et responsable du recouvrement distincts ; ni dette du personnel ni double comptage des ventes) · lot2e C-04a à C-04c. Recouvrement, justificatifs et abandons : Lot 3. |
| Saisies légitimes reçues après la définitive | Terminé (D76 ✅) | `db:lot2-after-close` : régularisation, rapport complémentaire, rapport définitif inchangé (empreinte), doublon possible signalé puis refusé, commande non régularisable · `db:lot2-finalisation` (dépôt au coffre reçu après la définitive : réception comptée par le gérant principal, écart −500 à examiner et confié, ALREADY_DONE) · lot2e C-06, C-07. |
| États des écarts (constaté, contesté, recompté, arbitré) | Terminé (corrigé) | Le contrôle de clôture ne compte que les écarts « à examiner ». Chaque écart affiche son état et sa décision en clair (lot2e C-02, C-05). |
| Paiement sur plusieurs comptoirs selon la formule | Terminé (périmètre Lot 2) | Standard : D6 (`db:lot1-shared`, lot2d P05). Pro : `db:lot2-pro-payment` — accord nommé exigé ; une seule caisse reçoit le total ; renvoi idempotent ; second paiement et paiement simultané refusés ; ligne refusée non encaissable ; écart au nom de la caisse qui a encaissé ; Standard refusé même avec accord. **Reversement** : par le serveur, en deux temps (testé) ; d'une caisse ouverte à une autre : refusé, prévu au Lot 7.1 avec la traçabilité des reversements. |
| Clôture définitive et rapports | Partiel | Clôture définitive terminée. Les rapports (C1/C2, consultation) relèvent du Lot 3. |

## Décisions D75 à D85 (validées le 23/12/2026)

| Décision | Statut | Preuves |
|---|---|---|
| D75 · définitive avec écart non arbitré, dossier de suivi | Terminé | `db:lot2-finalisation` (affectation à qui verrouille, réaffectation par le patron, refus vers un serveur et par un gérant, arbitrage après verrouillage) · lot2e D75-01, D75-02 |
| D76 · régularisation d'un transfert réellement fait | Terminé | `db:lot2-finalisation` · voir « Saisies légitimes reçues après la définitive » |
| D77 · espèces tardives : définitive bloquée, dépôt au coffre | Terminé | `db:lot2-finalisation` (provisoire permise, `late_cash`, émetteur refusé à la confirmation, blocage levé) · lot2e D77-01, D77-02 |
| D78 · caisse provisoire limitée au comptoir | Terminé | `db:lot2-s32` (autre comptoir refusé, clôture de soirée et crédit refusés, auto-confirmation refusée, fin à la reprise) · accueil : seul le comptoir de la mission est proposé |
| D79 · entrant absent | Terminé | `db:lot2-finalisation` (caisse confiée, transfert « reporté », argent en transit au sortant, recomptage à l'aveugle) · lot2e D79-01, D79-02 |
| D80 · ligne tardive : refus motivé ou constat | Terminé | `db:lot2-finalisation` (constat réservé au gérant principal, stock sorti, reste dû à qualifier) · lot2e D80-01, C-03 |
| D81 · stock du seul comptoir tenu ; retrait explicite prioritaire | Terminé | `db:lot2-finalisation` (autre comptoir et magasin refusés, retrait d'affectation prioritaire, comptage antérieur conservé) |
| D82 · liste paginée « À traiter » | Terminé | `api:service` (accès réservé, pagination, soirée choisie, soirée inconnue) · lot2e D82-01 |
| D83 · impayé qualifié | Terminé | voir « Reste dû à la clôture définitive » |
| D84 · contributions | Terminé | voir « Contributions individuelles » |
| D85 · accord consigné, retrait | Terminé | critère n° 11 · règle des 60 s : `db:lot2-outage` (12 cas) |

## Parcours Standard et Pro

- **Standard** (Prestige, Baobab) : règlement par comptoir (D6), clôture de bout en bout, impayés, quarantaine, relève : `db:lot2-*`, lot2d.
- **Pro** (Horizon) : encaissement global sur accord (`db:lot2-pro-payment`), billetterie et tarifs programmés (`db:rights`), scénario lot2e complet.
- **Encaissement global Pro, en attendant le Lot 7.1** : aucune situation impossible à régulariser. Une caisse ne passe jamais sous zéro. Le remboursement en espèces d’une ligne encaissée à une autre caisse est refusé avec un message qui nomme cette caisse. Celle-ci remet la somme en deux temps, puis le remboursement passe ; le registre reste équilibré (`db:lot2-pro-payment`, 9 tests).
- **Démonstrations reproductibles** : un journal local (`.local/demo/runs.json`) suit les soirées de chaque scénario. Après un arrêt brutal, la relance — ou `pnpm demo:recover` — mène les soirées interrompues à la clôture définitive, uniquement par des opérations du moteur, sur les clubs de démonstration (`is_demo`) de la base de développement. Les autres clubs ne sont jamais touchés.
- Les fonctions Pro restent contrôlées par la formule active (entitlements), jamais codées en dur.

## Ancienne liste des décisions à valider (archivée)

Les décisions D75 à D85 sont dans le registre, chacune avec une recommandation. Le tableau de synthèse est dans `Lot2_decisions_D75_D85.md` :
- écart non arbitré ;
- quarantaine ;
- argent tardif sans caisse ouverte ;
- gestes de la caisse provisoire ;
- supervision à l'aveugle ;
- ligne arrivée après la fermeture ;
- caisse valant affectation ;
- soirées multiples à clôturer ;
- impayés qualifiés (D83) ;
- contributions du Lot 2 (D84) ;
- accord consigné et retrait d'accord (D85).

## Compléments du 23/12/2026 (validation du Lot 3)

- **Impayés Horizon : 90 000 FG puis 70 000 FG.** À la capture C-04c, trois impayés sont qualifiés, pour un total de 90 000 FG (50 000 + 20 000 + 20 000). Après la définitive, l'encaissement hors ligne de la facture n° 5 (20 000 FG) arrive en quarantaine. Le gérant principal le régularise (D76) ; le même encaissement venu d'un second téléphone est refusé comme doublon. Il reste donc 90 000 − 20 000 = **70 000 FG** à recouvrer : c'est la colonne « Reste à encaisser » du rapprochement. Le chiffre d'affaires ne change pas (vente comptée une fois), et la facture n° 5 passe « Impayé recouvré ». Contrôle automatique : scénario lot2e, « Clôture 6 · Impayés ».
- **Les 20 000 FG détenus par le serveur après la définitive (D77).** Ce sont les espèces de cette régularisation. Elles ne restent jamais sans issue : la soirée reste affichée et signalée dans « À traiter ». Son détenteur les dépose au coffre en deux temps, et une autre personne habilitée les compte (capture D77-03). Après la définitive, seul ce dépôt est accepté, jamais une remise à une caisse. Tests : `db:lot2-after-close` et lot2e.
- **Remboursement direct par la caisse qui a encaissé (Pro).** L'annulation et le devenir de l'article sont décidés au comptoir d'origine. La somme devient due au client. Le titulaire de la caisse qui a encaissé la verse (« Rendu au client »), sans attendre sa fermeture. Sa caisse ne ferme pas tant qu'un remboursement reste dû. Test : `db:lot2-pro-payment`.
