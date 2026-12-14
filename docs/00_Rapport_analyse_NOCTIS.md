# NOCTIS — Rapport d'analyse avant développement

Version 1.0 · 14 décembre 2026 · Analyse du dossier `NOCTIS_Projet_complet` · Aucun code de production écrit.

---

## 0. Synthèse

**Niveau de compréhension : élevé sur le métier et les règles, moyen sur les arbitrages commerciaux.**
Le dossier est d'une qualité rare : 80 fiches métier (S01–S80) avec des critères de recette chiffrés, une matrice de 153 permissions, 55 écrans et 16 parcours décrits, 178 maquettes, un schéma PostgreSQL testé. Les règles de soirée (ouverture, service, encaissement, clôture, écarts) sont cohérentes entre elles et réalistes.

Les points qui bloquent le démarrage ne sont pas techniques : ce sont des **décisions commerciales contradictoires** (trois modèles de prix coexistent) et quelques **règles métier tranchées différemment** dans les documents et les maquettes (acompte VIP, fin d'abonnement, activation des comptes).

Constats principaux :

1. **Le modèle tarifaire n'est pas arrêté.** Le cahier v1, le catalogue et le simulateur facturent **par rôle** (Standard et Pro). Le document 05, trois maquettes récentes et le schéma SQL utilisent **une offre gratuite et un forfait Pro de 500 000 FG pour 10 comptes**. Deux maquettes rendent le patron gratuit en Pro.
2. **Le schéma SQL v0.1 est un bon socle pour l'isolation, mais il ne couvre qu'environ 40 % du périmètre.** Il passe ses tests sur PostgreSQL 18, mais j'ai vérifié qu'il accepte un stock négatif, un paiement affecté au-delà de son montant, et la modification d'un prix figé ou d'un paiement confirmé. Il empêche aussi la relève d'un gérant et la caisse provisoire d'un serveur (S12, S32). Il n'a ni RLS ni tables pour une vingtaine de modules.
3. **Le hors ligne est bien pensé fonctionnellement**, et la limite physique est bien identifiée : deux téléphones sans Internet ne peuvent pas se parler, d'où le QR. Côté technique, il manque le moteur de synchronisation complet : idempotence généralisée, flux de changements, horloges, purge et chiffrement local, comportement d'iOS.
4. **Les maquettes suivent trois générations visuelles.** Seules les deux dernières utilisent le logo hibou D6. Il faut fixer une référence unique avant de construire le design system.
5. **Recommandation d'architecture :** garder la base proposée (PWA React/TypeScript, NestJS, PostgreSQL), mais la structurer autour d'un **registre comptable en écritures (ledger) pour l'argent et le stock**, d'un **journal d'opérations idempotent** pour toutes les écritures, et d'un **package de règles métier partagé** entre le téléphone et le serveur.

Les décisions qui attendent ta validation sont listées en **section 12**. Pour chacune, je donne ma recommandation.

---

## 1. Ce qui a été analysé

| Source | Contenu | Remarque |
|---|---|---|
| `01_Documents/NOCTIS_01` à `07` (PDF) | Cahier synthétique, rôles, règles et scénarios, architecture, modèle économique, feuille de route, modèle de données | Datés du 14/12/2026 |
| `02_Conception/NOCTIS_Cahier_des_charges_v1.md` | 80 fiches S01–S80, annexes A à G | Datées du 13/12/2026, document de référence le plus complet |
| `NOCTIS_Catalogue_v1.pdf` | Barème par rôle, comparatif Standard/Pro des 80 fiches | |
| `NOCTIS_Parcours_v1` (HTML/PDF) | 5 accueils, 55 écrans E01–E55, 16 parcours | |
| `NOCTIS_Permissions_v1.xlsx` | 153 actions × 5 rôles, guide des droits, 18 cas de contrôle | |
| `NOCTIS_Simulateur_v1.xlsx` | Devis, portefeuille de clubs, barème | Les formules sont justes (1 300 000 / 2 800 000 FG vérifiés) |
| `03_Prototypes` (2 HTML) | Prototypes V1 serveur/gérant | Style antérieur au logo D6 |
| `04_PostgreSQL` | `01_schema.sql`, `02_tests.sql`, zip | Le zip est identique aux fichiers. **Exécution réelle sur PostgreSQL 18 : schéma OK, tests OK, 42 tables, 2 vues.** |
| `05_Reference/Cahier des charges bar.pdf` | Ancienne conversation de cadrage (bar, React Native) | Dépassé, conservé à titre historique (règle G4 : les arbitrages récents priment) |
| `06_Images` (178 PNG) | Maquettes | Toutes passées en revue sur planches |

---

## 2. Compréhension du fonctionnement réel d'une boîte de nuit

Voici le déroulé d'une nuit, tel que le dossier le décrit et tel qu'il se passe réellement à Conakry.

**Avant l'ouverture (18 h – 21 h).** Livraisons des grossistes : casiers de bière consignés, spiritueux, sodas, glace. Les gérants prélèvent au magasin central pour remplir leurs frigos, après avoir recompté le reste de la veille. Chaque comptoir reçoit un fonds de caisse en espèces. Le gérant arrive souvent tard : un **serveur désigné** ouvre la soirée, sans droit de retrait (S31, S32).

**Ouverture et accueil (21 h – 23 h).** Selon le club, l'entrée est gratuite ou payante (billetterie, invitations, boisson incluse). Les réservations VIP arrivent, souvent négociées par WhatsApp, avec un acompte en Mobile Money.

**Service (23 h – 4 h, pic entre 0 h et 3 h).** C'est le moment le plus difficile :
- bruit, obscurité, foule : le serveur doit agir **en quelques secondes, d'une main, sur son propre téléphone** ;
- réseau mobile saturé, coupures d'électricité (groupe électrogène), Wi-Fi absent ou instable ;
- plusieurs groupes à une même table, plusieurs serveurs pour un groupe, plusieurs comptoirs pour une même facture ;
- le client debout commande directement au comptoir ;
- les bouteilles VIP sont servies par étapes (remise progressive), le paiement arrive avant, pendant ou après ;
- l'argent circule physiquement : le client paie le serveur, qui garde l'argent puis le remet au gérant. C'est le **principal point de fuite**, avec les ventes non saisies, les « offerts » non déclarés et les doubles paiements Mobile Money.

**Fin de nuit (4 h – 7 h).** Chaque serveur rend ses comptes. Chaque gérant compte son frigo et son tiroir, parfois à l'aveugle. Le gérant principal consolide et collecte les espèces (coffre, retrait du patron). Les écarts sont **examinés, jamais imputés automatiquement**.

**Le lendemain.** Le patron, souvent sur mobile et parfois à distance ou pour plusieurs clubs, regarde la synthèse : ventes, sommes réellement encaissées, reste à encaisser, crédits, écarts, résultat estimé.

**Ce que NOCTIS doit garantir, en une phrase :** au matin, chaque bouteille et chaque franc s'expliquent par une suite d'opérations datées, attribuées et non effacées, même si le réseau a coupé pendant la nuit.

Les cinq rôles sont bien choisis : **Super Admin** (plateforme), **Patron** (avec ses associés comme sous-variante), **Gérant principal**, **Gérant**, **Serveur**. Les fonctions de billetterie, de magasinier et d'ouverture sont des **missions temporaires**, pas des rôles. Ce principe est solide et doit se retrouver dans le modèle de données (table des missions et délégations, absente aujourd'hui).

---

## 3. Identité visuelle

### 3.1 Éléments retenus (stables à partir de la maquette 036)

- **Logo D6** : hibou dont les yeux forment un symbole infini, avec un bec en pointe (planches 039 et 040). Il se décline en icône carrée violette pour la PWA.
- **Typographie** : Manrope (titres et chiffres). Les chiffres sont très présents : prévoir des chiffres tabulaires pour les montants.
- **Palette** : Minuit (fond, environ `#0F0B1E`), Violet (action, environ `#7C4DFF`), Menthe (confirmé ou encaissé, environ `#6EE7B7`), Ambre (en attente ou à vérifier, environ `#F5A524`), Corail (écart, erreur ou hors ligne, environ `#F87171`). Les valeurs exactes seront relevées sur les maquettes au moment du design system.
- **Trois états universels** (036/037) : ✓ Confirmé · ◷ En attente · ☁̸ Hors ligne, toujours avec texte et icône (exigence UX-01).
- Navigation basse à quatre entrées pour le mobile. Barre latérale et vue liste avec détail sur grand écran. Bascule « Mon comptoir / Supervision » pour le gérant principal.

### 3.2 Trois générations de maquettes à réconcilier

| Génération | Maquettes | Caractéristiques | Statut proposé |
|---|---|---|---|
| G1 | 001–035, 175–178 | Logos « Midnight Pulse » (onde) et « N », dates 2025, offres « Essentiel / Premium / Personnalisé », entrée « Mixte » | **Obsolète** : référence de contenu uniquement |
| G2 | 036–088 | Logo D6, Manrope, fond Minuit, cartes sobres, bon contraste | **Référence des jetons visuels** |
| G3 | 089–174 | Logo D6 en dégradé magenta, cartes à bord blanc lumineux, fond bordeaux-noir, style néon | **Référence des écrans et des parcours** (les plus récents et les plus complets), à harmoniser avec les jetons de G2 |

**Recommandation :** utiliser les **jetons de G2** (couleurs, rayons, typographie) et les **layouts de G3**, et atténuer l'effet néon. Raisons : lisibilité dans l'obscurité sans éblouir, contraste AA garanti, consommation de batterie sur écrans OLED, et cohérence avec le logo officiel violet. *Décision D5.*

### 3.3 Écarts de données dans les maquettes (sans conséquence, à ne pas reproduire)

- Le Prestige Club apparaît en entrée **payante** (047, 089) et **gratuite** (132, 147, 151).
- La « Nuit Indigo » est datée du **12 déc.** (146, 147, 149) et du **19 déc.** (150–153).
- Le PIN a **6 chiffres** (042) ou **4 chiffres** (162).
- Le prix de la Guiluxe varie : 20 000, 25 000 et 30 000 FG (normal selon la zone, mais à l'appui d'une vraie règle de prix par zone).

---

## 4. Cohérence documents ↔ maquettes ↔ base de données : contradictions

Gravité : 🔴 bloque une conception, 🟠 doit être tranché avant le module concerné, 🟢 mineur.

| # | Sujet | Ce que dit chaque source | Gravité |
|---|---|---|---|
| C1 | **Modèle de prix** | **A)** Cahier E1, Catalogue, Simulateur, maquettes 047/051/084 : prix **par rôle et par mois**, Standard (patron 0, GP 250k, G 150k, S 50k) et Pro (patron 500k, associé 200k, GP 350k, G 250k, S 100k). **B)** Maquettes 030/032 : même grille mais **patron gratuit en Pro**. **C)** Doc 05, maquettes 163/165/166, SQL `tarif(offre gratuit/pro, forfait, inclus, supplements)` : **Gratuit 0 FG** et **Pro 500 000 FG pour 10 comptes patron compris, puis 50 000 FG par compte**. **D)** Maquettes G1 : Essentiel/Premium/Personnalisé. | 🔴 |
| C2 | **Existe-t-il une offre gratuite ?** | Cahier : Standard est payant (sauf le patron). Doc 05 et maquettes 166/171 : offre **gratuite** de repli. | 🔴 |
| C3 | **Fin d'abonnement** | Cahier E3 : 7 j de grâce, puis **consultation et export pendant 90 j**, puis archivage. Doc 05 : **retour au gratuit**. Maquette 053 : **suspension de l'accès**. Maquette 171 : « Continuer en gratuit ». | 🔴 |
| C4 | **Acompte VIP** | S50 : **paiement exigé avant confirmation**. Maquettes 149/150 : « **Acompte facultatif** », demande publique sans paiement. | 🟠 |
| C5 | **Remises commerciales SaaS** | Maquette 032 : engagement 6 mois −10 %, 12 mois −15 %. Maquette 054 : promotions et codes (BIENVENUE15). **Absents de tous les documents.** | 🟠 |
| C6 | **Activation des comptes** | Maquette 042 : code d'invitation « NOC-4829 » et mot de passe. Maquette 164 : **code SMS**. Cahier : « invitation personnelle sécurisée ». L'envoi de SMS a un coût et nécessite un fournisseur local. | 🟠 |
| C7 | **Permissions individuelles** | Matrice : droits **par rôle**, plus des missions et accords. Maquette 163 : **cases à cocher par employé** (« Prendre des commandes », « Ouvrir la soirée sur désignation »). | 🟠 |
| C8 | **Paiement entre comptoirs** | Doc 03 : « Confirmer si un gérant peut encaisser pour un autre comptoir ». Doc 06 : décision à tirer du terrain. Cahier S63 : **Standard = règlements séparés ; Pro = encaissement centralisé avec reversements**. Le cahier est plus récent et tranche. | 🟢 (à confirmer) |
| C9 | **Pourboire** | S68 : pourboire **uniquement sur instruction du client**. Maquette 103 : champ « Pourboire 10 000 FG » et « Total avec pourboire ». Compatible si le champ est vide par défaut et rempli explicitement. | 🟢 |
| C10 | **Régime d'entrée « Mixte »** | SQL et cahier : gratuite / payante (+ dérogation Pro par événement). Maquettes G1 (004, 176) : « Mixte ». | 🟢 (à abandonner) |
| C11 | **Associés** | Cahier et matrice : sous-variante du patron, Pro uniquement. SQL : **aucune notion d'associé** (`membre.fonction` sans `associe`). | 🟠 |
| C12 | **Prix par zone et par période** | S34/S64 et maquettes 133/134 : prix Standard et VIP par zone, programmation horaire Pro, packs (136/137). SQL : **un seul prix par format de vente**. | 🔴 |

### 4.1 Le schéma SQL face aux règles métier (vérifié par exécution)

J'ai exécuté le schéma sur une instance PostgreSQL 18 temporaire et testé des cas limites :

| Essai | Résultat | Règle concernée |
|---|---|---|
| Un serveur titulaire d'une caisse provisoire | **Refusé** (le trigger impose gérant ou principal) | S32 rendu impossible |
| Un second poste sur le même comptoir pendant la soirée (relève) | **Refusé** (`UNIQUE(nuit, bar)` et titulaire figé) | S12 et S13 rendus impossibles |
| Affecter 999 999 FG d'un paiement de 10 000 FG | **Accepté** | S71/S72 : le disponible n'est pas contrôlé |
| Sortie de 5 bouteilles d'un frigo vide | **Accepté, stock = −5** | Seule la fonction `transferer` contrôle le disponible |
| Modifier le prix figé d'une ligne ou un paiement confirmé | **Accepté** | CFG-05, S42 : seules les tables `historique`, `operation` et `mouvement` sont verrouillées |
| RLS par établissement | **Absente** | S01 : l'isolation repose uniquement sur l'API |

Autres manques structurels :
- **Pas d'état « acceptée / refusée » sur les lignes** (B1). La quantité est unique : impossible de suivre une remise progressive (S65 : commandé, réservé, remis, restant).
- **Pas de réservation de stock** (S65 : 88 physiques, 12 réservées, 76 libres) : la vue `stock` ignore les réservations.
- **Paiement incomplet :** ni payeur, ni encaisseur, ni « argent en transit chez le serveur » (S14), ni monnaie à rendre ou solde client (S17, S69), ni avoir, ni trop-perçu.
- **Un seul crédit par commande** (`UNIQUE(vente)`). Le pourboire est rattaché à la commande et non au paiement.
- `historique.auteur` référence `membre` : **les actions du Super Admin ne peuvent pas être journalisées.**
- `tarif.inclus` est typé `fg` (montant) alors qu'il s'agit d'un **nombre de comptes**.
- Idempotence (`operation`) implémentée **pour les transferts uniquement**.
- Aucun indicateur de **données de démonstration** (S80 : simulation isolée).
- `soiree UNIQUE(club, jour)` est acceptable, mais deux soirées le même jour civil (événement d'après-midi puis nuit) seront refusées. À confirmer.

---

## 5. Fonctionnalités manquantes

### 5.1 Décrites dans les documents ou les maquettes, absentes du modèle de données

Missions et délégations (« Sur accord », « Mission »), remplacements temporaires, invitations, appareils, notifications, prix par zone/horaire/événement, packs et formules, réservations de stock, remise progressive, groupes à table (distincts de la note), monnaie et solde client, coffre et collecte, avances de frais, litiges par ligne, reçus numérotés et duplicatas, bouteilles en garde, consignes et emballages, fournisseurs et bons de commande, réceptions détaillées (acceptées, abîmées, manquantes), inventaires surprise, réservations VIP, billetterie (types de tickets, QR, passages, boisson incluse, retours), événements, sponsors et promoteurs, clients et fidélité, présences et planning, primes et défis, paie détaillée (primes, avances, versements), messagerie riche (annonces, accusés, vocal, fichiers), portail public, mise en sommeil, cession, intervention exceptionnelle du support (E09), promotions SaaS, rappels de facturation.

### 5.2 Absents des documents et à prévoir pour une commercialisation professionnelle

| Sujet | Pourquoi c'est nécessaire |
|---|---|
| **Cadre légal guinéen** | Les mentions obligatoires sur les reçus et factures, l'éventuelle TVA sur l'abonnement NOCTIS et la protection des données personnelles (téléphones, salaires, clients) sont à vérifier auprès d'un conseil local. |
| **Conditions générales et contrat SaaS** | Objet, responsabilités, disponibilité, réversibilité, données. La maquette 058 prévoit le versionnement des CGU, mais aucun texte n'existe. |
| **Engagement de service (SLA) et objectifs de reprise** | Le point G3 le demande sans le chiffrer (RPO/RTO). |
| **Impression thermique** | ESC/POS : Web Bluetooth fonctionne seulement sur Chrome Android, ce qui impose de choisir le matériel. |
| **Notifications push** | Sur iOS, uniquement si la PWA est **installée sur l'écran d'accueil** (iOS 16.4 ou plus). |
| **Gestion des mises à jour de la PWA** | Ne jamais mettre à jour pendant un service sans que la file locale soit vide et les données migrées. |
| **Supervision technique** | Erreurs, latence, files en attente par appareil (prévue dans le doc 04, à outiller). |
| **Onboarding et formation** | Mode démonstration isolé (S80) et guides intégrés. |
| **Rôle « support » distinct du Super Admin** | Cinq rôles côté client, mais côté plateforme il faudra probablement plusieurs agents avec des droits plus restreints que le fondateur. |
| **Facturation de la plateforme** | Numérotation légale des factures NOCTIS et rapprochement des paiements Mobile Money reçus par NOCTIS. |

---

## 6. Hors ligne et synchronisation

### 6.1 Ce que le dossier a bien posé

- Distinction des états : « Sur ce téléphone » → « Envoyée » → « Reçue au comptoir » → « À vérifier » (RES-01, D2). **Ne jamais simuler une confirmation.**
- Identifiant durable généré sur le téléphone, rejoué à l'identique. Serveur idempotent : même clé et même contenu donnent le même résultat ; même clé et contenu différent sont refusés.
- Les doublons probables (deux références différentes) sont soumis au gérant et jamais fusionnés automatiquement.
- Transmission locale par **QR** quand rien ne passe. Saisie de secours papier.
- Pas de serveur local obligatoire. Première connexion en ligne obligatoire. Session unique, révocation découverte au retour du réseau.

### 6.2 La contrainte physique, à expliquer clairement aux clients

Une PWA ne peut **ni ouvrir de serveur local, ni découvrir les autres appareils du Wi-Fi**. Sans Internet, deux téléphones ne communiquent donc **que par l'écran : le QR**. Le « Wi-Fi local Pro » (S39) exigerait soit un petit boîtier relais installé dans le club (contraire au principe « aucun serveur local »), soit WebRTC avec un serveur de signalisation… qui demande Internet. **Recommandation : abandonner le Wi-Fi local pour la V1**, rendre le QR excellent, et réétudier un boîtier « Relais NOCTIS » optionnel plus tard. *Décision D9.*

### 6.3 Conception proposée

1. **Tout est opération.** Chaque action (commande, acceptation, remise, paiement, retrait, comptage…) est un message `{id UUIDv7, type, club, soirée, auteur, session, appareil, heure_locale, séquence_appareil, dépendances[], contenu}` écrit d'abord en IndexedDB (boîte d'envoi), puis appliqué localement de façon optimiste.
2. **Le serveur applique, dans une seule transaction :** contrôle de la session (même révoquée, l'opération est conservée en quarantaine), des droits **à l'heure de l'opération**, de la clôture de la période, puis **écritures dans le registre** (argent et stock) et **réponse mémorisée** dans `operation`. Cette idempotence vaut pour **toutes** les écritures, pas seulement les transferts.
3. **Flux de changements par club** : un curseur croissant (`seq`) permet à chaque appareil de récupérer « tout ce qui a changé depuis N » pour son périmètre. Le temps réel (WebSocket ou SSE) sert seulement à réveiller les appareils ; la vérité vient toujours du flux.
4. **Envoi sans arrière-plan** : la Background Sync n'existe pas sur iOS Safari. On envoie donc à l'ouverture de l'application, au retour au premier plan, à l'événement `online`, par intervalle quand l'application est ouverte, et par le bouton « Réessayer » (déjà prévu).
5. **Horloges** : chaque réponse du serveur renvoie l'heure serveur ; le téléphone mémorise son décalage. Les rapports utilisent l'heure réelle corrigée et conservent les deux heures (C4).
6. **Numéros lisibles hors ligne** : l'identifiant reste l'UUID ; le numéro affiché (« #184 ») est attribué par le serveur. Hors ligne, on affiche un code court dérivé (ex. `K7F-2`) lisible au comptoir et inclus dans le QR. *Décision D12.*
7. **QR de commande** : charge utile compacte et signée (identifiant, club, soirée, serveur, lignes, prix figés, empreinte). Une commande de 10 lignes tient en moins de 400 octets compressés. Le comptoir l'importe **avec le même identifiant**, ce qui rend la déduplication automatique au retour du réseau.
8. **Stock hors ligne** : le comptoir réserve localement ; si le stock local devient négatif, il affiche un avertissement sans bloquer une vente réelle. Le serveur signale l'écart (S60 : deux prélèvements de 15 et 10 sur 20 donnent une vérification de 5).
9. **Stockage** : demander `navigator.storage.persist()`, surveiller l'espace disponible (alerte « stockage plein », doc 04), et isoler **une base IndexedDB par (utilisateur, club)**. Effacer après synchronisation confirmée. Verrouillage par PIN. Chiffrement des données en attente avec une clé dérivée du PIN et d'un secret de l'appareil (WebCrypto) : utile contre la lecture lors d'un prêt de téléphone, mais à présenter comme une protection raisonnable, pas absolue.
10. **Durée de validité hors ligne** : un jeton d'accès hors ligne signé, valable jusqu'à la fin de la soirée en cours plus une marge (par ex. 8 h après la dernière vérification en ligne). Au-delà, consultation seule et envoi de la file. *Décision D10.*
11. **iOS** : un site non installé peut voir ses données effacées après 7 jours sans visite. **Exiger l'installation de la PWA** pour le personnel et synchroniser avant toute fermeture de session.

**Essai bloquant à réaliser dès le premier lot** (doc 04) : couper la réponse après validation serveur, relancer, rejouer trois fois le même paiement → un seul règlement et une seule variation de caisse. Le faire sur **de vrais téléphones Android d'entrée de gamme et sur iPhone**.

---

## 7. Isolation des données entre établissements

Le schéma a fait un très bon choix : **clé composite `(club_id, id)` et clés étrangères qui reprennent `club_id`**. Une référence vers un autre club est donc impossible au niveau de la base. Ce choix doit être conservé. Il faut ajouter :

1. **Row Level Security PostgreSQL** sur toutes les tables du club : `club_id = current_setting('app.club_id')`, positionné par transaction. Rôle applicatif **sans** `BYPASSRLS`, privilèges minimaux.
2. **Une seule porte d'entrée dans l'API** : un intercepteur résout le compte → la session → l'affectation au club actif → les droits effectifs (rôle, missions, accords, formule). Aucun contrôleur ne reçoit `club_id` depuis le client sans vérification.
3. **Super Admin hors du périmètre des clubs** : schéma `plateforme` séparé. L'accès aux données d'un club passe uniquement par l'**intervention exceptionnelle (E09)** : motif, durée, périmètre, journalisée, et le patron est notifié. Les métadonnées de facturation et de santé technique restent visibles sans accès aux ventes ni aux salaires (S77).
4. **Fichiers** (reçus, captures, vocaux) : stockage objet avec préfixe `club/<id>/`, URL signées de courte durée, contrôle du droit de lecture à chaque génération.
5. **Côté téléphone** : une base locale par (utilisateur, club). Le changement de club recharge le contexte. Les notifications push ne contiennent aucune donnée sensible (« Nouvelle commande » sans montant si l'écran est verrouillé).
6. **Caches, recherche, exports et rapports programmés** : la clé de cache inclut toujours le club, et les exports sont générés dans le contexte RLS du club.
7. **Tests automatisés d'isolation** à chaque intégration continue : pour chaque point d'API, un utilisateur du club A tente d'accéder au club B (y compris avec un ancien identifiant, comme le prévoit CFG-05).
8. **Restauration par établissement (S78)** : avec une base partagée, on restaure dans un environnement isolé, puis on réinjecte de façon sélective les données du club concerné, avec contrôle des écritures plus récentes. Prévoir un **export logique par club**. C'est complexe et doit être conçu tôt.

---

## 8. Modèle économique et abonnements

### 8.1 Ce qui est stable

Un abonnement **par établissement**. Le propriétaire de trois clubs paie trois abonnements. Les employés ne souscrivent pas. Une personne dans deux clubs est comptée dans chacun. Dans un club, **seule la fonction permanente la plus chère est facturée par personne** ; les missions temporaires sont gratuites. Essai Pro de 30 jours, 7 jours de grâce. Mise en sommeil : forfait de 50 000 / 100 000 FG sur 30 jours minimum. Les tarifs sont configurables et **versionnés** par le Super Admin ; une facture passée s'explique avec la grille de l'époque.

### 8.2 Analyse des modèles en conflit

| | Modèle A (par rôle) | Modèle C (forfait + sièges) |
|---|---|---|
| Équipe type (1 P, 1 GP, 3 G, 12 S) | Standard 1 300 000 · Pro 2 800 000 FG | Gratuit 0 · Pro 500 000 + 7 × 50 000 = 850 000 FG |
| Lisibilité pour le patron | Moyenne (5 lignes de prix) | Forte |
| Revenu par club | Élevé | Faible : à confronter aux coûts réels |
| Risque | Prix élevé, frein à l'adoption | Offre gratuite très généreuse : peu de clubs passent en payant, alors que l'assistance et le hors ligne coûtent cher |

**Recommandation :**
- Construire un **moteur de tarification générique** capable d'exprimer les deux modèles (forfait de base, comptes inclus, prix par rôle, prix par compte supplémentaire, plafonds, options) afin que le Super Admin change d'avis sans redéveloppement. C'est l'exigence « tarifs configurables par le Super Admin ».
- Lancer le pilote avec le **modèle A** (le plus documenté : cahier, catalogue, simulateur), Standard payant, et **sans offre gratuite permanente**. À l'expiration, après la grâce : consultation et export uniquement pendant 90 jours (cahier E3), sans repli gratuit.
- Le patron paie sa place en Pro (cahier E2). Les maquettes 030/032 sont à corriger.
- Remises d'engagement et codes promo (032, 054) : **hors V1**, à prévoir dans le moteur sous forme de lignes de remise.
- **Paiement des abonnements** : en V1, **déclaratif vérifié** (référence Mobile Money ou virement, justificatif, validation par le Super Admin), comme sur les maquettes 050/083. Intégrer l'API d'un opérateur plus tard (S71 : seulement après une recette complète).
- Proratisation : **au jour calendaire, arrondie au franc**, avec un aperçu avant toute modification d'équipe.

*Décisions D1 à D4.*

---

## 9. Architecture technique recommandée

La proposition du doc 04 est bonne et je la conserve dans ses grandes lignes. Voici les ajustements, avec leur justification.

```
noctis/ (monorepo pnpm + Turborepo, TypeScript strict)
├─ apps/
│  ├─ web/        PWA React + Vite + Workbox (serveur, gérant, patron, super admin)
│  └─ api/        NestJS : monolithe modulaire (identité, clubs, soirée, ventes,
│                 caisse, stock, personnel, abonnements, assistance, sync)
├─ packages/
│  ├─ domain/     Règles métier PURES partagées client/serveur (calculs FG,
│  │              attendu caisse/stock, états de commande, droits) + schémas zod
│  ├─ sync/       Boîte d'envoi, flux de changements, QR, protocole versionné
│  ├─ ui/         Design system NOCTIS (jetons, composants, icônes, logo D6)
│  └─ db/         Schéma Drizzle + migrations SQL + RLS + fonctions critiques
└─ infra/         Docker, CI, scripts de sauvegarde/restauration
```

| Choix | Justification |
|---|---|
| **Monolithe modulaire NestJS + PostgreSQL** (conservé) | Une petite équipe, des transactions qui croisent caisse, stock et ventes. Les microservices seraient une erreur à ce stade. |
| **Registre comptable (ledger) pour l'argent et le stock** | Chaque mouvement est une écriture de compte à compte (tiroir du poste, transit serveur, coffre, compte Mobile Money, solde client, crédit client, frigo, magasin, quarantaine, réservé). Cela résout naturellement S14, S17, S23, S63, S65, S69 et C1–C3, et rend la consolidation (« éliminer les transferts internes ») triviale. Le schéma actuel s'en approche avec `mouvement` (origine → destination) ; il faut généraliser. |
| **Journal d'opérations idempotent pour toutes les écritures** | Exigence du hors ligne et de S75. |
| **Package `domain` partagé** | Le téléphone doit calculer hors ligne exactement comme le serveur (totaux, partage d'addition, arrondis qui préservent le total). Une seule implémentation, testée par propriétés. |
| **Drizzle ORM avec SQL à la main pour le critique** | Contrôle fin du SQL, de la RLS et des fonctions transactionnelles. Prisma gère mal la RLS par transaction. |
| **Redis + BullMQ** | Relances d'abonnement, génération de PDF, notifications, rapports programmés. |
| **WebSocket ou SSE** pour la file du comptoir | Réveil instantané ; la synchronisation reste la source de vérité. |
| **Auth** : téléphone et mot de passe (argon2id), jeton court et jeton de rafraîchissement **lié à l'appareil**, session unique imposée côté serveur, PIN local, double authentification (TOTP) pour patron et Super Admin | Conforme à S06, S40, S77. |
| **Montants en `bigint` FG, volumes en ml entiers, fuseau `Africa/Conakry`** (UTC+0, sans heure d'été) | Déjà prévu, à conserver. La « date métier » est celle de la soirée, pas la date civile. |
| **Hébergement** : cloud européen (région Paris ou Francfort), PostgreSQL managé avec sauvegardes PITR, stockage objet compatible S3 | Latence correcte depuis Conakry via le câble sous-marin ACE. À valider selon les exigences locales de localisation des données (D13). |
| **Observabilité** : Sentry (front et back), OpenTelemetry, tableau de bord des files de synchronisation par appareil | Doc 04, « Exploitation ». |
| **Tests** : unitaires et par propriétés sur `domain`, intégration API sur vraie base PostgreSQL avec RLS, e2e Playwright avec coupures réseau simulées, suite « isolation inter-clubs », suite « chaos de synchronisation » | Critères de passage du doc 06 : aucune opération perdue, aucun double encaissement, aucun accès croisé. |
| **Feature flags par formule** (« entitlements ») | « Les fonctions désactivées disparaissent des menus » (E4) et refus côté serveur, y compris à la synchronisation. |

Partage WhatsApp : liens `wa.me` et partage natif (`navigator.share`) en V1, sans coût. API WhatsApp Business plus tard.

---

## 10. Risques techniques

| Risque | Impact | Parade |
|---|---|---|
| Comportement d'iOS (stockage effacé, absence de synchronisation en arrière-plan, push seulement si installée) | Perte de commandes locales | Installation obligatoire, envoi à chaque ouverture, alerte « opérations non envoyées », tests sur iPhone réels |
| Téléphones Android d'entrée de gamme (RAM, stockage plein, navigateurs anciens) | Lenteur, crash | Budget de performance (< 200 ko de JS initial pour le parcours serveur), test sur appareil bas de gamme, alerte d'espace |
| Double encaissement Mobile Money (capture d'écran falsifiée, transfert tardif) | Pertes financières | Déclaré ≠ vérifié (S70–S72), disponible par référence, trop-perçu signalé |
| Conflits hors ligne mal résolus | Écarts inexplicables, perte de confiance | Journal append-only, jamais d'écrasement, file de décisions côté gérant |
| Isolation défaillante entre clubs | Fuite de données, risque commercial majeur | RLS, tests automatiques, revue de sécurité avant le pilote |
| Périmètre très large (80 fiches, 55 écrans) | Projet qui ne sort jamais | Lots strictement découpés, Pro après le pilote Standard |
| Mise à jour de la PWA pendant un service | Incohérence du schéma local | Mise à jour différée tant que la file n'est pas vide, migrations IndexedDB versionnées |
| Coupures d'électricité et réseau saturé à 1 h | Indisponibilité au pire moment | Hors ligne prioritaire et QR. C'est exactement le cœur du produit |
| Coût des SMS et de l'assistance | Rentabilité | Invitation par lien ou code, SMS seulement en récupération ; mesurer avant de fixer les prix (doc 05) |
| Restauration par club | Difficile sur base partagée | Export logique par club et procédure testée avant le pilote |

---

## 11. Feuille de route détaillée

Chaque lot se termine par une **démonstration sur données fictives**, des **tests automatisés verts** et **ta validation** avant le suivant. Les tailles sont relatives (S < M < L < XL) ; pas de calendrier engagé tant que les décisions de la section 12 ne sont pas prises.

### Lot 0 — Fondations (L)
- Décisions D1–D14 validées. Design system : jetons G2, composants de base, logo D6, icônes PWA, mode sombre, états universels.
- Monorepo, intégration continue, environnements dev, essai et prod, Sentry.
- Base de données v0.2 : reprise du schéma v0.1, ajout du **registre**, de la **RLS**, des comptes plateforme, des appareils, des sessions, des invitations, des missions et délégations.
- Authentification : téléphone et mot de passe, activation par invitation, session unique, PIN, changement de club.
- **Preuve technique hors ligne** : boîte d'envoi, idempotence, flux de changements, QR, testés sur vrais téléphones (essai du « paiement rejoué trois fois »).
- *Validation :* tests d'isolation inter-clubs verts ; une opération hors ligne survit à la fermeture de la PWA sans se dédoubler.

### Lot 1 — Première vente (L) = doc 06 lot 1
- Super Admin : créer deux clubs (l'un payant) et inviter les patrons. Patron : comptoir, magasin, frigo, catalogue réduit avec formats.
- Ouverture de la soirée (gérant ou serveur désigné), fonds de caisse.
- Serveur : nouvelle commande → file du comptoir (accepter, refuser) → préparer → remettre → encaisser en espèces (remise par le serveur ou paiement direct du client).
- Vente directe « client debout ».
- Hors ligne : états de transmission, QR, reprise automatique.
- Patron : synthèse de la soirée (ventes, encaissé, reste).
- *Démonstration :* deux bières saisies hors ligne, remises, réglées au comptoir, retrouvées **une seule fois** le matin.

### Lot 2 — Service partagé (L)
- Espaces, tables, VIP, **prix par zone**, plusieurs groupes ou notes par table, déplacement de groupe.
- Ajout sur la facture d'un collègue (accord explicite), deux gérants, lignes par comptoir.
- Annulations et litiges par le **gérant d'origine** uniquement.
- Caisse provisoire du serveur désigné, relève gérant et serveur (S12, S13, S32).
- Remise progressive et réservations de stock (S65).
- *Démonstration :* tests T01 et T02 du doc 01.

### Lot 3 — Comptes du matin (XL)
- Réception (acceptées, abîmées, quarantaine), transferts et transit, verres et shots en ml, bouteille ouverte.
- Dépenses, retraits, collecte vers le coffre, avances de frais.
- Crédits (accordé par / saisi par), monnaie à rendre, solde client, pourboires.
- Mobile Money et banque : déclaratif puis vérifié par un valideur désigné, paiements mixtes, partage d'addition.
- Clôture progressive (serveur → comptoir → consolidation), comptage à l'aveugle, écarts sans imputation, cahier central, versions et **régularisations** après clôture, reçus et duplicatas (PDF, partage).
- *Démonstration :* tests T03 et T06 et tous les exemples chiffrés C1–C3 et S21–S28 rejoués automatiquement.

### Lot 4 — Cas difficiles et sécurité (M)
- Téléphone prêté (mode temporaire), révocation et quarantaine des opérations tardives, doublons probables, saisie de secours papier.
- Centre de synchronisation, appareils et sessions, journal d'activité.
- Sauvegarde et **restauration par club testée**. Exports PDF, Excel et CSV.
- *Démonstration :* tests T04 et T05, restauration d'un club de test sans toucher au second.

### Lot 5 — Plateforme SaaS (L)
- Moteur de tarification versionné, abonnements, factures NOCTIS, essai, grâce, rappels, suspension, sommeil, fenêtre d'export.
- Paiement déclaratif vérifié.
- Assistance (tickets avec capture et contexte filtré, hors ligne), intervention exceptionnelle tracée.
- Notifications (in-app puis push).
- *Démonstration :* l'expiration d'un club n'affecte pas l'autre ; facture type avec un départ, un remplacement et un employé présent dans deux clubs (G2).

### Lot 6 — Équipe (M)
- Dossiers de paie (base, primes, avances, versements), suivi des dettes **sans retenue automatique**, contestation.
- Classement simple, présences manuelles.

### 🚩 Pilote terrain Standard (doc 06 : en parallèle du cahier papier)
Un ou deux clubs, deux comptoirs, critères de passage : zéro opération perdue, zéro double encaissement, zéro accès croisé, tous les écarts explicables.

### Lot 7 et suivants — Modules Pro (par ordre de valeur proposé)
1. Encaissement multicomptoir centralisé et reversements.
2. Associés et vue consolidée multi-clubs.
3. Messagerie d'équipe (groupes, annonces avec accusé, vocal).
4. Réservations VIP, portail public et lien de partage.
5. Billetterie QR, contrôle d'entrée, boisson incluse, événements, sponsors et promoteurs.
6. Packs, prix horaires et happy hour.
7. Fournisseurs (bons PDF ou WhatsApp), consignes, inventaires surprise, lots et FIFO.
8. Bouteilles en garde, fidélité, planning et pointage QR, défis et primes, statistiques avancées et rentabilité.

---

## 12. Décisions qui nécessitent ta validation

| # | Décision | Options | Ma recommandation |
|---|---|---|---|
| **D1** | Modèle de prix de lancement | A par rôle · C forfait + sièges · hybride | **A** pour le pilote, dans un **moteur générique** capable de passer à C |
| **D2** | Offre gratuite permanente ? | Oui (repli) · Non | **Non** : Standard payant, essai Pro de 30 jours |
| **D3** | Patron payant en Pro ? | Oui 500 000 · Gratuit | **Oui** (cahier E2) ; corriger les maquettes 030/032 |
| **D4** | Après expiration et grâce | Suspension · Repli gratuit · Lecture et export 90 j | **Lecture et export 90 j** (cahier E3) ; la soirée en cours se termine normalement |
| **D5** | Référence visuelle | G2 · G3 · mélange | **Jetons G2 + écrans G3**, néon atténué |
| **D6** | Encaissement entre comptoirs | Séparé partout · Centralisé Pro (S63) | **S63** : séparé en Standard, centralisé en Pro |
| **D7** | Acompte VIP | Obligatoire (S50) · Facultatif (maquettes) | **Paramétrable par club**, obligatoire par défaut pour confirmer ; une demande sans acompte reste « provisoire » |
| **D8** | Qui vend les tickets d'entrée et qui est crédité | Mission désignée · Gérant | **Mission temporaire** (S53) ; recettes d'entrée séparées des boissons et non comptées dans le classement |
| **D9** | Wi-Fi local Pro | V1 · Plus tard · Jamais | **Plus tard** (boîtier relais optionnel) ; QR en V1 |
| **D10** | Durée d'autonomie hors ligne | Ex. fin de soirée + 8 h | **Fin de soirée + 8 h**, puis lecture seule et envoi |
| **D11** | Activation et PIN | Code d'invitation · SMS · les deux ; PIN 4 ou 6 chiffres | **Lien ou code d'invitation** (gratuit), SMS seulement pour la récupération ; **PIN à 6 chiffres** |
| **D12** | Numéro de commande hors ligne | Code court local + numéro serveur | Oui, **double affichage** |
| **D13** | Hébergement et données | Europe · Afrique · local | **Europe (Paris)**, sous réserve de la réglementation guinéenne que tu peux faire vérifier |
| **D14** | Permissions individuelles (maquette 163) | Rôle seul · Rôle + ajustements | **Rôle + missions + ajustements bornés** par la matrice (jamais au-delà du rôle) |
| **D15** | Remises commerciales et codes promo SaaS | V1 · Plus tard | **Plus tard** (le moteur le permettra) |
| **D16** | Sortie de stock | À l'acceptation · À la remise physique | **À la remise** (doc 03), avec réservation à l'acceptation (S65) |
| **D17** | Valorisation du stock | CMP · FIFO | **CMP par défaut** (S56), FIFO en Pro |
| **D18** | Répartition de la paie Standard/Pro (S48) | Proposition G1 | Suivi des salaires, avances et versements en Standard ; demandes en ligne, PDF et automatisations en Pro |
| **D19** | Équipe NOCTIS côté plateforme | Super Admin seul · + agents support | Prévoir un **rôle « support » restreint** (hors des cinq rôles clients) |
| **D20** | Clubs pilotes | — | Nom, taille, nombre de comptoirs, entrée gratuite ou payante, téléphones utilisés, et quand |

Une fois ces points tranchés, je démarre par le **Lot 0** : design system, socle technique et preuve du hors ligne sur de vrais téléphones. Ensuite, le **Lot 1** sera développé écran par écran avec toi.

---

*Méthode : lecture intégrale des PDF, du Markdown, des tableurs (formules incluses) et des scripts SQL ; revue des 178 maquettes sur planches-contact ; exécution du schéma et des tests sur une instance PostgreSQL 18 temporaire, plus 8 essais de cas limites (résultats en section 4.1). L'instance a été arrêtée et rien n'a été modifié dans le dossier source.*
