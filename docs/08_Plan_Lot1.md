# Lot 1 — Première vente : plan détaillé

*Version 2 · 15/12/2026 — **plan validé, Lot 1 lancé** (avec D45, D46 et D47). Version 1 du même jour : proposition. Références : [feuille de route](02_Feuille_de_route.md) (Lot 1), [registre](01_Registre_decisions.md) (D6, D10, D12, D16, D17, D21, D41–D47), cahier v1 (S01, S06, S14, S31, S32, S36, S37, S39, S75), parcours E01–E40, maquettes G3. Rien ne sera publié ni déployé (D26).*

> **Avancement (15/12/2026)** : première démonstration prête, les 12 scénarios passent dans l'application réelle ([résultats](tests/Lot1_demo1_resultats.md)). Restent : essais physiques, déclaration par code de secours, clôture et finitions du lot.

## 1. Objectif

Montrer **NOCTIS en service**, avec de vraies commandes de test : un serveur prend une commande sur son téléphone, pour une table ou un client debout, même sans réseau. Le comptoir l'accepte, la prépare et la remet. L'argent est encaissé en espèces et suit son trajet jusqu'à la caisse. Le patron retrouve tout, **une seule fois**, dans la synthèse de la soirée.

**Démonstration finale (doc 06)** : au Baobab, deux bières saisies hors ligne, remises par le gérant et réglées au comptoir ; le patron les retrouve une seule fois le matin. S'y ajoutent une table servie, une vente « client debout » et une remise d'argent avec écart.

**Première démonstration (demandée au lancement, jouée par le fondateur)** — appareils selon D47 :

| # | Scénario | Étapes | Opérations |
|---|---|---|---|
| 1 | Un serveur désigné ouvre la soirée | 1.2 | `night.open` (designated_waiter, mission d'ouverture) |
| 2 | Le gérant rejoint la soirée et ouvre sa caisse | 1.2 | `shift.open` |
| 3 | Un serveur choisit une table VIP et commande des boissons | 1.3, 1.6 | `order.create` (nouvelle facture sur la table) |
| 4 | Le gérant reçoit, accepte et remet les boissons | 1.4 | `line.decide`, `line.deliver` |
| 5 | Un deuxième serveur commande sur la même table | 1.3, 1.6 | `order.create` (sa propre facture, table occupée) |
| 6 | Deux clients de cette table ont des factures distinctes | 1.6 | deux `tab` sur la même table |
| 7 | Un client debout commande directement au gérant | 1.5 | `sale.direct` |
| 8 | Un client règle au comptoir | 1.5 | `payment.record` (caisse du comptoir) |
| 9 | Un client paie son serveur, qui remet l'argent au gérant | 1.5 | `payment.record` (serveur), `money.transfer.declare/confirm` |
| 10 | Une remise d'argent présente un écart | 1.5 | `money.transfer.confirm` (montant compté différent) |
| 11 | Une commande est annulée, validée par le gérant concerné | 1.4 bis | `line.cancel` |
| 12 | Internet coupé, commande transmise par QR, synchronisée sans doublon | 1.3, 1.0 | QR signé (0.12) étendu à `order.create` |

Les données viennent de la base (jeu fictif du Baobab) et chaque action produit ses effets réels (registre, stock, argent). Elle est donc placée **avant** la configuration (1.7) et la synthèse complète (1.8).

**Démonstration intermédiaire rapide** : à la fin de l'étape 1.5, sur les données fictives du Baobab (catalogue de 15 boissons, 15 tables, 1 comptoir, déjà dans la base), avant les écrans de configuration.

## 2. Ce qui existe déjà (Lot 0)

| Brique | État |
|---|---|
| Schéma de données | Espaces, tables, comptoirs, emplacements de stock, produits, formats, prix, soirées, postes, factures, commandes, lignes, remises, annulations, paiements, transferts d'argent, registre comptable et de stock : **en place**, avec RLS et tests d'accès croisé. |
| Moteur d'opérations | `night.open`, `shift.open/close`, `order.create`, `line.decide`, `line.deliver`, `line.cancel`, `sale.direct`, `payment.record/confirm`, `money.transfer.declare/confirm`, `stock.receive/count`, `price.set`, `tx.reverse` : **écrits et testés** (idempotence, droits, montants en bigint, prix figés). |
| Synchronisation | Boîte d'envoi chiffrée, signature, QR, envoi et rejeu, flux de changements, droits vérifiés à la synchronisation (étape 0.12). |
| Accès | Comptes, PIN, sessions, récupération, droits effectifs, missions, entitlements. |
| Interface | Design system, PWA, coque téléphone et grand écran. |
| Données fictives | Trois clubs (Baobab, Prestige, Horizon), catalogues, tables, équipes. |

Ce qui manque pour le Lot 1 :
- les **écrans de service** ;
- les **lectures** côté API (catalogue, file du comptoir, factures ouvertes, synthèse) ;
- le **flux de changements** étendu aux commandes ;
- les **opérations de configuration** (produits, formats, comptoirs, tables) ;
- la création d'un club par le Super Admin.

## 3. Découpage en étapes

Chaque étape suit le même cycle : spécification courte → code et tests → démonstration. Les étapes 1.1 à 1.5 forment le cœur de la démonstration rapide.

### 1.0 — Finitions du point D (en parallèle des essais physiques)
- **D45** (si validée) : code de secours sous chaque QR, saisie du code hors ligne par le gérant, rapprochement au retour du réseau, QR découpé en 2 à 4 parties si besoin.
- **D43** : table des droits **lire / transmettre / valider** par type d'opération, rôle, établissement, soirée et destinataire. Elle est appliquée par le serveur et filtrée sur l'appareil, puis complétée à chaque nouvelle opération.
- Corrections issues des essais Android et iPhone ([procédure](tests/Essais_physiques_point_D.md)).

### 1.1 — Lectures et temps réel
- API de lecture : soirée en cours, catalogue du comptoir (produits, formats, prix en vigueur), comptoirs, tables par espace, factures ouvertes du serveur, file du comptoir, commandes d'une facture.
- Flux de changements étendu (curseur de l'étape 0.12) aux commandes, aux lignes, aux remises et aux paiements. Le téléphone garde une copie chiffrée de ce qui le concerne.
- **Réveil des appareils** par SSE : une commande acceptée apparaît chez le serveur sans attendre les 15 s. Sans SSE, la synchronisation périodique prend le relais.
- *Critère* : un comptoir voit une nouvelle commande en moins de 3 s en ligne ; hors ligne, rien n'est perdu.

### 1.2 — Soirée et prise de service (S31, S32, D42)
- Ouverture par le gérant, ou par un **serveur désigné** (mission d'ouverture), avec fonds de caisse et vérification simple des restes du frigo.
- Prise de service du comptoir (poste) et du serveur.
- Même soirée après minuit (date métier).
- Durée hors ligne **fin de soirée + 8 h** (D42, remplace les 16 h).
- *Maquettes* : 092 (prise de service), 093 (deux options d'ouverture), 094 et 095 (stock d'ouverture).

### 1.3 — Prise de commande sur téléphone (serveur)
- Catalogue par catégories, formats (bouteille, verre), recherche, panier, quantités.
- Choix d'une **table** (D46) ou d'un client nommé, et du comptoir. Total en FG, prix **figés** sur la ligne (CFG-05).
- Envoi hors ligne. États « Sur ce téléphone » → « Envoyée » → « Reçue » → acceptée ou refusée (motif renvoyé au serveur). Jamais « Reçue au comptoir » à tort.
- QR de la commande (S36) : la lecture **ne vaut pas** remise. Code de secours (D45).
- Doublons (S75) : double clic ou renvoi → 1 commande ; deux commandes identiques voulues → 2 commandes, avec un avertissement.
- *Critère mesuré* : commande de 3 articles envoyée en **moins de 15 secondes** par un testeur formé.
- *Maquettes* : 096 et 098 (commandes, deux téléphones), 130 et 174 (synchronisation, doublon possible).

### 1.4 — Comptoir (grand écran ou tablette)
- File des commandes par comptoir : accepter, ou refuser avec motif.
- Réservation du stock à l'acceptation (D16), « à préparer », puis **remise physique** (sortie de stock à la remise, coût figé, D17).
- Vue liste + détail sur grand écran, utilisable aussi sur téléphone.
- *Maquettes* : 090 et 091 (comptoir principal et supervision), 097 (préparation puis remise).

### 1.5 — Encaissement en espèces (S14, D6)
- **Le client paie au comptoir** : montant reçu et monnaie à rendre.
- **Le serveur encaisse** : l'argent est « détenu par le serveur ». Il apparaît dans ses remises attendues, hors de la caisse physique. Le serveur **déclare** la remise d'argent ; le gérant **compte** et confirme. Un écart est visible au nom des deux personnes, jamais corrigé en silence.
- **Vente directe « client debout »** (T03) : 1 vente, 1 encaissement, 1 sortie de stock ; aucun serveur crédité.
- *Maquette* : 099 (vente directe au bar).
- ➜ **Démonstration intermédiaire** possible ici, sur les données du Baobab.

### 1.6 — Espaces et tables (D46 ✅, avant la première démonstration)
- Liste des tables par espace, ordinaires et VIP : libres, occupées (factures, serveurs, montant). Une table occupée reçoit de nouvelles commandes.
- Plusieurs factures (une par client) et plusieurs serveurs sur une même table ; chaque facture a un titulaire.
- Ouverture d'une facture sur une table depuis la prise de commande.
- Espaces et tables configurables par le gérant principal ou le patron (déplacé de 1.7).

### 1.4 bis — Annulation validée par le gérant concerné (anticipée pour la démonstration)
- Le serveur demande l'annulation d'une ligne avec un motif ; le gérant du comptoir concerné la valide. Avant remise : la réservation de stock est libérée ; après remise, la règle du cahier s'applique (retour en stock ou perte, décidé par le gérant).
- *Maquettes* : 088 et 089 (espaces et tables).

### 1.7 — Configuration minimale
- **Super Admin** : créer un club et inviter le patron.
- **Patron** :
  - comptoir, magasin et frigo ;
  - catalogue réduit : produits, formats, prix (un changement de prix n'affecte jamais une ligne existante) ;
  - espaces et tables ;
  - invitation de l'équipe ;
  - **lien de procédure assistée** (écran 06f, aujourd'hui incomplet).
- Toutes ces écritures passent par le journal d'opérations, avec auteur et motif.
- *Réalisé (21/12)* : écran « Réglages » (comptoirs et stockage, catalogue d'après la maquette 134, équipe d'après la maquette 163, lien de procédure assistée 06f) ; création d'établissement dans l'espace plateforme. **D52** ✅. Listes volumineuses (21/12) :
  - écran « Équipe » paginé côté serveur, recherche, filtres et tri, tableau ou cartes, menu d'actions ;
  - fiche employé ;
  - établissements du Super Admin.
  - Composants réutilisables (`ListToolbar`, `DataTable`, `ActionMenu`, `Pagination`), appliqués aussi au catalogue, à l'activité de la soirée et au journal des envois. La file du comptoir reste en temps réel, sans pagination.
  - **D53 ✅** (réactivation : rôle et motif explicites, anti-doublon, numéro changé, journal).

### 1.8 — Synthèse de soirée (patron)
- Ventes par comptoir et par serveur, espèces encaissées ou détenues, remises d'argent en attente ou avec écart, commandes refusées et annulées.
- Lecture seule, provisoire tant que la soirée n'est pas clôturée (la clôture complète est au Lot 3).
- *Maquettes* : 063 et 064 (suivi de soirée).
- *Réalisé (21/12)* : onglet « Synthèse » de la supervision, par défaut, avec la mention « provisoire » ; filtre par comptoir dans l'activité.

### 1.9 — Consignes de soirée Standard (D41)
- Le mémo de soirée devient « Consignes » : consigne simple ou **prioritaire**, affichée à l'ouverture du service.
- Les fonctions Pro (accusés de lecture, ciblage, programmation, pièces jointes) sont prévues dans les entitlements, mais développées plus tard.

## 4. Dépendances

```
1.0 ─────────────────────────────────────────────┐ (parallèle)
1.1 Lectures/temps réel ─┬─> 1.3 Commande ─┬─> 1.4 Comptoir ─> 1.5 Encaissement ─> [démo rapide]
1.2 Soirée/service ──────┘                 └─> 1.6 Tables (D46)
1.7 Configuration ─ (indépendante ; remplace progressivement le jeu fictif)
1.5 + 1.6 ─> 1.8 Synthèse ;  1.2 ─> 1.9 Consignes
```

- Une commande (1.3) suppose une soirée ouverte et un poste de comptoir (1.2), ainsi que le catalogue en lecture (1.1).
- L'encaissement (1.5) suppose des lignes remises (1.4).
- La configuration (1.7) n'est pas bloquante pour la démonstration rapide, grâce au jeu fictif.
- Aucune dépendance externe : pas de Mobile Money (Lot 3), pas de fournisseur SMS réel, pas d'hébergement (D13).

## 5. Critères de validation

**Repris de la feuille de route** (chacun devient un test automatisé, sauf mention) :
- [x] Contrôle n° 4 (S31) : le serveur désigné pour l'ouverture compte les restes.
- [x] Contrôle n° 5 (S32) : avec la seule mission d'ouverture, la vente est refusée.
- [x] T03 : client debout, 60 000 FG, confirmation rejouée → 1 vente, 1 encaissement, 1 sortie de stock, aucun serveur crédité.
- [x] S14 : 80 000 FG détenus par un serveur apparaissent dans ses remises attendues, pas dans la caisse physique, jusqu'à la confirmation.
- [x] D6 : remise déclarée 80 000, comptée 70 000 → écart −10 000 FG au nom des deux ; aucun montant écrasé.
- [x] S75 : double clic et renvoi → 1 commande ; deux commandes identiques voulues → 2.
- [x] S36 : deux lectures du même QR → 1 commande ; la lecture ne vaut pas remise.
- [x] S31 : soirée ouverte à 22 h, même identifiant après minuit ; une vente à 1 h lui est rattachée.
- [x] Le serveur désigné ne peut ni retirer d'argent ni vendre sans mission de vente.
- [x] CFG-05 : un changement de prix ne modifie pas une ligne déjà commandée.
- [x] Un refus de ligne renvoie le motif au serveur.
- [x] La commande locale affiche « Sur ce téléphone » tant qu'elle n'est pas reçue.
- [ ] Commande de 3 articles en **moins de 15 s** (mesure manuelle, procès-verbal). Mesure automatique : 0,7 s (`demo:lot1c`) ; essai humain à faire.

**Ajoutés par ce plan :**
- [x] D42 : passé fin de soirée + 8 h sans contact, l'appareil passe en lecture seule et envoi ; rien n'est supprimé.
- [x] D43 : un serveur qui lit le QR d'une opération destinée à un gérant peut la **transmettre**, jamais la **valider**.
- [x] D45 : code de 8 caractères avec clé de contrôle (faute de frappe détectée) ; QR plein écran ; une déclaration par code n'applique jamais seule une opération financière ; une discordance passe « À vérifier ».
- [x] D46 : une table occupée affiche ses factures et reçoit de nouvelles commandes ; deux serveurs ont chacun leur facture sur la même table.
- [x] D47 : écrans du gérant vérifiés en 1440 px ; écrans du serveur en 390 px ; supervision du gérant principal et du patron dans les deux formats.
- [x] Les 12 scénarios de la première démonstration rejoués automatiquement (Playwright) et sans erreur.
- [x] Une commande acceptée apparaît chez le serveur en moins de 3 s en ligne. Mesuré : médiane 357 ms, max 887 ms (aller) ; 342 / 855 ms (retour).
- [x] Scénario Playwright : soirée complète du Baobab avec coupure Internet, deux téléphones et le comptoir. Chaque vente apparaît une fois dans la synthèse.
- [ ] Essais physiques Android et iPhone du point D faits, et la prise de commande essayée sur téléphone réel. Ne bloque pas le Lot 2 (fondateur, 21/12/2026).
- [x] Transverses T-ISO, T-IDEM, T-OFF, T-DROITS, T-TRACE, T-UI, T-QUAL verts.

## 6. Hors périmètre du Lot 1

| Sujet | Lot prévu |
|---|---|
| Prix par espace, réservations, plan de salle, déplacement et fusion de groupes, relèves | Lot 2 |
| Mobile Money, banque, paiements mixtes, partage d'addition, crédits, clôture et comptage à l'aveugle, reçus PDF | Lot 3 |
| Ventes au verre et au shot en ml, réceptions avec coût, transferts de stock | Lot 3 |
| Billetterie, VIP, réservations | Lots 7 et suivants (Pro) |
| Fournisseur SMS réel, hébergement | Avant le pilote (D13) |

## 7. Écrans simulés et incomplets du point D : étape de finalisation

| Écran | Statut | Pourquoi | Finalisé à |
|---|---|---|---|
| 06a — Mot de passe oublié par e-mail | Simulé | E-mail déposé par le fournisseur simulé | Choix d'un fournisseur d'e-mail réel, avant le pilote (D13, D38) |
| 06b — Code envoyé par SMS | Simulé | SMS simulé, aucune dépense | Contrat Orange Developer (ou autre), avant le pilote (D38) |
| 06c — Code incorrect | Simulé | Vérification réelle, SMS simulé | Idem 06b |
| 11d — Vérification de l'adresse e-mail | Simulé | E-mail simulé | Idem 06a |
| 04e — Accueil (téléphone) | Incomplet | Accueil provisoire du Lot 0 | Lot 1, étapes 1.3 et 1.6 (accueil de service) |
| 07d — Accueil du téléphone emprunté | Incomplet | Idem | Lot 1, étape 1.3 |
| 09c — Session ouverte hors ligne | Incomplet | Idem | Lot 1, étape 1.3 |
| 06f — Lien de procédure assistée | Fait (21/12) | Réglages › Équipe › « Procédure assistée » | Lot 1, étape 1.7 |
| 10b — Espace plateforme | Partiel (21/12) | Paramètres de sécurité et création de club ; liste des clubs et facturation au Lot 5 | Lot 5 |
| 13c — Lecture du QR par la caméra | Incomplet | Non essayée sur téléphone réel | Essais physiques du point D, et D45 (étape 1.0) |

## 8. Risques et parades

| Risque | Parade |
|---|---|
| Saisie trop lente pour un serveur en plein service | Mesure du critère de 15 s dès l'étape 1.3, sur un téléphone réel ; boutons ≥ 56 px ; produits favoris en tête de liste. |
| QR illisible dans le noir | Essais C2 de la procédure physique ; D45 (code de secours, QR découpé). |
| Plusieurs appareils sur le même comptoir | Verrou d'envoi par onglet (déjà en place) ; décisions idempotentes ; tests de concurrence. |
| Cache du navigateur effacé par iOS | Stockage persistant demandé ; les essais physiques vérifient ce qui est réellement accordé. |
| Glissement de périmètre | Tout ajout passe par le registre ; le Lot 2 garde ses sujets. |

## 9. Décisions prises au lancement (15/12/2026)

1. Plan validé ; le Lot 1 est lancé.
2. **D45** ✅ : code de secours de 8 caractères (étude au registre), QR plein écran et découpé, déclaration par code jamais suffisante pour une opération financière.
3. **D46** ✅ : espaces et tables anticipés avant la première démonstration.
4. **D47** ✅ : gérant sur grand écran, serveurs sur téléphone, gérant principal et patron sur les deux formats.
5. Les essais physiques du point D restent obligatoires mais ne bloquent pas les développements indépendants.
