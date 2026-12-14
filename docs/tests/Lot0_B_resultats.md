# Lot 0 — Point de validation B (étapes 0.5 à 0.8) : résultats

*Date : 14/12/2026. Environnement : poste local, PostgreSQL 18 propre à NOCTIS (instance de test, port 55433), Node 24 local au projet. Aucun déploiement, aucune publication, aucun dépôt distant.*

## 1. En bref

| | Résultat |
|---|---|
| Migrations | 10 migrations SQL versionnées, appliquées sur base vide en **0,4 s** ; une migration modifiée après application est refusée (somme de contrôle) |
| Tests automatiques | **80 verts** : 31 tests du domaine (règles pures) + 49 tests d'intégration sur un vrai PostgreSQL avec RLS |
| Vérification complète | `pnpm verify` vert (environnement, secrets, formatage, lint, typage, tests, vulnérabilités) |
| Simulation de soirée | 3 établissements en parallèle, **10 264 opérations**, **0 anomalie**, **60 contrôles sur 60 justes** entre le modèle de référence et la base |
| Latence en pointe réaliste ×10 | médiane **15–17 ms**, p95 **44–59 ms**, maximum **139 ms** |
| Capacité (soirée compressée) | **187 opérations/s** soutenues sur un portable, sans aucune erreur |
| Clôture centralisée | **0,2 à 0,8 s** par établissement (comptage, dépôts au coffre, inventaire, rapports provisoire et définitif) |
| Restauration | sauvegarde complète restaurée à l'identique ; export/import d'un seul établissement vérifié par somme de contrôle |

## 2. Fonctionnalités effectivement opérationnelles (côté serveur)

Tout passe par **un seul point d'entrée** : `applyOperation`. Il est idempotent, vérifie les droits et écrit dans le registre.

| Domaine | Opérations |
|---|---|
| Soirée (D28) | ouverture (droits figés à l'ouverture, D22), fin de service, clôture provisoire **versionnée**, clôture définitive **verrouillée** |
| Postes | ouverture par comptoir ; clôture avec comptage de caisse ; écart enregistré au nom du titulaire |
| Service | commande (prix figé à l'instant, tarif VIP), acceptation (**réservation**), remise (**sortie au coût figé**), refus, annulation avant ou après décision, et après remise (perte) ; vente directe ; transfert de facture |
| Argent | paiement en espèces (au nom de celui qui reçoit) ; mobile money « en attente » jusqu'à confirmation par un tiers ; **remise d'argent en deux temps** (D6) ; crédit nominatif accordé par une personne habilitée ; dépense |
| Stock | entrée valorisée ; transfert magasin → comptoir en deux temps ; inventaire ; écarts à examiner |
| Corrections | changement de prix (sans effet sur les lignes déjà commandées) ; **contre-passation** nommée, motivée, unique |
| Exploitation | seed des 3 établissements D31 ; sauvegarde, restauration, export et import par établissement |

Il n'y a pas encore d'API web ni d'écrans : ce sont les étapes 0.9 à 0.12.

## 3. Points d'attention du point B : comment chacun est garanti

| Point d'attention | Garantie | Preuve |
|---|---|---|
| Isolation stricte par RLS | 47 tables club avec `club_id`, clés composites, RLS **activée et forcée** ; rôle applicatif sans BYPASSRLS, sans DELETE, non propriétaire | Tests **générés depuis le catalogue** : aucune table oubliée, rien de visible sans établissement, aucune lecture, écriture ou insertion croisée |
| Permissions vérifiées côté serveur | Chaque opération est confrontée à la matrice v1 (rôle **à l'instant de la saisie**, mission, comptoir tenu, titulaire, gérant d'origine, formule) | Tests de refus : un serveur qui accepte une ligne, un gérant sur un comptoir qu'il ne tient pas, une facture d'un collègue, un patron qui vend au comptoir (« Non » dans la matrice), un crédit sans accord habilité |
| Aucune modification silencieuse d'une opération validée | Déclencheurs en base, actifs **même pour l'administrateur** : registre, journal, audit, prix et paiements confirmés immuables ; compteurs de ligne qui ne reculent jamais | Tests d'immuabilité (UPDATE et DELETE refusés) |
| Corrections par écritures compensatoires | Contre-passation liée à l'original, une seule fois, avec auteur, validateur et motif | Test dédié |
| Opérations simultanées sur plusieurs appareils | Verrou par identifiant d'opération, verrous de comptes ordonnés, verrou de ligne, nouvelle tentative automatique sur conflit | Même opération ×10 en parallèle → 1 effet, 10 réponses identiques ; 300 opérations parallèles, puis 10 264 en simulation |
| Double paiement | Contrainte en base : payé + crédité ≤ dû, sous verrou de ligne | 3 appareils encaissent la même ligne → 1 accepté, 2 refusés |
| Double sortie de stock | Sortie limitée au réservé ; soldes de stock jamais négatifs (dernier rempart en base) | 2 remises simultanées → 1 sortie ; 2 acceptations pour les dernières bouteilles → 1 seule |
| Commandes tardives | Une commande saisie avant la fin de service reste rattachée à **sa** soirée (marquée tardive), même si la soirée suivante est ouverte | Tests de clôture |
| Clôtures provisoires | Ne bloquent pas l'ouverture suivante ; une opération tardive produit une **nouvelle version** du rapport | Rapports v1 → v2 avec empreintes différentes |
| Clôture définitive | Bloquée tant qu'il reste un poste ouvert, de l'argent ou du stock en transit, un paiement à confirmer, une ligne ouverte ou une quarantaine ; ensuite, toute saisie tardive part en **quarantaine** (jamais perdue, D21) | Tests de clôture |
| Historique (personnel, prix, abonnement) | Départ d'un membre : ses opérations restent, les nouvelles sont refusées ; prix versionnés ; abonnement historisé automatiquement et figé dans la soirée | Tests « historique conservé » |
| Restauration | `pg_dump`/`pg_restore` : empreintes de toutes les tables identiques, RLS conservée, idempotence intacte ; export d'un établissement → import dans une base neuve : identique, sans autre club ; export altéré refusé | Tests de restauration (sauvegarde + restauration complètes en quelques secondes) |

## 4. Simulation d'une soirée complète

`pnpm sim:night` recrée une base dédiée (`noctis_sim`), la migre, la remplit avec les trois établissements, puis les fait **travailler en même temps** :

- ouverture : soirée, un poste par comptoir, réassort du magasin vers chaque comptoir (en deux temps, avec un carton manquant) ;
- service : chaque serveur prend ses commandes (1 à 3 lignes, tables en salle, en terrasse et en VIP) ;
  - annulations par le serveur (4 %), refus du comptoir (3 %), annulations par le gérant d'origine (2 %), boissons renversées après remise (1 %) ;
  - règlements : espèces 75 %, mobile money confirmé par le comptoir 20 %, crédit accordé par le patron 5 % ;
  - remises d'argent au comptoir en deux temps (dont des remises comptées avec 5 000 FG de moins) ;
  - ventes directes et une dépense par comptoir ;
- coupures d'Internet : 20 % des serveurs saisissent 4 commandes hors ligne, envoyées au retour du réseau ; un comptoir accepte et sert hors ligne au-delà de son stock ;
- **renvois réseau** : 5 % des opérations sont envoyées deux fois ; chaque doublon doit être rejoué à l'identique ;
- clôture centralisée : fin de service, comptage de chaque caisse (une caisse avec 10 000 FG de manque), dépôts au coffre en deux temps, inventaire d'un comptoir (une bouteille manquante), clôtures provisoire et définitive.

Un **modèle de référence indépendant** recalcule, en mémoire et à partir des prix du jeu de données, ce que la base devrait contenir. Il ne lit jamais le résultat du moteur.

### Résultats chiffrés (passage à 10 264 opérations, soirée compressée)

| | Le Baobab | Prestige Club | Club Horizon |
|---|---:|---:|---:|
| Opérations (hors doublons) | 619 | 2 287 | 7 358 |
| Doublons réseau rejoués à l'identique | 33 | 99 | 335 |
| Opérations saisies hors ligne | 14 | 14 | 42 |
| Commandes / lignes | 147 / 280 | 553 / 1 005 | 1 843 / 3 366 |
| Lignes annulées | 21 | 49 | 176 |
| **Ventes** | **46 661 000 FG** | **95 151 000 FG** | **298 630 000 FG** |
| Coût des boissons sorties | 26 337 000 FG | 51 854 000 FG | 161 562 500 FG |
| Mobile money confirmé | 4 058 000 FG | 21 478 000 FG | 54 572 000 FG |
| Crédits accordés | 545 000 FG | 3 582 000 FG | 13 670 000 FG |
| Dépenses | 30 000 FG | 90 000 FG | 270 000 FG |
| Coffre en fin de soirée | 42 018 000 FG | 69 986 000 FG | 230 078 000 FG |
| Écarts de caisse à examiner | 1 (−10 000 FG) | 2 (−15 000 FG) | 7 (−40 000 FG) |
| Écarts de stock à examiner | 3 | 3 | 3 |
| Refus attendus « stock insuffisant » | 2 | 4 | 128 |
| Contrôles modèle ↔ base | **17/17** | **19/19** | **24/24** |
| Clôture centralisée | 0,21 s | 0,26 s | 0,55 s |

Les contrôles portent sur :

- les ventes par comptoir et les ventes totales ;
- le nombre de commandes et de lignes ;
- les crédits et les dépenses ;
- le coffre et le mobile money ;
- les espèces restées chez les serveurs (0), l'argent en transit (0) et les caisses après dépôt (0) ;
- le stock de chaque produit sur chaque comptoir, à l'unité près, en tenant compte des écarts enregistrés ;
- les transactions déséquilibrées (0), les soldes négatifs interdits (0), l'écart entre un solde et la somme de ses écritures (0) ;
- les lignes payées au-delà du dû (0) et les lignes servies non soldées (0).

Les trois écarts de stock par établissement sont ceux que la simulation provoque volontairement : le carton manquant au réassort, l'acceptation hors ligne au-delà du stock et la bouteille manquante à l'inventaire. **Chacun est enregistré « à examiner »**, jamais effacé. Les 128 refus « stock insuffisant » au Club Horizon viennent du volume compressé (30 commandes par serveur en moins d'une minute) : les comptoirs se vident, et le serveur refuse proprement au lieu de laisser le stock passer sous zéro.

## 5. Performances mesurées

| Régime | Charge | Médiane | p95 | p99 / max |
|---|---|---:|---:|---:|
| **Pointe réaliste ×10** (69 serveurs et comptoirs actifs en même temps, une commande toutes les ~10 s par serveur), régime établi | ~18 op/s | **15–17 ms** | **44–59 ms** | 65–84 ms / 139 ms |
| Même passage, rafale de démarrage incluse (69 appareils commencent dans la même milliseconde) | — | 17,6 ms | 598 ms | 1,2 s |
| **Capacité** (soirée de 6 h compressée en 55 s) | 187 op/s | 282 ms | 785 ms | 2,1 s |
| Opération isolée, sans concurrence | — | 6–11 ms | — | — |

Lecture :

- **Usage réel.** Un serveur saisit une opération au plus toutes les quelques dizaines de secondes. Le régime « pointe ×10 » est donc déjà dix fois plus chargé qu'une soirée réelle des trois clubs réunis. Les temps de réponse y restent imperceptibles.
- **Limite identifiée.** Sous une charge extrême, la numérotation lisible « #N par soirée » est le premier point d'attente : c'est un compteur sans trou, donc traité une commande à la fois par établissement. Aucune action n'est nécessaire à ce stade. Une piste est notée pour plus tard (numérotation attribuée en fin de transaction, ou tolérance de trous, qui serait alors une décision métier).
- **Optimisation déjà appliquée** (migration 0010). Seuls les comptes « jamais négatifs » (caisses, espèces, transit, stocks physiques) ont un solde matérialisé et verrouillé. Les comptes de ventes et de créances, très sollicités, n'en ont plus besoin. Correction vérifiée par les tests d'intégration et la simulation.

## 6. Défauts trouvés et corrigés pendant le point B

Les tests et la simulation ont révélé six défauts, tous corrigés et couverts par un test :

| # | Défaut | Correction |
|---|---|---|
| 1 | L'unicité des comptes du registre laissait passer des doublons de comptes en francs (NULL distincts) | Migration 0007 |
| 2 | La soirée suivante ne pouvait pas ouvrir de poste sur un comptoir dont le poste de la veille n'était pas encore compté : contraire à D28 | Migration 0008 : un poste ouvert par comptoir **et par soirée** |
| 3 | Une opération signée par un membre d'un autre établissement provoquait une erreur technique au lieu d'un refus propre | Contrôle de l'auteur avant traitement ; refus enregistré |
| 4 | Un paiement en espèces était créé « confirmé » puis modifié pour y lier son écriture, ce que la garde d'immuabilité refusait | L'écriture est créée d'abord, puis le paiement complet |
| 5 | Après la fin de service, même le traitement des lignes existantes (refus, remise, paiement) était refusé | Distinction entre une nouvelle saisie (bornée par la fin de service) et le suivi d'une ligne existante (permis jusqu'à la clôture définitive) |
| 6 | Annuler une ligne encore en attente violait la règle « une ligne décidée a un décideur » | Migration 0009 |

## 7. Écarts avec la feuille de route et limites connues

- **Rôle `noctis_migrator`** : non créé. Les migrations utilisent l'administrateur local de l'instance NOCTIS. À créer avec le déploiement (hors Lot 0).
- **Drizzle** : non utilisé. Migrations en SQL pur, avec le pilote `pg` (ADR 0008). Drizzle pourra servir plus tard aux requêtes typées de l'API, sans toucher aux migrations.
- **Vente à la dose (S21)** : le schéma est prêt, mais le moteur refuse ce cas pour l'instant (prévu au lot 3). Les règles de volume en ml du domaine sont déjà testées.
- **« Affecté » pour le stock** : faute d'affectation fine des lieux, un gérant est considéré comme affecté à tous les lieux de stock de son club. L'affectation précise viendra avec les écrans de configuration.
- **Contre-passation** : elle neutralise l'écriture du registre ; les corrections propres à chaque type (rembourser un paiement, rouvrir une ligne…) viendront avec leurs écrans.
- **Accord d'un crédit** : le serveur vérifie que la personne nommée a le droit d'accorder, mais pas encore qu'elle a réellement donné son accord. Voir D34.
- **Opérations tardives dans la simulation** : elles sont couvertes par les tests de clôture, mais pas encore injectées dans la simulation (0 dans les rapports).
- **Valeurs encore indicatives** : les performances sont mesurées sur un portable Windows, avec PostgreSQL local et sans réseau. Les essais sur téléphones réels (étape 0.12) restent obligatoires avant de valider définitivement le hors ligne.
- **Docker** : toujours absent. Le repli sur les binaires PostgreSQL locaux fonctionne, sans conflit avec EduGUI (5432, 5437, 3105 non utilisés).

## 8. Questions métier soumises (registre, 🟡)

- **D32 — Clôture de la soirée en l'absence du gérant principal.** La matrice v1 ne donne « consolider et verrouiller la soirée » (S41) qu'au gérant principal ; le patron a « Non ». Si le gérant principal est absent, la soirée ne peut pas être clôturée.
- **D33 — Espèces reçues par un serveur.** Elles sont confirmées immédiatement **à son nom**, puis remises au comptoir en deux temps. Le mobile money et la carte restent « en attente » jusqu'à la confirmation d'un tiers.
- **D34 — Preuve de l'accord pour un crédit ou une remise.** Il faut choisir la forme de cet accord : une opération distincte sur l'appareil de la personne qui accorde, ou la saisie de son PIN sur l'appareil du serveur.

## 9. Reproduire

```bash
pnpm db:up                       # instances NOCTIS (55432 dev, 55433 test)
pnpm verify                      # vérification complète, dont les 49 tests d'intégration
pnpm sim:night                   # soirée de capacité (20 commandes par serveur)
SIM_ORDERS=6 SIM_PAUSE_MS=10000 SIM_NAME=peak pnpm sim:night   # pointe réaliste ×10
pnpm db:migrate && pnpm db:seed  # base de développement remplie (D31)
```

Le détail des simulations est enregistré dans `.local/sim/*.json` (non versionné).
