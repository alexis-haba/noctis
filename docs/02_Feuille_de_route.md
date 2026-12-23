# NOCTIS — Feuille de route détaillée

Version 1.1 · 14 décembre 2026 · Références : [registre des décisions](01_Registre_decisions.md), [rapport d'analyse](00_Rapport_analyse_NOCTIS.md), cahier v1 (S01–S80), parcours (E01–E55), matrice Permissions v1.

## Règles de conduite

1. **Un lot à la fois.** Un lot est terminé quand **tous** ses critères de validation sont cochés, que la démonstration a eu lieu et que le fondateur l'a validée par écrit.
2. À l'intérieur d'un lot, on avance **fonctionnalité par fonctionnalité** : spécification courte → validation → code et tests → démonstration.
3. Les exemples chiffrés du cahier (« Recette ») sont convertis en **tests automatisés**. Un critère qui n'est pas automatisable est vérifié manuellement et noté dans le procès-verbal du lot.
4. Critères **transverses**, applicables à chaque lot :
   - **T-ISO** : aucun accès croisé entre clubs (suite de tests d'isolation verte) ;
   - **T-IDEM** : toute nouvelle écriture passe par le journal idempotent (un rejeu ne crée aucun double effet) ;
   - **T-OFF** : toute action de service utilisable hors ligne affiche son état réel (Sur ce téléphone / Envoyée / Reçue / À vérifier) ;
   - **T-DROITS** : chaque action vérifie côté serveur rôle, mission, comptoir, titulaire de la ligne et formule, y compris lors de la synchronisation ;
   - **T-TRACE** : chaque écriture sensible porte auteur, club, soirée, heure réelle, heure de synchronisation et référence d'origine ; aucune suppression, seulement des corrections ;
   - **T-UI** : écrans conformes au design system (D5), en français, avec une cible tactile ≥ 48 px sur mobile et un contraste AA ;
   - **T-QUAL** : linter, typage strict et tests verts en intégration continue ; aucune régression des lots précédents.
5. Rien n'est publié ni déployé sans accord explicite (D26).

## §0 — Données de référence fictives (D20)

| | Le Baobab (petit) | Prestige Club (moyen) | Club Horizon (grand) |
|---|---|---|---|
| Formule | Standard | Pro | Pro |
| Entrée | Gratuite | Payante | Payante + VIP |
| Espaces | Salle | Salle (VIP Salle), Plein air (VIP Terrasse) | Salle, Terrasse, Plein air, Salon, chacun avec sa section VIP |
| Comptoirs | 1 + magasin | Principal, Plein air + magasin | 4 + magasin + caisse d'entrée |
| Équipe | 1 patron, 1 gérant principal, 4 serveurs | 1 patron, 1 associé, 1 GP, 2 gérants, 10 serveurs | même patron que Prestige, 2 associés, 1 GP, 4 gérants, 24 serveurs |
| Catalogue | 15 produits | 40 produits (spiritueux au verre et au shot) | 80 produits, packs, prix horaires |
| Cas particuliers | Serveur d'ouverture, coupure réseau | Ventes multicomptoirs, Mobile Money, crédits | Billetterie, réservations VIP, un serveur aussi employé au Prestige |

Les données sont générées par un script de *seed* déterministe, réinitialisable, et **jamais mélangées aux données réelles** (marquage démo, S80).

---

## Lot 0 — Fondations

**Objectif :** un socle sûr sur lequel chaque fonctionnalité s'ajoutera sans retour en arrière, et la preuve que le hors ligne fonctionne sur de vrais téléphones.

**Mode de travail** (consigne du 14/12/2026) :
- développement **autonome** entre **quatre points de validation** :
  - **A** = 0.2 à 0.4 ;
  - **B** = 0.5 à 0.8 ;
  - **C** = 0.9 et 0.10 ;
  - **D** = 0.11 et 0.12 ;
- commits locaux réguliers ;
- résultats des tests consignés dans `docs/tests/` ;
- je ne te sollicite entre deux points que pour une vraie décision métier, un changement important d'architecture ou une intervention sur ton poste ;
- à chaque point de validation, je te présente les réalisations, les tests, les problèmes et la démonstration.

| # | Étape | Dépend de | Démonstrable par |
|---|---|---|---|
| 0.1 | Registre, CLAUDE.md, harmonisation | — | Lecture des documents ✅ réalisée |
| 0.2 | Socle du dépôt et environnement de développement | D30 | Une commande qui installe, vérifie et teste |
| 0.3 | Conventions de développement et de sécurité + **preuve technique hors ligne** | 0.2 | Documents, contrôles automatiques et laboratoire hors ligne sur téléphone |
| 0.4 | Modèle de données conceptuel complet | 0.1, D28 | Diagramme et dictionnaire de données |
| 0.5 | Schéma v0.2 : noyau plateforme, clubs, membres, droits, RLS | 0.4 | Suite de tests d'isolation |
| 0.6 | Registre comptable et journal d'opérations idempotent | 0.5 | Rejeu d'opérations en base |
| 0.7 | Package `domain` : argent, volumes, temps, formules C1/C2 | 0.2 | Tests par propriétés |
| 0.8 | Données fictives (*seed*) des 3 clubs | 0.5, 0.6 | Base remplie et réinitialisable |
| 0.9 | API : socle, contexte club, identité, sessions, appareils | 0.5, 0.8 | Appels API scriptés |
| 0.10 | Droits effectifs et entitlements | 0.9 | Tableau de droits calculé par personne |
| 0.11 | PWA : coque, design system, logo D6 | 0.2 | Catalogue de composants sur téléphone |
| 0.12 | Moteur de synchronisation hors ligne et QR | 0.6, 0.9, 0.11 | Opération test en mode avion sur vrais téléphones |

### 0.2 — Socle du dépôt et environnement (D30)
- **Contenu :**
  - dépôt Git **local** ;
  - monorepo pnpm + Turborepo (`apps/web`, `apps/api`, `packages/domain`, `packages/sync`, `packages/ui`, `packages/db`, `packages/config`) ;
  - TypeScript strict, ESLint et Prettier ;
  - Vitest et Playwright installés ;
  - Docker Compose (PostgreSQL 18 de développement, PostgreSQL 18 de test jetable, Redis) ;
  - `.env.example` sans secret ;
  - script unique `pnpm verify` (formatage, lint, typage, tests).
- **Critères :**
  - [x] Depuis un dossier vide : clone local → `pnpm install` → `pnpm verify` réussit sans intervention manuelle.
  - [x] `pnpm db:up` démarre les bases ; `pnpm db:reset` recrée la base de test en moins de 30 s.
  - [x] Un secret placé par erreur dans un fichier suivi est détecté par le contrôle de pré-commit.
  - [x] Les versions de Node et de pnpm sont épinglées ; une version incorrecte provoque un message clair.

### 0.3 — Conventions de développement et de sécurité, preuve technique hors ligne
- **Livrables :**
  - `docs/04_Conventions.md` : structure des modules, nommage, glossaire, format des erreurs, messages en français, règles de migration, tests attendus par type de changement, définition de « terminé » ;
  - `docs/05_Securite.md` : modèle de menaces (téléphone perdu ou prêté, employé malveillant, club voisin, agent de support, rejeu, falsification de QR) ; correspondance avec OWASP ASVS niveau 2 ; règles sur les secrets, les mots de passe, le PIN, la 2FA, les sessions, la RLS, la journalisation sans données personnelles, les dépendances et les sauvegardes ;
  - `docs/adr/` : un enregistrement par choix d'architecture.
- **Preuve technique hors ligne** (`labs/offline-proof`, jetable, n'est pas le code de production) :
  - mini-PWA servie en HTTPS local ;
  - saisie d'opérations factices dans IndexedDB, avec un UUIDv7 dès la saisie ;
  - demande de stockage persistant ;
  - envoi vers un mini-serveur idempotent ;
  - relevé des capacités du navigateur (Background Sync, persistance, quota, Web Locks, WebCrypto, BroadcastChannel).
- **Critères :**
  - [x] Chaque invariant de CLAUDE.md est relié à un contrôle (test, contrainte SQL, règle de lint ou revue).
  - [x] Test automatisé (navigateur Chromium) : saisie hors ligne, puis fermeture brutale du navigateur, puis réouverture → les opérations sont toujours là ; au retour du réseau, 3 envois de la même opération → 1 seul effet sur le serveur.
  - [ ] Une fiche d'essai sur téléphone réel (Android, iPhone) est prête, et son tableau des capacités est rempli pour chaque téléphone testé.
  - [x] L'audit des dépendances est intégré à `pnpm verify` (aucune vulnérabilité critique connue).
  - [ ] Les documents sont relus et validés par toi.

### 0.4 — Modèle de données conceptuel (avant tout SQL)
- **Livrables :**
  - diagramme entités-relations par domaine (plateforme, club et équipe, catalogue et prix, soirée et service, argent, stock, billetterie, VIP, paie, assistance) ;
  - dictionnaire de données (rôle de chaque table et de chaque colonne sensible) ;
  - **matrice de traçabilité** : fiche S → tables et contraintes ;
  - liste des modules présents dans le modèle et du lot où ils sont réalisés.
- **Critères :**
  - [x] Chaque fiche S01–S80 est reliée à au moins une structure, ou explicitement marquée « hors données ».
  - [x] Chaque problème du §4 de l'harmonisation a sa correction identifiée.
  - [x] Chaque mouvement d'argent et de stock s'exprime en écritures équilibrées (débit = crédit).
  - [x] Chaque table métier porte `club_id` ; seules les tables du schéma `plateforme` en sont exemptées, avec justification.
  - [ ] Le modèle est validé par toi.

### 0.5 — Schéma v0.2 : noyau
- **Contenu :**
  - schémas `platform` et `club` ;
  - comptes et profils de plateforme, comptes personnels, invitations, appareils, sessions ;
  - clubs, abonnement (structure), membres, rôles, missions, ajustements de droits ;
  - espaces, comptoirs, emplacements ;
  - soirées (D28) ;
  - audit ;
  - RLS sur toutes les tables des clubs ; rôles PostgreSQL `noctis_app` (sans BYPASSRLS), `noctis_migrator` et `noctis_readonly` ;
  - migrations versionnées.
- **Critères :**
  - [x] Les migrations s'appliquent sur une base vide et sont rejouables en test. *(10 migrations, 0,4 s ; somme de contrôle)*
  - [x] **Suite d'isolation** : connecté en `noctis_app` avec `app.club_id = A`, toute lecture, insertion, modification ou suppression visant le club B échoue ou ne renvoie rien. Le test couvre chaque table, et il est généré automatiquement pour que les tables futures soient couvertes.
  - [x] Sans `app.club_id` défini, aucune ligne métier n'est visible.
  - [x] Une clé étrangère ne peut pas relier deux clubs différents (clés composites).
  - [x] Une seule soirée en exploitation par club (D28) ; une seconde peut s'ouvrir quand la première est en clôture provisoire ; un ajustement de droit au-delà du plafond du rôle est refusé (D14).
  - [x] Une ligne d'audit ne peut être ni modifiée ni supprimée.

### 0.6 — Registre et journal d'opérations
- **Contenu :**
  - comptes de registre (argent : tiroir, transit nominatif, coffre, Mobile Money, banque, à reverser ; stock : emplacement, réservé, quarantaine, transit) ;
  - écritures équilibrées ;
  - contre-passation ;
  - journal d'opérations (`operation_id` UUIDv7, appareil, séquence, empreinte du contenu, résultat) ;
  - fonction d'application transactionnelle.
- **Critères :**
  - [x] Une écriture déséquilibrée est refusée par la base.
  - [x] Une écriture confirmée ne peut être ni modifiée ni supprimée ; une contre-passation la neutralise et reste liée.
  - [x] Même `operation_id` et même contenu, envoyés 3 fois (dont 2 en parallèle) → 1 seul effet, et 3 réponses identiques.
  - [x] Même `operation_id` avec un contenu différent → refus explicite, sans aucun effet.
  - [x] Une sortie de stock supérieure au disponible est refusée. *(en ligne ; hors ligne : acceptée avec écart à examiner, D21)*
  - [x] Un transfert d'argent reste « en transit » au nom de l'émetteur jusqu'à la confirmation, et un écart déclaré/compté est conservé (D6).
  - [x] Un test aléatoire de 10 000 opérations conserve les invariants : la somme des comptes est égale aux flux, et aucun solde négatif n'est interdit.

### 0.7 — Package `domain`
- **Contenu :**
  - type Montant (FG, entier, aucun flottant) ;
  - répartition qui préserve le total ;
  - volumes en ml ;
  - date métier de soirée en `Africa/Conakry` ;
  - formules C1 (stock attendu) et C2 (caisse attendue) ;
  - schémas zod des opérations.
- **Critères :**
  - [x] Tests par propriétés : une répartition de N FG en k parts donne exactement N ; aucune part n'est négative.
  - [x] Exemples C1 (29 / 6 / 23) et C2 (380 000) vérifiés ; FIN-02 (−10 000) et S21 (600 ml) vérifiés.
  - [x] Une vente à 1 h 30 est rattachée à la soirée ouverte la veille.
  - [ ] Le même package tourne à l'identique dans le navigateur et sur le serveur. *(sans dépendance Node ; essai navigateur à l'étape 0.11)*

### 0.8 — Données fictives (*seed*)
- **Contenu :** Le Baobab, Prestige Club et Club Horizon selon D31 (remplace D20) : un patron commun à Prestige et Horizon, un serveur présent dans deux clubs, des catalogues, des espaces et des comptoirs ; marquage « démonstration » (S80).
- **Critères :**
  - [x] Le *seed* est déterministe : deux exécutions donnent les mêmes identifiants.
  - [x] `pnpm db:seed` recrée l'ensemble en moins d'une minute. *(0,6 s)*
  - [x] La suite d'isolation passe sur les données du *seed*.

### 0.9 — API : socle et identité
- **Contenu :**
  - NestJS : définition de `app.club_id` dans chaque transaction, format d'erreur unique, journalisation sans données personnelles, OpenAPI, santé ;
  - invitation → activation → mot de passe (argon2id) → PIN à 6 chiffres par appareil ;
  - **session unique** avec révocation ;
  - enregistrement de l'appareil (code court D12) ;
  - choix et changement de club ;
  - comptes de plateforme **nominatifs** avec 2FA (TOTP) obligatoire (D19) ;
  - limitation des tentatives.
- **Critères :**
  - [x] Une seconde connexion révoque la première ; l'ancien jeton est refusé à l'appel suivant.
  - [x] 5 PIN erronés verrouillent l'appareil ; le déblocage exige le mot de passe.
  - [x] Un compte de plateforme sans 2FA ne peut rien faire d'autre que configurer sa 2FA.
  - [x] Une invitation est à usage unique et expire ; un rejeu est refusé.
  - [x] Un appel API vers un identifiant du club B, avec un jeton du club A, renvoie « introuvable », jamais « interdit » (pas de fuite d'existence).
  - [x] Aucun mot de passe, PIN, jeton ou numéro de téléphone n'apparaît dans les journaux (test automatique).

### 0.10 — Droits effectifs et entitlements
- **Contenu :**
  - calcul des droits : rôle (matrice Permissions v1 importée) + missions datées + ajustements bornés (D14) ;
  - contrôle unique côté serveur, réutilisé par l'API et par la synchronisation ;
  - entitlements par formule ;
  - **compléments du point B** : mission de remplacement du gérant principal et clôture exceptionnelle du patron avec justification (D32) ; accord nominatif par confirmation personnelle ou code temporaire à usage unique lié à l'opération (D34) ; montant détenu par chaque serveur et à remettre à chaque comptoir (D33) ; **affectations de stock** : chaque gérant n'agit que sur les emplacements qui lui sont affectés ;
  - la simulation de soirée (0.8) est conservée comme **test de non-régression** dans `pnpm verify`.
- **Critères :**
  - [x] Les cas de l'onglet « Contrôles » de la matrice Permissions v1 sont tous des tests, et ils passent. *(18/18 ; certains vérifient la décision seule, la fonction métier venant dans un lot ultérieur : voir docs/tests/Lot0_C_resultats.md)*
  - [x] Une mission expirée ne laisse aucun droit résiduel.
  - [x] Une action Pro appelée par un club Standard est refusée, y compris par la synchronisation.
  - [x] Un écran de diagnostic montre au patron les droits effectifs d'une personne et leur origine. *(API `GET /club/rights/:memberId` ; l'écran viendra avec la PWA, 0.11)*

### 0.11 — PWA et design system
- **Contenu :**
  - React + Vite + Workbox ;
  - coque installable, hors ligne dès le premier chargement ;
  - jetons G2 relevés précisément sur les maquettes ;
  - Manrope (servie localement), logo D6 en SVG et icônes PWA ;
  - composants : bouton, champ, PIN, carte, badge d'état, montant FG, liste, navigation basse mobile, barre latérale sur grand écran, panneau de détail, message hors ligne ;
  - page « Catalogue de composants » ;
  - écrans d'activation et de connexion (E02, E03) branchés sur 0.9.
- **Critères :**
  - [ ] Installation sur un Android d'entrée de gamme et sur un iPhone ; l'application s'ouvre en mode avion après une première visite.
  - [ ] Contraste AA vérifié automatiquement ; cibles tactiles ≥ 48 px ; montants en chiffres tabulaires.
  - [ ] Les trois états (Confirmé, En attente, Hors ligne) ont toujours une icône et un texte.
  - [ ] Le catalogue est validé visuellement par toi, à côté des maquettes G2 et G3.

### 0.12 — Synchronisation hors ligne et QR
- **Contenu :**
  - boîte d'envoi IndexedDB **chiffrée**, isolée par (utilisateur, club) ;
  - UUIDv7 dès la saisie et séquence par appareil ;
  - envoi à l'ouverture, au retour au premier plan, à l'événement `online`, par intervalle et sur « Réessayer » ;
  - flux de changements par curseur ; décalage d'horloge ; quarantaine ;
  - durée hors ligne configurable (D10) ; `storage.persist()` ;
  - QR signé ;
  - **transport abstrait**, testé avec un transport simulé (D9) ;
  - une opération de démonstration (« mémo de soirée ») pour prouver la chaîne complète sans attendre le Lot 1.
- **Critères :**
  - [ ] **Essai prioritaire (doc 04)** : réponse coupée après la validation, relance de l'application, opération renvoyée 3 fois → 1 seul effet.
  - [ ] Une opération saisie en mode avion survit à la fermeture forcée et au redémarrage du téléphone, puis part une seule fois.
  - [ ] Un QR lu sur l'appareil B, puis synchronisé par A et par B → 1 seule opération ; un QR modifié est refusé.
  - [ ] Prêt de téléphone : B ne voit rien de A ; les opérations de A restent intactes et repartent à la reconnexion de A.
  - [ ] Révocation pendant une coupure : les nouvelles saisies sont bloquées à la reconnexion ; les opérations en attente sont transmises puis mises en quarantaine, **jamais supprimées** (D21).
  - [ ] Au-delà de la durée hors ligne : passage en lecture seule et envoi, avec un message clair.
  - [ ] Une mise à jour de la PWA n'est pas appliquée tant que la boîte d'envoi n'est pas vide, ou elle migre son contenu sans perte.
  - [ ] **Obligatoire pour valider le point D** : ces essais sont réalisés sur un Android d'entrée de gamme et sur un iPhone réels avec la PWA installée, sur le **réseau local** (aucune publication). Un essai en émulateur ne suffit pas.

**Démonstration de sortie du Lot 0 :**
- les trois clubs fictifs ;
- connexion sur deux téléphones et changement de club ;
- refus d'accès croisé ;
- mémo saisi en mode avion, rejoué et reçu une seule fois ;
- QR lu par un second appareil ;
- prêt de téléphone ;
- catalogue de composants.

---

## Lot 1 — Première vente

**Périmètre :** S01, S06, S14, S31 (ouverture simple), S36, S37, S39, S75 · E01–E03, E05, E10 (partiel), E16 (partiel), E17 (partiel), E26, E32, E34, E39 (espèces), E40 · Parcours 01, 09, 15.

**Contenu :** le Super Admin crée un club et invite le patron ; le patron configure un comptoir, un magasin, un frigo et un catalogue réduit avec ses formats ; ouverture de soirée par le gérant ou par un serveur désigné, avec fonds de caisse ; le serveur crée une commande (groupe ou client, lignes, comptoir, total) → file du comptoir (accepter, refuser avec motif) → préparer → remise → encaissement en espèces (remise d'argent par le serveur ou paiement direct du client, monnaie à rendre) ; vente directe « client debout » ; synthèse de soirée pour le patron.

**Critères de validation**
- [ ] Contrôle n° 4 de la matrice (S31) : le serveur désigné pour l'ouverture compte les restes. *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] Contrôle n° 5 (S32) : avec la seule mission d'ouverture, la vente est refusée. *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] T03 (doc 01) : client debout, 60 000 FG, confirmation rejouée → 1 vente, 1 encaissement, 1 sortie de stock, aucun serveur crédité.
- [ ] S14 : les 80 000 FG détenus par un serveur apparaissent dans ses remises attendues et **pas** dans la caisse physique, jusqu'à la confirmation du dépôt.
- [ ] D6 : une remise d'argent déclarée à 80 000 FG et comptée à 70 000 FG par le gérant crée un écart de −10 000 FG au nom des deux personnes ; aucun montant n'est écrasé.
- [ ] S75 : double clic et renvoi de la même commande → 1 seule commande ; deux commandes identiques voulues → 2 commandes conservées.
- [ ] S36 : deux lectures du même QR → 1 commande ; la lecture du QR ne vaut **pas** remise.
- [ ] S31 : la soirée ouverte à 22 h garde le même identifiant après minuit ; une vente à 1 h est rattachée à cette soirée.
- [ ] Le serveur désigné pour l'ouverture ne peut ni retirer d'argent ni vendre sans mission de vente (contrôle de la matrice).
- [ ] CFG-05 : modifier un prix au catalogue ne change pas une ligne déjà commandée.
- [ ] Un refus de ligne renvoie le motif au serveur.
- [ ] La commande locale affiche « Sur ce téléphone » tant qu'elle n'est pas reçue, et ne s'affiche jamais comme « Reçue au comptoir » à tort.
- [ ] Parcours serveur mesuré : nouvelle commande de 3 articles envoyée en **moins de 15 secondes** par un testeur formé.

**Démonstration (doc 06) :** au Baobab, deux bières saisies hors ligne, remises par le gérant, réglées au comptoir ; le patron les retrouve **une seule fois** le matin.

---

## Lot 2 — Service partagé

**Périmètre :** S12, S13, S18, S19, S31–S34, S64–S66, S74 (partiel), CMD-03 à CMD-05, B1, B2 · E16, E17, E26–E28, E31, E33, E35, E37 · Parcours 06, 11, 12, 13.

**Contenu :** espaces, sections VIP et tables (numéro + espace) ; **prix par espace** et règle d'origine du tarif ; plusieurs groupes et notes par table, déplacement de groupe ; ajout sur la facture d'un collègue avec accord explicite ; plusieurs gérants et lignes par comptoir ; annulation demandée par le serveur et décidée par le **gérant d'origine** ou son remplaçant officiel ; caisse provisoire du serveur désigné ; relève de gérant (normale, provisoire, forcée) et de serveur (reprise de factures) ; réservation à l'acceptation et **remise progressive** (D16).

**Critères de validation**
- [ ] Contrôle n° 2 (S19) : le gérant principal annule une ligne qu'il a lui-même acceptée à son comptoir. *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] Contrôle n° 5 (S32), suite : caisse provisoire du serveur désigné sous mission de vente. *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] Contrôle n° 8 (S66) : ajout à la facture d'un collègue avec son accord ; le gérant accepte encore les lignes. *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] T02 : deux clients sur VIP 03 et deux comptoirs ; ajout refusé par le premier serveur → facture séparée ; soldes distincts ; annulation tentée par le mauvais gérant **refusée**, puis acceptée par le bon.
- [ ] Le gérant principal ne peut annuler une ligne que s'il l'a acceptée lui-même ou s'il remplace officiellement son titulaire (cas de contrôle de la matrice).
- [ ] Un remplacement expiré ne laisse aucun droit résiduel.
- [ ] S18 : déplacer un groupe de VIP 05 ne modifie ni les commandes, ni les dettes, ni les prix de l'autre groupe.
- [ ] S34 : une hausse de prix à minuit ne change pas une ligne commandée à 23 h 55.
- [ ] S64 : 10 bouteilles du Super VIP à 30 000 FG retirées au Plein air → 300 000 FG en mode « espace », stock diminué au Plein air.
- [ ] S65 : 100 bouteilles, 24 réservées, 12 remises → **88 physiques, 12 réservées, 76 libres** ; « Payée » et « 12 à récupérer » affichés ensemble.
- [ ] S66 : sans réponse du titulaire, aucun ajout ; hors ligne, le gérant peut consigner l'accord des deux serveurs.
- [ ] S12 : une relève à 2 h permet d'identifier qui tenait le comptoir avant et après, avec les deux comptages.
- [ ] S13 : une facture de 300 000 FG réglée à hauteur de 100 000 FG est reprise avec 200 000 FG à percevoir ; le vendeur initial est conservé.
- [ ] S32 : les ventes de la caisse provisoire restent attribuées à leur auteur ; la reprise met fin à la mission sans licence supplémentaire.
- [ ] D6 (Standard) : une table servie par deux comptoirs se règle par comptoir ; le serveur qui reçoit le total dépose chaque part, et chaque dépôt doit être confirmé par le comptoir destinataire.

**Démonstration :** une soirée au Prestige Club avec deux comptoirs, une table partagée, une relève et une annulation.

---

## Lot 3 — Comptes du matin

**Périmètre :** S10, S11, S15–S17, S21–S28, S30, S33, S41–S44, S68–S73, C1–C4, FIN-01 à FIN-05 · E29, E30, E36, E39–E46, E49–E51 · Parcours 04, 07, 08, 10.

**Contenu :** réception (reçues, acceptées, abîmées, quarantaine, à retourner) avec coût (D17) ; **fournisseurs et approvisionnements Standard (D101, étape 3.15)** : répertoire, fournisseur occasionnel, conditionnements, factures et justificatifs, paiements et dettes fournisseurs, règles de gestion, achats au rapport du matin ; magasins, frigos, transferts et transit ; contrôle des restes ; ventes au verre et au shot (ml), bouteille ouverte ; offerts et consommations internes ; réductions autorisées ; retraits, collecte au coffre, dépenses et avances de frais ; crédits (qui accorde, qui saisit), remboursements ; monnaie et solde client ; pourboires ; Mobile Money et banque (déclaré puis vérifié par un valideur désigné) ; paiements mixtes ; partage d'addition ; clôture progressive (serveur → comptoir → consolidation), comptage à l'aveugle ; écarts, excédents et rapprochements ; cahier central versionné ; **régularisations** après clôture ; reçus (provisoire, acquitté, duplicata) en PDF et partage.

**Critères de validation** (chaque exemple est un test automatisé)
- [ ] Contrôle n° 9 (S71) : sans accès au compte de réception, une capture mobile money reste « à confirmer ». *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] Contrôle n° 14 (S68) : le patron ne consulte pas les pourboires privés remis directement (aucune collecte). *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] C1 : ouverture 18 + transfert 24 − remise 12 − casse 1 → **29 physiques**, 6 réservées → **23 libres**.
- [ ] C2 : fonds 200 000 + remise 500 000 − monnaie 20 000 − coffre 300 000 → **380 000 FG attendus**.
- [ ] FIN-02 : fonds 100 000 + espèces 900 000 − dépense 70 000 − retrait 200 000 → attendu 730 000 ; compté 720 000 → **écart −10 000 FG, sans imputation**.
- [ ] S10 : transfert de 24 bouteilles du magasin au frigo → frigo +24, total inchangé, aucune recette.
- [ ] S16 : sur 300 000 FG, paiements de 100 000 et 150 000 → reste **exactement 50 000 FG** ; les arrondis préservent le total.
- [ ] S21 : 750 ml − 5 × 30 ml → reste théorique 600 ml ; doc 03 : 6 × 50 ml + 4 × 25 ml → reste 350 ml, mesuré 320 ml → écart −30 ml sans déduction d'une bouteille entière.
- [ ] S23 : 900 000 en caisse − 400 000 au coffre → 500 000 en caisse, trésorerie globale identique.
- [ ] S24 : 200 000 avancés, 170 000 justifiés → 30 000 à restituer, dépense finale de 170 000.
- [ ] S25 : un crédit saisi par le serveur et accordé par le gérant désigne le gérant comme autorisateur.
- [ ] S27 : un écart de 5 bouteilles apparaît « à examiner », et **aucun débit salarial** n'est créé.
- [ ] S28 : +2 au comptoir A et −2 au comptoir B restent visibles jusqu'à la validation d'un rapprochement.
- [ ] S30 : 100 livrées dont 4 cassées → 96 vendables, 4 au registre des dommages.
- [ ] D101 : 120 facturées, 118 reçues dont 3 cassées → 115 disponibles, 3 endommagées, 2 manquantes, 5 à régulariser, dette inchangée sans décision ; Skol casier de 12 × 10 → 120, Guinness casier de 24 × 5 → 120, Red Bull carton de 24 × 3 → 72 ; facture 3 000 000, paiements 1 000 000 et 500 000 → reste 1 500 000.
- [ ] S33 : frigo clôturé à 35, repris à 33 → écart 2 isolé avant l'apport de 24 → physique 57.
- [ ] S42 : une dépense de 300 000 corrigée à 30 000 → les deux versions restent consultables et l'écart de 270 000 est justifié.
- [ ] S43 : 25 attendues, 23 constatées → la nouvelle soirée part de 23, et les 2 manquantes restent sur l'ancienne.
- [ ] S69 : 30 000 FG de monnaie utilisés sur une commande de 50 000 → reste 20 000 à verser.
- [ ] S70 : 8,5 M espèces + 3 M mobile + 2,5 M banque = 14 M ; **seuls 8,5 M** alimentent la caisse physique.
- [ ] S71 : un transfert de 500 000 déjà affecté à 400 000 ne couvre que 100 000 de plus.
- [ ] S72 : 1 500 000 dus, 900 000 confirmés et 600 000 en attente → facture ouverte ; un second paiement déclenche un contrôle de trop-perçu.
- [ ] S68 : 200 000 remis pour 180 000 de boissons → 20 000 de monnaie, pas un pourboire, sauf instruction du client.
- [ ] Doc 03 : un retrait de 200 000 demandé sur une caisse qui n'en contient que 150 000 est **refusé**.
- [ ] S41 : un comptoir non rapproché apparaît dans le rapport provisoire ; la clôture définitive verrouille la version.
- [ ] S73 : la réimpression d'un reçu porte « Duplicata » et laisse une trace ; la vue client ne montre aucun coût.
- [ ] T06 : calcul de caisse rejoué ; une vente tardive après clôture produit une correction liée au rapport initial.
- [ ] Comparaison manuelle d'une soirée complète fictive (Prestige Club) : cahier papier et NOCTIS concordent au franc et à la bouteille.

**Démonstration :** clôture complète du Prestige Club, du serveur jusqu'au patron, avec un écart réel resté visible.

---

## Lot 4 — Cas difficiles et sécurité

**Périmètre :** S05, S06, S38 (Pro, différé), S40, S76–S78, D1–D4 (annexe), SEC-01/02 · E02, E03, E09, E14, E15 · Parcours 16.

**Contenu :** téléphone prêté et mode temporaire ; révocation et opérations tardives en quarantaine ; centre de synchronisation (file, conflits, personne habilitée) ; doublons probables soumis au gérant ; saisie de secours papier ; appareils et sessions ; journal d'activité ; départ d'un employé avec reprise de ses factures ; sauvegardes, **restauration par club** et exports (PDF, Excel, CSV, archive).

**Critères de validation**
- [ ] Contrôle n° 6 (S40), partie locale : sur un téléphone prêté, aucune lecture des brouillons du collègue (isolation locale livrée en 0.12, reprise ici avec le mode temporaire). *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] T04 : coupure, commande, relance de la PWA, commande retrouvée ; retour du réseau et envoi répété → frigo, caisse et facture cohérents ; deux commandes identiques voulues → toutes deux conservées.
- [ ] T05 : passage du compte A au compte B sur le même téléphone, B ne lit rien de A ; A désactivé pendant une coupure → nouveaux actes bloqués à la reconnexion, opérations conservées pour examen.
- [ ] Doc 03, cas A : deux demandes de 2 bières à 01 h 12 et 01 h 13 sur VIP 03 sont présentées au gérant comme doublon probable, avec les deux issues possibles tracées.
- [ ] S05 : une facture transférée reste liée au vendeur initial ; un départ dans un club laisse ses autres affectations intactes.
- [ ] S76 : un appareil perdu avec des ventes non transmises fait apparaître une lacune ; la saisie de secours enregistre l'heure réelle, l'heure de reprise, l'auteur, le motif et les références.
- [ ] S78 : restauration du club de test sans toucher au second ; les écritures plus récentes et les opérations jamais synchronisées sont signalées.
- [ ] D21 : aucun scénario de test (expiration, révocation, déconnexion, mise à jour de la PWA, stockage presque plein) ne fait disparaître une opération non synchronisée.
- [ ] Aucun bouton ni aucune API ne permet d'effacer le journal financier (S77).
- [ ] Revue de sécurité interne (OWASP ASVS niveau 2 sur l'authentification, les sessions, le contrôle d'accès et les fichiers) sans faille critique ouverte.

---

## Lot 5 — Plateforme SaaS

**Périmètre :** S07, S08, S09, S79, S80, E1–E4 (annexe) · E04–E09, E11 · Parcours 01, 02 · D1–D4, D15, D19, D22, D23.

**Contenu :** moteur de tarification versionné (D23) ; abonnements par club, essai, grâce, consultation et export, archivage avec préavis ; factures NOCTIS (lignes par rôle, prorata, lignes d'ajustement) ; paiement déclaratif vérifié (Mobile Money ou virement + justificatif) ; relances ; suspension administrative ; mise en sommeil ; cession ; tableau de bord du Super Admin ; assistance (tickets avec capture et contexte filtré, hors ligne, regroupement) ; intervention exceptionnelle (E09) ; notifications in-app puis push ; profils restreints du rôle Super Admin (D19) ; mode démonstration isolé (S80).

**Critères de validation**
- [ ] Contrôle n° 18 (S80) : le patron lance une simulation avec ses employés, soldes fictifs isolés. *(décision déjà testée au point C ; à prouver de bout en bout dans ce lot)*
- [ ] Barème D1 : 1 P, 1 GP, 3 G, 12 S → **1 300 000 FG** en Standard, **2 800 000 FG** en Pro.
- [ ] Prorata : un serveur Pro facturé 15 jours sur 30 → 50 000 FG (règle de jours et d'arrondi paramétrée).
- [ ] Cumul : un gérant principal qui tient son comptoir n'est facturé qu'une fois ; un employé dans deux clubs apparaît sur les deux factures.
- [ ] Facture type (G2) : un départ, un remplacement temporaire et un employé présent dans deux clubs, validée par le fondateur.
- [ ] Une nouvelle grille avec date d'effet ne change pas une facture passée ; l'aperçu est affiché avant publication.
- [ ] Expiration du Club Horizon : le Prestige Club du même patron n'est pas affecté.
- [ ] D22 : une expiration survenue pendant une soirée ouverte ne l'interrompt pas ; la soirée suivante ne peut plus s'ouvrir après la grâce ; consultation et export restent possibles pendant 90 jours.
- [ ] Un paiement confirmé deux fois ne prolonge l'abonnement qu'une fois (doc 05).
- [ ] S07 : un mois complet en sommeil n'est facturé qu'au forfait.
- [ ] S79 : un signalement hors ligne affiche son attente puis reçoit une référence ; un incident critique Standard passe devant une demande ordinaire Pro.
- [ ] S77 / D19 : un agent ne peut lire aucune donnée métier sans l'**autorisation explicite du patron** ; l'accès accordé est limité à son périmètre, se ferme à l'échéance, est révocable par le patron, et chaque lecture apparaît dans le journal consultable par le patron.
- [ ] D19 : chaque intervenant a son compte nominatif avec 2FA ; un agent de facturation ne voit pas les tickets techniques, et un agent de support ne voit pas les tarifs.
- [ ] D15 : un geste commercial (mois offert) apparaît en ligne d'ajustement avec son motif et son auteur, et le total de la facture est juste.
- [ ] S80 : après une répétition fictive, aucune vente de démonstration n'apparaît dans les journaux ni dans le stock réel.

---

## Lot 6 — Équipe

**Périmètre :** S45 (Standard), S47 (Standard), S48, S49, G1 · E20–E22, E24, E25 · D18.

**Critères de validation**
- [ ] S48 : base 800 000 + primes 200 000 − avances 250 000 → **solde 750 000 FG**.
- [ ] S49 : sur 300 000, versements de 100 000 et 50 000 → **150 000 à examiner**.
- [ ] D18 : en fin de mois, NOCTIS calcule la dette restante de chaque employé avec son détail et **propose** une retenue dans la limite du plafond paramétré (D29) ; rien n'est appliqué tant qu'une personne habilitée n'a pas accepté, modifié ou refusé avec motif ; l'employé voit la décision et peut contester.
- [ ] D18 : l'historique d'une dette (origine, chaque remboursement, retenues, contestations, solde à date) est complet et non modifiable.
- [ ] Doc 03 : crédit de 150 000 remboursé à hauteur de 100 000 → 50 000 ouverts au nom du responsable ; une fois soldé, il n'apparaît plus à recouvrer.
- [ ] S26 : si le client paie après le remboursement par le serveur, une restitution est ouverte pour le montant payé deux fois.
- [ ] Un serveur ne voit ni le salaire de ses collègues ni les coûts d'achat (F1).
- [ ] S45 : le classement exclut les annulations, les ventes directes du gérant et les offerts, et n'est validé qu'après synchronisation.
- [ ] S47 : une déconnexion pour prêter son téléphone ne marque aucun départ.

---

## 🚩 Pilote terrain Standard

**Préalables :** D13 décidé, environnement de production préparé **avec ton accord** (D26), CGU et mentions légales relues, procédure de secours papier remise aux équipes.

**Déroulé (doc 06) :** NOCTIS en parallèle du cahier habituel ; deux téléphones et deux comptoirs ; test en mode avion avant l'arrivée des clients ; relevé des délais, des doublons et des blocages pendant le service ; comparaison cahier / NOCTIS le lendemain.

**Critères de passage**
- [ ] Zéro opération perdue sur les essais contrôlés.
- [ ] Zéro double encaissement.
- [ ] Zéro accès croisé entre clubs.
- [ ] Chaque différence de caisse ou de stock est expliquée ; un écart physique réel reste visible.
- [ ] Le patron et le gérant principal valident les comptes ; preuves de restauration et de tests de coupure présentées.

---

## Lot 7 et suivants — Modules Pro (un sous-lot par module)

| Ordre | Module | Fiches | Critère clé de validation |
|---|---|---|---|
| 7.1 | Encaissement multicomptoir centralisé | S15, S63 | 1 775 000 encaissés au VIP dont 1 500 000 lui reviennent → 200 000 et 75 000 à reverser |
| 7.2 | Associés et vue consolidée multi-clubs | S01, S02 | Un associé autorisé à consulter les ventes ne peut ni retirer de l'argent ni accorder de droits |
| 7.3 | Messagerie d'équipe | S46 | Un message créé sans réseau reste « en attente » ; un employé sorti perd l'accès aux groupes |
| 7.4 | Réservations VIP, formules, portail public | S50, S51 | 1 000 000 prépayés dont 300 000 de location → 700 000 consommables ; 900 000 de boissons → 200 000 à payer |
| 7.5 | Billetterie QR, contrôle, événements, promoteurs | S09, S53, S54, D8 | Un ticket couple = 2 admissions pour 1 paiement ; promoteur à 10 % des entrées éligibles seules ; hors ligne, un billet déjà passé ou d'une autre série est **refusé**, sauf dérogation journalisée |
| 7.6 | Packs, prix horaires | S34, S35 | Un pack whisky + 4 sodas = 1 vente au prix convenu et 5 sorties à la remise |
| 7.7 | Fournisseurs Pro (D101) : catalogue par fournisseur, OCR des factures (étude coûts et confidentialité d'abord, confirmation humaine), bons de commande, consignes et emballages, retours et avoirs avancés, analyse des achats, réapprovisionnement assisté, échéanciers ; inventaires avancés, lots, péremption, FEFO | S29, S56–S60, D17, D101 | 15 casiers commandés, 13 livrés → 13 intégrés, 2 en attente ; 30 casiers reçus, 25 rendus → 5 à restituer ; alerte à J−7 ; NOCTIS propose le lot qui expire en premier |
| 7.8 | Bouteilles en garde | S20 | Retrait d'une bouteille entamée sans nouvel encaissement ni seconde vente |
| 7.9 | Transferts avancés (prêt, échange) | S62 | 12 prêtées, 8 restituées → 4 dues, total et recettes inchangés |
| 7.10 | Partage de performance, défis et primes | S45, S67 | Vente de 200 000 partagée à 70/30 → 140 000 / 60 000, total inchangé |
| 7.11 | Saisie pour un serveur sans téléphone | S38 | Le classement crédite le vendeur, et le journal identifie l'opérateur |
| 7.12 | Fidélité, planning et pointage QR, statistiques et rentabilité avancées | S47, S52, S55 | Une récompense ne peut pas être attribuée deux fois à la même opération |
| 7.13 | Promotions SaaS configurables par le Super Admin | D15 | Un code « −15 % pendant 3 mois, nouveaux clubs Standard, 50 utilisations » s'applique uniquement aux clubs éligibles, non cumulable si paramétré ainsi, et l'aperçu correspond à la facture |

Contrôles de la matrice encore à prouver de bout en bout dans ces sous-lots *(décision déjà testée au point C)* : n° 12 (S46, messagerie sur une boîte Standard → refus) en 7.3 ; n° 13 (S53, contrôle des entrées avec la seule mission de vente → refus) en 7.5.

Chaque sous-lot respecte les critères transverses et vérifie qu'un club Standard **ne voit ni n'utilise** le module (le refus est aussi appliqué à la synchronisation).
