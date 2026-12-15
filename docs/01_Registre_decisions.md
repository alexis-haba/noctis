# NOCTIS — Registre des décisions fonctionnelles

Ce registre fait foi en cas de contradiction entre le cahier des charges, les documents 01–07, les maquettes et le schéma SQL v0.1. Une décision ne se modifie pas : on la **remplace** par une nouvelle entrée qui la référence.

**Statuts :** ✅ Validée · 🟡 Recommandée, en attente de validation · ⏸ Reportée · ❌ Abandonnée

Sources : `NOCTIS_Projet_complet/NOCTIS/` (cahier v1 S01–S80, docs 01–07, permissions v1, maquettes 001–178) et [00_Rapport_analyse_NOCTIS.md](00_Rapport_analyse_NOCTIS.md).

---

## Tableau de synthèse

| ID | Sujet | Statut | Date |
|---|---|---|---|
| D1 | Modèle de prix : Standard / Pro, facturation par rôle | ✅ | 2026-12-14 |
| D2 | Pas d'offre gratuite permanente ; essai de 30 jours configurable | ✅ | 2026-12-14 |
| D3 | Patron gratuit en Standard, payant en Pro | ✅ | 2026-12-14 |
| D4 | Grâce de 7 j configurable, puis 90 j de consultation et d'export | ✅ | 2026-12-14 |
| D5 | Référence visuelle : jetons G2, écrans G3, logo hibou D6 | ✅ | 2026-12-14 |
| D6 | Encaissement entre comptoirs, transferts d'argent tracés et confirmés | ✅ | 2026-12-14 |
| D7 | Acompte VIP paramétrable, obligatoire par défaut | ✅ | 2026-12-14 |
| D8 | Billetterie : missions, caisse d'entrée, contrôle hors ligne par séries | ✅ | 2026-12-14 |
| D9 | Wi-Fi local Pro reporté ; QR comme secours | ✅ | 2026-12-14 |
| D10 | Durée maximale hors ligne configurable | ✅ | 2026-12-14 |
| D11 | Activation par code d'invitation ; PIN à 6 chiffres | ✅ | 2026-12-14 |
| D12 | Identifiant permanent dès la saisie ; numérotation des commandes et des reçus | ✅ | 2026-12-14 |
| D13 | Hébergement et localisation des données | ⏸ (avant déploiement) | — |
| D14 | Rôle + missions + ajustements individuels bornés | ✅ | 2026-12-14 |
| D15 | Gestes commerciaux manuels en V1, promotions configurables ensuite | ✅ | 2026-12-14 |
| D16 | Réservation à l'acceptation, sortie de stock à la remise physique | ✅ | 2026-12-14 |
| D17 | Coût moyen pondéré ; lots, péremption et FEFO en Pro | ✅ | 2026-12-14 |
| D18 | Paie : dettes calculées, retenues proposées, validation humaine | ✅ | 2026-12-14 |
| D19 | Plateforme : comptes nominatifs, 3 profils, accès aux données sur autorisation du patron | ✅ | 2026-12-14 |
| D20 | Établissements fictifs de référence (S / M / L) — remplacée par D31 | ✅ | 2026-12-14 |
| D21 | Aucune suppression automatique d'opération non synchronisée | ✅ | 2026-12-14 |
| D22 | Une expiration n'interrompt jamais une soirée ouverte | ✅ | 2026-12-14 |
| D23 | Tous les paramètres commerciaux sont configurables par le Super Admin | ✅ | 2026-12-14 |
| D24 | Refonte complète du schéma de données autorisée | ✅ | 2026-12-14 |
| D25 | Architecture : PWA React, NestJS, PostgreSQL, registre, idempotence, règles partagées | ✅ | 2026-12-14 |
| D26 | Aucune publication ni aucun déploiement sans accord explicite | ✅ | 2026-12-14 |
| D27 | Harmonisation des sources (document 03) | ✅ | 2026-12-14 |
| D28 | Plusieurs soirées par date, une seule en exploitation à la fois | ✅ | 2026-12-14 |
| D29 | Plafond légal des retenues sur salaire | ⏸ (avant Lot 6) | — |
| D30 | Environnement de développement local isolé | ✅ | 2026-12-14 |
| D31 | Établissements fictifs v2 (volumes de test du point B) | ✅ | 2026-12-14 |
| D32 | Clôture de la soirée en l'absence du gérant principal | ✅ | 2026-12-14 |
| D33 | Espèces reçues par un serveur : confirmées à son nom, remises en deux temps | ✅ | 2026-12-14 |
| D34 | Forme de l'accord nominatif (crédit, remise, dérogation) | ✅ | 2026-12-14 |
| D35 | Durées et seuils de sécurité des comptes | ✅ | 2026-12-14 |
| D36 | Qui consulte le diagnostic des droits | ✅ | 2026-12-14 |
| D37 | Emplacements de stock du gérant principal | ✅ | 2026-12-14 |
| D38 | Récupération du compte : SMS, e-mail vérifié, procédure assistée | ✅ | 2026-12-15 |
| D39 | « Remplacer la session » confirmé avant de fermer l'autre session | ✅ | 2026-12-15 |
| D40 | Limitation des tentatives : par compte et par réseau (Wi-Fi partagé) | ✅ | 2026-12-15 |
| D41 | Mémo de soirée : opération d'essai de la synchronisation (étape 0.12) | 🟡 | 2026-12-15 |
| D42 | Durée hors ligne provisoire : 16 h depuis le dernier contact (application de D10) | 🟡 | 2026-12-15 |
| D43 | QR signés, saisies relayées et saisies « portées » par un autre compte | 🟡 | 2026-12-15 |
| D44 | Saisies d'un téléphone emprunté et purge après accusé de réception | 🟡 | 2026-12-15 |

---

## Décisions validées

### D1 · Modèle de prix ✅
Deux offres, **Standard** et **Pro**, souscrites **par établissement**. Les comptes sont facturés **selon le rôle et la formule**. Dans un même club, seule la fonction permanente la plus chère est facturée par personne (S03). Les missions temporaires ne sont pas facturées. Un employé présent dans deux clubs est facturé dans chacun (S04).
Grille de travail initiale (configurable, voir D23) :

| Rôle | Standard | Pro |
|---|---|---|
| Patron principal | 0 FG | 500 000 FG |
| Associé supplémentaire | indisponible | 200 000 FG |
| Gérant principal | 250 000 FG | 350 000 FG |
| Gérant | 150 000 FG | 250 000 FG |
| Serveur | 50 000 FG | 100 000 FG |
| Mise en sommeil (forfait mensuel) | 50 000 FG | 100 000 FG |

*Remplace :* doc 05 (forfait de 10 comptes), maquettes 163/165/166 (offre gratuite), maquettes 030/032 (patron gratuit en Pro).

### D2 · Essai et absence d'offre gratuite ✅
Il n'existe pas d'offre gratuite permanente. Un **essai** (30 jours par défaut, formule Pro par défaut, durée et formule configurables) est accordé **une fois par établissement**. Aucun compte n'est facturé pendant l'essai.

### D3 · Compte patron ✅
Gratuit en Standard, payant en Pro (tarif de D1).

### D4 · Cycle de vie de l'abonnement ✅
Actif → échéance → **grâce** (7 j par défaut, configurable, accès complet) → **consultation et export** (90 j par défaut, configurable : lecture, exports et traitement des opérations ouvertes ; aucune nouvelle soirée) → archivage après préavis. Le paiement réactive l'abonnement à tout moment avant l'archivage. Relances configurables (par défaut J−7, J, J+5). Voir aussi D22.

### D5 · Identité visuelle ✅
Jetons des maquettes G2 (036–088) : palette Minuit / Violet / Menthe / Ambre / Corail et police Manrope. Mise en page et parcours des maquettes G3 (089–174), avec un effet néon atténué. **Logo hibou D6** (planches 039/040). Les maquettes G1 (001–035, 175–178) sont obsolètes et ne servent qu'à titre de contenu.

### D7 · Acompte VIP ✅
Le paramètre est réglé **par club** ; par défaut, un acompte est **obligatoire** pour confirmer une réservation VIP. Une demande sans acompte reste « provisoire ». Une avance reçue réduit le solde sans créer de nouvel encaissement (S50).

### D9 · Wi-Fi local ✅ (reporté)
*Confirmée le 14/12/2026.* Le protocole de synchronisation (opérations signées, idempotentes et ordonnées par appareil) ne dépend d'**aucun transport**. Un relais local (Wi-Fi Pro) pourra être ajouté comme un transport supplémentaire, sans modifier les données ni les règles. Un test d'architecture le vérifie : le moteur de synchronisation fonctionne avec un transport simulé.

### D10 · Durée hors ligne ✅
La durée maximale de travail hors ligne est **configurable** (au niveau plateforme, avec une valeur propre au club si besoin). Proposition par défaut : fin de la soirée en cours + 8 h. Passé ce délai, l'appareil passe en **lecture seule et envoi** : il peut consulter et transmettre, mais ne crée plus d'opération.

### D11 · Activation et déverrouillage ✅
Activation par **lien ou code d'invitation** personnel, puis choix du mot de passe. Les SMS ne servent qu'à la récupération du compte. Le **PIN à 6 chiffres** déverrouille la session sur l'appareil. La première connexion sur un appareil exige Internet.

### D13 · Hébergement ⏸
À décider avant le premier déploiement. D'ici là, rien n'est déployé (D26).

### D14 · Droits ✅
Droits effectifs = **rôle** (matrice Permissions v1) + **missions** temporaires datées + **ajustements individuels**. Un ajustement peut restreindre un droit, ou accorder un droit marqué « Sur accord » dans la matrice. Il ne peut **jamais** dépasser le plafond du rôle. Tout ajustement est historisé : auteur, date, motif.

### D20 · Établissements de référence ✅
Les clubs pilotes sont remplacés par des établissements fictifs représentatifs. Ils servent aux démonstrations et aux tests de bout en bout (détail dans [02_Feuille_de_route.md](02_Feuille_de_route.md), §0).

| Profil | Club fictif | Formule | Entrée | Comptoirs | Équipe |
|---|---|---|---|---|---|
| Petit | Le Baobab | Standard | Gratuite | 1 + magasin | 1 P, 1 GP, 4 S |
| Moyen | Prestige Club | Pro | Payante | 2 + magasin | 1 P, 1 associé, 1 GP, 2 G, 10 S |
| Grand | Club Horizon | Pro | Payante + VIP | 4 + magasin | 1 P, 2 associés, 1 GP, 4 G, 24 S |

Le même patron fictif possède Prestige Club et Club Horizon (test multi-clubs). Un serveur fictif travaille dans deux clubs (test S04).

### D21 · Conservation des opérations non synchronisées ✅
Aucune opération enregistrée sur un appareil et non confirmée par le serveur n'est supprimée automatiquement : ni à l'expiration, ni à la révocation, ni à la déconnexion, ni au changement de compte, ni lors d'une mise à jour de la PWA. Ces opérations restent isolées par compte (S40) et sont transmises puis **mises en quarantaine** pour examen si elles ne sont plus applicables. La purge locale n'a lieu qu'**après accusé de réception du serveur**.

### D22 · Expiration et soirée ouverte ✅
Une soirée **ouverte avant** une expiration, une fin de grâce, une baisse de formule ou une mise en sommeil se poursuit **jusqu'à sa clôture**, avec les droits et modules actifs à son ouverture. Les restrictions s'appliquent à partir de la soirée suivante. Seule une **suspension administrative** explicite et motivée du Super Admin bloque les nouvelles opérations (doc 05). Les données en attente restent alors conservées et transmissibles.

### D23 · Paramétrage commercial ✅
Le Super Admin configure, avec **versionnement et date d'effet**, les éléments suivants : prix par rôle et par formule, forfaits, limites (nombre de comptes, de comptoirs, etc.), modules inclus par formule, durée et formule de l'essai, durée de la grâce, durée de la consultation et de l'export, relances, forfait de sommeil, durée hors ligne par défaut et règles de proratisation. Un aperçu de facture type est présenté avant publication. Les factures passées s'expliquent par la grille de leur époque.

### D24 · Schéma de données ✅
Le schéma v0.1 sert de base et sera **profondément revu**. Les priorités sont, dans l'ordre : séparation des établissements, contraintes financières, traçabilité, sécurité. Les modules manquants sont tous prévus dans le modèle, même s'ils sont implémentés plus tard.

### D25 · Architecture ✅
PWA React (TypeScript), API NestJS, PostgreSQL. Registre des mouvements d'argent et de stock en écritures équilibrées. Journal d'opérations idempotent pour **toutes** les écritures. Règles de calcul centralisées dans un package partagé entre le client et le serveur.

### D26 · Publication ✅
Aucune page web publiée et aucun déploiement sans accord explicite et écrit.


---

## Décisions validées avec ajustements (deuxième série)

### D6 · Encaissement entre comptoirs ✅
*Validée le 14/12/2026 avec ajustement : traçabilité de chaque transfert d'argent.*
- **Standard :** chaque comptoir n'encaisse que les lignes qu'il a servies. La facture reste unique à l'affichage, mais le règlement se fait **par comptoir**. Un serveur peut recevoir le total du client puis **déposer chaque part** au bon comptoir ; d'ici là, l'argent est « en transit » sous sa responsabilité.
- **Pro :** un gérant habilité (« Sur accord ») peut encaisser pour plusieurs comptoirs. NOCTIS crée automatiquement les **sommes à reverser** entre comptoirs, soldées par une collecte ou à la clôture (S63).
- **Tout transfert d'argent est un mouvement en deux temps.** Concerne : serveur → comptoir, comptoir → comptoir, comptoir → coffre, avance de frais, fonds de caisse, reversement.
  1. **Remise déclarée** par l'émetteur (montant, moyen, motif, référence).
  2. **Réception confirmée** par le destinataire, qui saisit le montant compté.
  - Tant que la réception n'est pas confirmée, l'argent reste « en transit » **sous la responsabilité nommée de l'émetteur**.
  - Une différence entre le montant déclaré et le montant compté crée un **écart à examiner** au nom des deux personnes. Aucun des deux montants n'est corrigé en silence.
  - Chaque mouvement enregistre l'émetteur, le destinataire, l'heure de remise, l'heure de confirmation et l'appareil. Une remise refusée ou laissée sans réponse reste visible jusqu'à ce qu'une personne habilitée la traite.

**Conséquences :**
- Le registre comporte des comptes « en transit » nominatifs, et des comptes « à reverser » et « à recevoir » par poste.
- Les ventes restent attribuées au comptoir qui a servi, et l'encaissement au comptoir qui a reçu l'argent. La consolidation élimine les reversements.
- La clôture d'un comptoir reste **provisoire** tant qu'un transfert le concernant n'est pas confirmé ou soldé.
- Le classement et les pourboires ne dépendent pas de la personne qui encaisse.
- L'ergonomie sera confirmée sur le terrain lors du pilote (doc 06).

### D8 · Billetterie ✅
*Validée le 14/12/2026 avec ajustement : contrôle hors ligne par appareil unique ou par séries, pas de double entrée acceptée par défaut.*
- **Vente et contrôle** sont deux **missions** temporaires distinctes, sans rôle ni licence supplémentaire. La vente se fait dans une **caisse d'entrée indépendante** (poste de type « entrée » : fonds, moyens de paiement, clôture et écart propres). Les recettes d'entrée sont séparées des boissons et exclues du classement des serveurs.
- **Billets :** carnets numérotés en Standard ; QR, prévente et prix horaires en Pro. La **boisson incluse** est un droit consommé à la remise (sortie de stock, coût imputé à la billetterie). La part du promoteur est calculée sur la billetterie éligible seule (S54).
- **Contrôle des entrées, deux modes au choix du gérant pour la soirée :**
  - **Poste unique :** un seul appareil de contrôle est actif. Il détient tout le registre des passages : aucun double passage n'est possible, même hors ligne.
  - **Séries réparties :** chaque appareil de contrôle reçoit une ou plusieurs **séries** (plages de carnets ou séries de QR, par exemple par porte ou par canal de vente). Hors ligne, un appareil ne valide **que les billets de ses séries**. Un billet d'une autre série est **refusé** avec le message « Billet d'une autre porte ».
  - **En ligne,** le serveur central vérifie l'unicité pour tous les appareils.
- **Pas d'acceptation systématique.** Un billet déjà passé est **refusé**. La seule exception est une **dérogation** : une personne habilitée (gérant ou mission de contrôle avec droit « Sur accord ») la saisit sur l'appareil avec un motif. Elle est journalisée (auteur, heure, appareil, billet) puis signalée à la synchronisation.
- **Changement d'appareil en cours de soirée** (batterie, panne) : une série n'est transférée qu'après synchronisation de l'ancien appareil, ou par une dérogation journalisée qui la marque « reprise sans historique ».

**Conséquences :**
- Tables `mission`, `ticket_type`, `ticket_series`, `ticket`, `admission` (passage), `admission_override` (dérogation), plus un poste de type `entry`.
- Un QR de billet contient sa série et une signature : l'appareil peut le vérifier sans réseau.
- Un club en entrée gratuite ne voit pas ce module, sauf dérogation Pro datée (S09).
- Le rapport de soirée comporte une ligne « Entrées » avec son propre écart de caisse et la liste des dérogations.

### D12 · Identifiants et numérotation ✅
*Validée le 14/12/2026 avec ajustement : identifiant technique permanent dès la saisie.*
- **Identifiant technique permanent :**
  - chaque opération, commande, ligne, paiement, mouvement, billet ou passage reçoit un **UUIDv7 au moment même de sa saisie**, sur l'appareil, même hors ligne ;
  - il n'est **jamais réattribué ni modifié** ;
  - c'est la clé de l'idempotence, des références croisées, du QR et des journaux.
- **Numéro de commande lisible :**
  - séquentiel par soirée et par club (par exemple #184), attribué par le serveur à la réception ;
  - avant la réception, l'écran affiche un code provisoire « appareil-compteur » (`K7-03`), puis « #184 (K7-03) ».
- **Reçus et factures client :** numérotation légale continue par club et par année, attribuée **uniquement par le serveur**. Un reçu émis hors ligne porte la mention « Provisoire ». Une réimpression porte « Duplicata » (S73).
- **Conséquences :**
  - la recherche accepte les trois formes : #N, code provisoire, et identifiant via le QR ;
  - la numérotation légale ne comporte ni trou ni doublon ;
  - un reçu définitif peut nécessiter une réimpression après le retour du réseau.

### D15 · Remises et promotions SaaS ✅
*Validée le 14/12/2026 avec ajustement : évolution vers des promotions entièrement configurables.*
- **V1 :**
  - gestes commerciaux **manuels et motivés** du Super Admin : remise en %, remise en montant, mois offert, avoir ;
  - ils apparaissent en **lignes d'ajustement** sur la facture et sont journalisés dans l'audit de la plateforme.
- **Évolution prévue** (module « Promotions », après le pilote) : promotions **entièrement configurables** par le Super Admin :
  - codes ;
  - remises d'engagement (6 et 12 mois) ;
  - éligibilité (formule, rôle, nouveaux clubs, ville) ;
  - période de validité, plafond, règles de cumul, nombre d'utilisations ;
  - aperçu de la facture avant publication.
- **Conséquence :**
  - le moteur de facturation applique dès la V1 des « ajustements » génériques ;
  - le module Promotions ne fera qu'en **générer** : aucune migration de facture ne sera nécessaire.

### D16 · Moment de la sortie de stock ✅
*Validée intégralement le 14/12/2026.*
- **Étapes :**
  - **réservation** à l'acceptation de la ligne ;
  - **sortie** à la remise physique confirmée ;
  - en vente directe, les deux en un seul geste.
- **Quantités suivies :** physique, réservée et libre (S65 : 88 / 12 / 76).
- **Annulation :**
  - avant la remise, elle libère la réservation ;
  - après la remise, le gérant d'origine qualifie le produit (revenu intact, consommé ou perdu) ;
  - aucun retour automatique au stock.
- **Paiement :** il ne déclenche jamais de sortie de stock.
- **Packs et boissons incluses :** leurs composants sortent à la remise.
- **Clôture :** le comptage compare au **physique** ; les réservations non servies doivent être traitées.

### D17 · Valorisation du stock ✅
*Validée le 14/12/2026 avec ajustement : péremption et FEFO en Pro.*
- **Coût moyen pondéré (CMP)** par produit et par club, recalculé à chaque réception acceptée (frais attribuables, remises et gratuités inclus).
- **Le coût est figé sur chaque sortie.** Une réception sans coût est marquée « coût à compléter » et les marges concernées sont provisoires.
- **Verres et shots :** ils sont valorisés au prorata du volume en ml.
- **Pro :**
  - **lots** avec date de péremption ;
  - valorisation au coût du lot réellement sorti ;
  - **alertes de péremption** à seuils configurables (par exemple J−30 et J−7), par emplacement et en synthèse pour le patron ;
  - option **FEFO** (« premier périmé, premier sorti ») : lors d'une sortie ou d'un transfert, NOCTIS **propose** le lot qui expire en premier. Le choix d'un autre lot reste possible et est tracé ;
  - un lot périmé passe en quarantaine, sur proposition validée par un gérant.
- **Changement de méthode :** il est daté et non rétroactif.
- **Conséquence :** la table des lots existe dès le Lot 0, donc le passage au Pro ne demande aucune migration.

### D18 · Paie et dettes du personnel ✅
*Validée le 14/12/2026 avec ajustement : calcul automatique des dettes et retenues proposées. Remplace la mention « aucune retenue automatique » de la recommandation initiale : il n'y a aucune retenue **sans validation humaine**.*
- **Socle (Standard et Pro) :**
  - dossier mensuel par employé : base, primes, avances versées, versements partiels, confirmation de réception par l'employé ;
  - chaque décaissement est relié à sa caisse et réduit les espèces attendues.
- **Fin de mois :**
  - NOCTIS **calcule automatiquement** les dettes restantes de chaque employé (avances, crédits dont il est responsable, restitutions dues), avec le détail de chaque élément ;
  - il **propose** les retenues éventuelles, dans la limite d'un **plafond paramétrable** (D29) ;
  - une personne habilitée (le patron, ou une personne qu'il désigne) **accepte, modifie ou refuse** chaque retenue, avec un motif ;
  - l'employé voit la proposition et la décision, et peut **contester** ;
  - aucune retenue n'est appliquée avant cette validation.
- **Historique complet et non modifiable** de chaque dette : origine, remboursements (date, montant, moyen, caisse, auteur), retenues validées, contestations, remises de dette et solde à chaque date.
- **Pro :** demandes d'avance en ligne, fiches PDF, primes proposées à partir des défis, ventilation analytique.
- **Confidentialité :** chaque employé ne voit que son dossier.
- **Avertissement légal :** NOCTIS n'est pas un logiciel de paie légal (pas de cotisations ni d'impôts). Ce sera indiqué dans l'interface et dans les CGU.

### D19 · Équipe de la plateforme NOCTIS ✅
*Validée le 14/12/2026 avec ajustements : comptes nominatifs et autorisation du patron.*
- **Rôle et profils :** le rôle **Super Admin** comporte trois profils : **Propriétaire de plateforme**, **Agent support** et **Agent facturation**.
- **Comptes :** chaque intervenant a son **propre compte nominatif**, avec double authentification obligatoire. Aucun compte partagé. Un départ entraîne la désactivation immédiate du compte.
- **Données techniques d'un club :** état de synchronisation, erreurs, versions, appareils, sans aucune donnée métier. Elles restent accessibles au support pour l'assistance.
- **Données métier d'un club** (ventes, caisses, stock, salaires, clients). Un accès exceptionnel exige :
  1. une demande motivée de l'intervenant, avec un **périmètre précis** (modules, période, lecture seule ou correction) et une **durée limitée** ;
  2. l'**autorisation explicite du patron** du club, donnée depuis son application (écran E09), révocable à tout moment ;
  3. l'approbation interne du Propriétaire de plateforme.
- **Traçabilité de l'accès :** il est ouvert à la session nominative de l'intervenant. Chaque lecture et chaque action sont journalisées et consultables par le patron. L'accès se ferme automatiquement à l'échéance.
- **Absence de réponse du patron :** sans son autorisation, aucun accès aux données métier n'est possible. L'assistance se poursuit avec les seules données techniques.
- **Journal d'audit de la plateforme :** il est non modifiable.

### D27 · Harmonisation des sources ✅
*Validée le 14/12/2026 (autorisation de démarrage du Lot 0).*
- Les contradictions entre documents, maquettes et SQL sont tranchées dans [03_Harmonisation.md](03_Harmonisation.md), qui fixe aussi le vocabulaire et les données de démonstration de référence.
- Les sources d'origine ne sont **pas modifiées** : elles restent l'archive de conception.

---

## Décisions ouvertes

### D28 · Soirées ✅
*Validée le 14/12/2026 avec précisions.*
- **Plusieurs soirées par date métier** sont possibles (par exemple « 14/12 — Après-midi » et « 14/12 — Nuit »). Une soirée est identifiée par son identifiant, et non par sa date.
- **Une seule soirée « en exploitation » à la fois par établissement** : c'est la seule qui accepte des commandes, des ventes et des encaissements.
- **Passage de minuit :** une soirée traverse minuit et **garde son identité**. Tout ce qui est saisi avant sa fin de service lui est rattaché, quelle que soit l'heure.
- **Cycle de vie :**
  1. **En exploitation** ;
  2. **Fin de service / clôture provisoire** : plus de nouvelles ventes, mais les comptages, les rapprochements, les dépôts et les régularisations continuent ;
  3. **Clôture définitive** : version verrouillée.
- **Ouverture de la soirée suivante :** une clôture provisoire de la précédente **n'empêche pas** l'ouverture de la suivante. Les deux coexistent : l'une en clôture, l'autre en exploitation.
- **Soirée restée en exploitation par oubli :** l'ouverture de la suivante demande d'abord sa fin de service. Celle-ci est faite par une personne habilitée, qui est nommée et journalisée.
- **Conséquences pour les données :**
  - les opérations tardives (synchronisées après la fin de service) restent rattachées à **leur** soirée d'origine, grâce à l'identifiant de soirée porté par l'opération, et non à la soirée en cours ;
  - les rapports quotidiens regroupent les soirées d'une même date.

### D29 · Plafond légal des retenues sur salaire ⏸
- Le plafond des retenues proposées (D18) est un **paramètre**, et non une valeur codée en dur.
- Sa valeur par défaut, ainsi que les règles applicables en Guinée (Code du travail, conventions), doivent être vérifiées auprès d'un conseil local **avant le Lot 6**.

### D30 · Environnement de développement local ✅
*Validée le 14/12/2026 avec précisions : vérification préalable, isolation des autres projets (EduGUI, FleetVue), HTTPS local.*
- **Node.js 24 LTS local au projet** : téléchargé par pnpm, sans changer le Node global.
- **Docker Desktop** : PostgreSQL 18 de développement et de test, puis Redis lorsqu'il sera nécessaire.
- **Repli** : instances PostgreSQL 18 propres à NOCTIS, lancées depuis les binaires déjà installés.
- **Git local**, sans dépôt distant.
- **Essais sur téléphones réels** en HTTPS sur le réseau local, avec une autorité de certification de développement restreinte aux adresses privées.
- **Isolation des autres projets :** ports, bases, conteneurs, volumes et dossiers sont propres à NOCTIS.
- **Détail et inventaire du poste :** voir [06_Environnement.md](06_Environnement.md).

### D31 · Établissements fictifs v2 ✅
*Validée le 14/12/2026 (consigne du point B). Remplace le tableau de D20 ; les noms et les cas particuliers de D20 sont conservés.* Ces volumes servent de **scénarios de test**, pas de limites commerciales.

| | Le Baobab (petite) | Prestige Club (moyenne) | Club Horizon (grande) |
|---|---|---|---|
| Comptoirs | 1 | 3 | 8 |
| Serveurs | 4 | 15 | 50 |
| Tables | 15 | 60 | 200 |
| Magasins | 1 | 1 | 2 |
| Entrée | Gratuite | Payante | Payante |
| Offre | Standard | Standard | Pro |

- Encadrement par club : 1 patron, 1 gérant principal, et un gérant par comptoir au-delà du premier, que le gérant principal tient lui-même.
- Club Horizon compte en plus 2 associés.
- Le même patron possède Prestige Club et Club Horizon.
- Un serveur travaille à la fois au Baobab et au Prestige Club.
- Le Prestige Club passe de Pro à **Standard**. Le multi-clubs du patron reste donc testé entre une boîte Standard et une boîte Pro.

---

## Décisions validées au point B

### D32 · Clôture de la soirée en l'absence du gérant principal ✅
*Validée le 14/12/2026.* La matrice v1 ne donne « consolider et verrouiller la soirée » (S41) qu'au **gérant principal**, et le patron a « Non ».
- **Mission « remplacement du gérant principal »** (`head_manager_replacement`) : attribuée par le patron à un **gérant existant** du club, nominative, **limitée à une soirée**, entièrement journalisée (attribution, usage, fin). Elle couvre la fin de service et les clôtures de cette soirée seulement.
- **Clôture exceptionnelle par le patron** : seulement si **aucun responsable habilité** n'est disponible (ni gérant principal, ni remplaçant désigné). **Justification écrite obligatoire**, journalisée et signalée dans le rapport de clôture. Ce n'est pas un droit courant du patron : la séparation entre contrôle et exécution reste la règle.

### D33 · Espèces reçues par un serveur ✅
*Validée le 14/12/2026.*
- Dès que le serveur **confirme avoir reçu les espèces**, le client est considéré comme **ayant payé** (la facture est soldée d'autant).
- L'argent reste sous la **responsabilité du serveur** jusqu'à ce que le gérant confirme la réception (remise en deux temps, D6).
- Chaque serveur connaît **à tout moment** le montant qu'il détient et ce qu'il doit remettre **à chaque comptoir** (calcul serveur, dans `packages/domain`/registre).
- Un **écart de remise** est examiné au nom du serveur ; il ne rétablit **jamais automatiquement** une dette du client.
- Mobile money, carte, virement : **confirmation indépendante** par un tiers habilité, rien n'est imputé avant.

### D34 · Forme de l'accord nominatif ✅
*Validée le 14/12/2026.* Pour un crédit (S25), une remise (S35) ou une dérogation :
- l'accord est une **confirmation personnelle** du responsable, depuis **son propre téléphone ou son comptoir** (opération distincte, journalisée, liée à l'opération autorisée) ;
- variante : un **code temporaire à usage unique**, émis par le responsable depuis son appareil, **lié à l'opération** concernée (non réutilisable pour une autre opération, expirant) ;
- **jamais** de saisie du PIN permanent d'un responsable sur le téléphone d'un autre employé ;
- on distingue un **crédit accordé sous sa propre responsabilité** (le responsable est lui-même l'auteur) d'une **autorisation accordée au nom d'une autre personne** (le serveur est l'auteur, le responsable autorise) : les deux sont visibles dans le journal et le rapport.

---

## Décisions validées au point C

### D35 · Paramètres de sécurité des comptes ✅
*Validée le 14/12/2026, avec ajustements.* Paramètres **configurables par le Super Admin**, versionnés (une version publiée n'est jamais modifiée), et **bornés par des limites minimales de sécurité** : une valeur qui affaiblirait la sécurité au-delà de la borne est refusée.

| Paramètre | Valeur | Bornes |
|---|---|---|
| Invitation, à usage unique | 72 h | 1 à 72 h |
| Session personnelle | 30 jours au plus | 1 à 30 jours |
| Session sur un téléphone emprunté | **limitée à la soirée** (fermée à la fin de service ; plafond de 12 h sans soirée ouverte) | plafond de 1 à 14 h |
| Mot de passe, quand il est le seul facteur | **15 caractères minimum** | 15 à 64 |
| Mot de passe complété par la 2FA (plateforme) | 12 caractères minimum | 12 à 64 |
| PIN | 6 chiffres, **bloqué après 5 erreurs** | 3 à 5 erreurs |
| Code d'autorisation à usage unique | **5 minutes** | 1 à 5 min |
| Confirmation personnelle | **15 minutes, liée à l'opération exacte** (identifiant et contenu) | 1 à 15 min |
| Tentatives de connexion | 5 échecs en 15 min → blocage de 15 min | 3 à 10 échecs ; fenêtre de 5 à 60 min ; blocage de 5 min à 24 h |
| Jeton d'accès | 15 min, renouvelé automatiquement | 5 à 30 min |

Un téléphone est « emprunté » quand la personne le déclare (« Ce téléphone n'est pas le mien ») ou quand un collègue y a configuré son PIN. Sur un téléphone emprunté, il n'y a jamais de PIN ni de clé d'accord, et le téléphone n'est pas enregistré au nom de l'emprunteur.

### D36 · Diagnostic des permissions ✅
*Validée le 14/12/2026.* Le diagnostic est consultable :
- par le **patron** ;
- par les **associés expressément autorisés** (délégation du patron) ;
- par le **gérant principal**, en **lecture seule**, pour **son équipe** (serveurs et gérants).

Chaque utilisateur consulte aussi ses propres permissions. Dans le code, cette règle est la ligne de complément `d36.consulter_les_droits_d_un_membre`, ajoutée à la matrice v1 sans la modifier.

### D37 · Affectations de stock du gérant principal ✅
*Validée le 14/12/2026.* Les affectations sont **explicites** et **créées automatiquement à la nomination** du gérant principal, sur tous les emplacements actifs, **à l'exception des réserves privées**.
- Le **patron** peut les **modifier ou les retirer une par une**. Personne d'autre ne touche aux affectations du gérant principal ni aux réserves privées.
- Quand le gérant principal quitte cette fonction, ses affectations automatiques prennent fin.

## Décisions validées à l'étape 0.11 (15/12/2026)

### D38 · Récupération du compte ✅
*Validée le 15/12/2026.* Trois méthodes, au choix de la personne :
1. **SMS** au numéro du compte ;
2. **e-mail** à une adresse **vérifiée** au préalable (code envoyé à l'adresse, depuis « Mon compte ») ;
3. **procédure assistée** : un responsable vérifie l'identité de la personne **en face de lui**, puis lui remet un lien à usage unique (30 min). Son nom et son motif sont journalisés. Mêmes droits que pour inviter ce rôle (matrice S04 : le patron, ou le gérant principal sur accord du patron). Le responsable ne voit jamais le nouveau mot de passe. Le compte du patron ou d'un associé ne passe pas par cette voie : SMS, e-mail ou support NOCTIS (procédure du support à définir avec le module Super Admin).

| Paramètre (versionné, D35) | Valeur | Bornes |
|---|---|---|
| Validité du code | **5 minutes** | 1 à 5 min |
| Usage | **unique** (le code est effacé dès qu'il a servi) | — |
| Essais par code | **5** | 1 à 5 |
| Délai avant renvoi | **60 secondes** | 60 à 600 s |
| Codes par demande | 3 | 1 à 5 |
| Choix du nouveau mot de passe après le code | 10 min | 5 à 30 min |
| Lien de la procédure assistée | 30 min | 10 à 120 min |

- La réponse est **la même** que le numéro ait un compte ou non, et que l'adresse e-mail soit vérifiée ou non : rien ne permet de deviner qui a un compte.
- Une récupération réussie **ferme toutes les sessions** du compte et débloque les PIN. Les **saisies hors ligne en attente ne sont jamais supprimées** (D21) : elles restent sur les téléphones et repartent après la reconnexion. Le message affiché sur l'ancien téléphone le dit.
- **Fournisseurs** : un fournisseur par canal, choisi par le Super Admin depuis la plateforme. Chaque changement est une **version** avec motif, jamais modifiée. Les identifiants d'un fournisseur réel restent dans l'environnement du serveur, jamais dans la base.
- **Développement** : un fournisseur **simulé** dépose les messages dans `.local/messages/` (hors dépôt). Aucun SMS réel, aucune dépense. Il est **refusé en production**, pour qu'aucun message ne se perde en silence.
- **Orange Developer** (étude) : l'offre « SMS Guinée Conakry » envoie vers **tous les opérateurs guinéens**. Elle est payée à l'usage par lots de SMS achetés (paiement par Orange Money possible), avec une authentification OAuth 2. Le connecteur est écrit et testé sans réseau ; il reste inactif tant qu'il n'y a ni contrat ni identifiants. Les tarifs exacts sont à relever sur la page de l'offre avant tout engagement. Sources : [API SMS Guinée Conakry](https://developer.orange.com/apis/sms-gn), [tarifs](https://developer.orange.com/apis/sms-gn/pricing).

### D39 · « Remplacer la session » ✅
*Validée le 15/12/2026, d'après la maquette 169.* Quand une session est active sur un **autre** appareil, la connexion vérifie d'abord les identifiants (et la 2FA), puis **demande confirmation** : « Session active ailleurs », avec l'appareil et l'heure de sa dernière activité. L'autre session n'est fermée **qu'après** « Remplacer la session ». « Annuler » ne change rien.
- La confirmation passe par un ticket à usage unique, valable 2 minutes et lié à l'appareil. Le mot de passe n'est jamais envoyé une seconde fois, et un code 2FA déjà vérifié ne peut pas resservir.
- Une reconnexion sur le **même** appareil ne demande rien.
- La règle vaut pour toute connexion (téléphone personnel ou emprunté), puisque la session est unique (S06).

### D40 · Limitation des tentatives sur un Wi-Fi partagé ✅
*Validée le 15/12/2026.* Des dizaines d'employés peuvent partager le même Wi-Fi, donc la même adresse vue par le serveur. Avant D40, cinq erreurs de n'importe qui bloquaient tout le réseau. Désormais :
- **Par compte** : 5 échecs en 15 min bloquent **ce compte** pendant 15 min (D35, inchangé). Les collègues ne sont pas touchés.
- **Par réseau** : seuil large (**100 échecs** en 15 min, réglable de 20 à 1 000). Au-delà, seuls les **appareils inconnus du compte visé** sont refusés. Les téléphones habituels, déjà liés au compte, continuent de se connecter.
- Réussir sa propre connexion n'efface que le compteur de son compte, jamais celui du réseau.
- L'adresse d'un téléphone n'est lue dans l'en-tête `X-Forwarded-For` que si elle vient d'un **relais déclaré** (le serveur local de l'application). Un client ne peut donc pas la falsifier.
- Le PIN reste limité **par appareil** (5 erreurs) ; les liens d'invitation et de récupération, très difficiles à deviner, n'ont qu'une limite réseau large.

## Propositions de l'étape 0.12 (15/12/2026, en attente de validation)

### D41 · Mémo de soirée 🟡
Pour éprouver la synchronisation de bout en bout avant le Lot 1, une opération simple est ajoutée : le **mémo de soirée** (`memo.create`), une note de 1 à 280 caractères visible par toute l'équipe du club.
- Droit `e012.ecrire_un_memo_de_soiree` : tous les rôles du club, pas le Super Admin (complément de la matrice, fiche 0.12).
- Comme toute écriture, il passe par le journal d'opérations ; il est append-only (aucune modification).
- À confirmer : le garder comme fonction du produit (consignes de soirée) ou le retirer une fois les commandes en place.

### D42 · Durée hors ligne provisoire 🟡
D10 propose « fin de la soirée en cours + 8 h ». Les soirées n'étant pas encore synchronisées sur l'appareil, l'étape 0.12 applique **16 h depuis le dernier contact avec le serveur** (paramètre `offlineMaxHours`, réglable de 1 à 48 h par le Super Admin). Au-delà : lecture seule et envoi, comme le prévoit D10.
- La règle complète de D10 sera branchée au Lot 1, avec les soirées.

### D43 · QR signés et saisies relayées 🟡
- Chaque appareil a une clé de signature (ECDSA P-256) créée sur place, **non exportable** ; sa clé publique est enregistrée une fois. Une autre clé pour le même appareil est refusée.
- Une saisie peut être montrée en **QR** ; n'importe quel membre connecté du club peut la lire et la transmettre (D9). La signature est vérifiée **sur l'appareil qui lit, même hors ligne**, puis par le serveur. Un QR modifié est refusé.
- Une saisie relayée garde son auteur ; le serveur note le relais (source « QR », membre qui a transmis). Lue puis renvoyée par plusieurs appareils, elle n'est enregistrée **qu'une fois**.
- Une saisie d'un autre membre envoyée par la session du propriétaire de l'appareil (téléphone prêté puis repris) est **mise de côté pour examen** (`CARRIED_BY_OTHER`), jamais appliquée en silence ni supprimée.

### D44 · Téléphone emprunté et purge 🟡
- Sur un téléphone emprunté (pas de PIN), les saisies sont chiffrées par une **clé locale non exportable propre au compte** : elles survivent à une fermeture forcée et partent à la prochaine connexion de ce compte sur ce téléphone. Limite assumée : cette clé n'est pas protégée par un PIN.
- Les saisies des autres comptes présents sur le téléphone ne sont ni lues ni modifiées ; elles sont seulement comptées.
- Une saisie « Reçue » (accusé du serveur) est effacée du téléphone après **24 h** ; une saisie non confirmée ne l'est jamais (D21).
