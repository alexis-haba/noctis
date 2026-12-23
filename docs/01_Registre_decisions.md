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
| D41 | Mémo de soirée conservé, futur module de consignes (Standard / Pro) | ✅ | 2026-12-15 |
| D42 | Durée hors ligne : 16 h provisoires, puis fin de soirée + 8 h au Lot 1 | ✅ | 2026-12-15 |
| D43 | QR : droits de lecture, de transmission et de validation distincts | ✅ | 2026-12-15 |
| D44 | Effacement local 24 h après confirmation, références gardées contre les doublons | ✅ | 2026-12-15 |
| D45 | QR signé, code de secours de 8 caractères, QR plein écran et découpé ; un code seul n'autorise jamais d'opération financière | ✅ | 2026-12-15 |
| D46 | Espaces et tables (ordinaires, VIP) anticipés au Lot 1 ; plusieurs factures et serveurs par table | ✅ | 2026-12-15 |
| D47 | Appareils de démonstration : grand écran du gérant, téléphones des serveurs, double format du patron | ✅ | 2026-12-15 |
| D48 | Téléphones internationaux : indicatif détecté, pays changé sans ambiguïté, E.164 unique, Guinée par défaut | ✅ | 2026-12-16 |
| D49 | Tarif d'un nouveau carré VIP : reprise du tarif VIP en vigueur | ✅ | 2026-12-16 |
| D50 | Facture partagée : demande au titulaire, accord explicite ou refus motivé (facture distincte), traçabilité de chaque serveur | ✅ | 2026-12-16 |
| D51 | QR compact NX2 (un seul QR pour les commandes courantes) ; code de secours calculé sur l'identité de la saisie ; déclaration par code | ✅ | 2026-12-16 |
| D52 | Abonnement propre à chaque établissement ; phase et échéance réglables par le Super Admin | ✅ | 2026-12-21 |
| D53 | Réactivation d'un employé : nouvelle invitation, même fiche, rôle et motif explicites, anti-doublon | ✅ | 2026-12-21 |
| D54 | Fin prévue configurable (établissement, 06 h par défaut ; soirée particulière) + 8 h (D10) pour le hors ligne ; jamais de fermeture automatique | ✅ (modifiée) | 2026-12-21 |
| D55 | Nuit Indigo remplace G2/G3 comme référence visuelle ; pas de marque réelle ni de portrait réaliste | ✅ | 2026-12-21 |
| D56 | « Accepter et remettre » atomique ; stock insuffisant : quantités disponibles affichées, remise partielle, jamais de réservation fictive | ✅ | 2026-12-21 |
| D57 | Mode Rush par appareil, préférence mémorisée par utilisateur sur l’appareil, présentation seulement | ✅ | 2026-12-21 |
| D58 | Annulation après remise : devenir du produit obligatoire (stock, entamée, casse, consommation, offert, perte à examiner) et remboursement si payé | ✅ | 2026-12-21 |
| D59 | Comptoir par défaut par espace ; autre comptoir autorisé au choix ; chaque comptoir répond de ses mouvements | ✅ | 2026-12-21 |
| D60 | Favoris du comptoir (configurés, fréquents, réorganisables, ruptures visibles) et favoris personnels des serveurs | ✅ | 2026-12-21 |
| D61 | Classement sur ventes nettes remises du véritable auteur ; indicateurs multiples ; comparaisons à durée équivalente | ✅ | 2026-12-21 |
| D62 | Abonnement suspendu = phase D4 (consultation et export 90 j, renouvellement, données et saisies hors ligne protégées) | ✅ | 2026-12-21 |
| D63 | Écrans d’accès « Abonnement expiré » et « Accès refusé », actions selon le rôle | ✅ | 2026-12-21 |
| D64 | Maintenance programmée par le Super Admin (motif, message, début, fin prévue), distincte d’une perte de réseau | ✅ | 2026-12-21 |
| D65 | Connexion hors ligne : dernière synchronisation, saisies en attente et état du réseau, sans données d’un autre utilisateur | ✅ | 2026-12-21 |
| D66 | Bibliothèque centrale de produits (Super Admin), personnalisable par établissement ; produits locaux, photos | ✅ | 2026-12-22 |
| D67 | Import groupé de boissons du catalogue central à la création d’un établissement | ✅ (fonctionnalité future) | 2026-12-22 |
| D68 | Enrichissement du catalogue : marques, conditionnements, codes-barres, propositions, sources d’images, droits et formules | ✅ (sources réelles à fournir) | 2026-12-22 |
| D69 | Catalogues par pays (fiches proposées par pays ; devise et fuseau à décider avant un deuxième pays) | ✅ (base provisoire, produits à vérifier sur le terrain) | 2026-12-22 |
| D70 | Catégories officielles du catalogue central, personnalisables par le Super Admin | ✅ | 2026-12-22 |
| D71 | Configuration par pays versionnée (devise, fuseau, formats monétaires, tarifs, catalogue) ; Guinée seule ouverte | ✅ (préparation) | 2026-12-22 |
| D72 | Indicateurs d'argent : servi, accepté non remis, en attente et encaissé jamais mélangés ; rapprochement indépendant | ✅ | 2026-12-22 |
| D73 | Neuf catégories conservées, sous-catégories facultatives et configurables (Martini selon le produit exact) | ✅ | 2026-12-22 |
| D74 | Relève : double comptage indépendant révélé après les deux validations, trois écarts, examen (contestation, recomptage, arbitrage), stock transmis, approvisionnement simple ou à double contrôle | ✅ (avec ajustements) | 2026-12-23 |
| D75 | Écart non arbitré : définitive permise, dossier de suivi (responsable, historique, statut, signalement), aucune retenue automatique | ✅ | 2026-12-23 |
| D76 | Quarantaine : refus motivé, rejeu ou régularisation nommée, sans doublon ; transfert régularisé avec sa réception comptée ; rapport initial préservé | ✅ | 2026-12-23 |
| D77 | Espèces tardives : définitive bloquée jusqu'à remise confirmée ou dépôt au coffre confirmé ; provisoire permise | ✅ | 2026-12-23 |
| D78 | Caisse provisoire : mission explicite limitée au comptoir ; ni arbitrage, ni autorisation exceptionnelle, ni auto-confirmation ; fin à la reprise | ✅ | 2026-12-23 |
| D79 | Relève à l'aveugle pour tous jusqu'aux deux validations ; entrant absent : caisse confiée à un autre gérant, argent en transit au sortant | ✅ | 2026-12-23 |
| D80 | Ligne arrivée après la fermeture de sa caisse : refus motivé, ou constat motivé de la remise réelle | ✅ | 2026-12-23 |
| D81 | Caisse tenue : affectation au seul stock de son comptoir, le temps du poste ; un retrait explicite prime | ✅ | 2026-12-23 |
| D82 | Liste paginée « À traiter » des soirées nécessitant une intervention ; rapports au Lot 3 | ✅ | 2026-12-23 |
| D83 | Impayé qualifié : titulaire, auteurs du crédit et responsable du recouvrement distincts ; jamais dette du serveur ; recouvrement au Lot 3 | ✅ | 2026-12-23 |
| D84 | Contributions individuelles au Lot 2 ; mécanismes avancés au Lot 7.10 Pro | ✅ | 2026-12-23 |
| D85 | Accord consigné par un témoin habilité (ligne de matrice dédiée) et retrait sans effet rétroactif | ✅ | 2026-12-23 |
| D86 | Recouvrement total ou partiel, pendant ou hors soirée, rattaché à la créance ; journal hors service, justificatifs ; abandon par le patron ou un associé habilité | ✅ | 2026-12-23 |
| D87 | Plusieurs valideurs désignés, jamais l’auteur ; références contrôlées (doublons, partiels, affectations multiples) ; jamais de confirmation automatique | ✅ | 2026-12-23 |
| D88 | Bouteille ouverte suivie individuellement (emplacement, doses, reste, transferts, écarts) ; formats de service ; tolérance versionnée, 0 ml ; restes repris avant les apports | ✅ | 2026-12-23 |
| D89 | Offerts et internes : plafonds par soirée et par autorisateur ; coût réel et valeur commerciale ; bénéficiaire, autorisateur, motif ; réduction au net vendu | ✅ | 2026-12-23 |
| D90 | Pourboires privés confidentiels ; collectés attribués au bénéficiaire et suivis jusqu’à leur remise | ✅ | 2026-12-23 |
| D91 | Solde client nommé ; rien ne disparaît automatiquement ; monnaie d’un client anonyme parti conservée à restituer, avec référence | ✅ | 2026-12-23 |
| D92 | Reçus : modèles par établissement, démonstration identifiée ; mentions fiscales à valider avant usage officiel | ✅ | 2026-12-23 |
| D93 | Cahier central : corrections selon les droits avant la définitive ; après, approbation du patron ou d’un associé habilité sur demande du gérant principal | ✅ | 2026-12-23 |
| D94 | Fonds de caisse par comptoir, provenance tracée, deux temps ; fonds initial, réapprovisionnement, recettes et restitution distincts | ✅ | 2026-12-23 |
| D95 | Avances de frais : échéance, plafond, justificatifs, restitutions partielles confirmées ; distinctes des avances sur salaire ; aucune retenue automatique (D18) | ✅ | 2026-12-23 |
| D96 | Rapports selon droits, délégations et isolation ; PDF détaillé et synthétique, téléphone et impression | ✅ | 2026-12-23 |
| D97 | Relève exceptionnelle : patron, associé habilité ou remplaçant désigné (mission datée) ; aucune auto-validation ; espèces en transit jusqu’à réception | ✅ | 2026-12-23 |
| D98 | Bouteilles conservées pour un client (payées, gardées à l’établissement) : hors stock commercial, fiche client, numéro de bouteille, volume restant, historique des retraits ; formule Pro proposée | ⏳ | 2026-12-23 |
| D99 | Reprise du stock à la prise en charge : modes A (automatique), B (intelligente, défaut), C (strict) ; réglage patron par établissement, comptoir ou emplacement ; ouverture de soirée ≠ prise en charge du stock ; reprise jamais une entrée ; aucun manquant d’origine incertaine imputé | ✅ | 2026-12-23 |
| D100 | Règles de gestion configurables par le patron (établissement > espace > comptoir > emplacement), valeurs recommandées, versionnées et journalisées ; invariants, sécurité et formule non contournables | ✅ | 2026-12-23 |
| D101 | Fournisseurs et approvisionnements : répertoire, livraison contrôlée, conditionnements, factures et justificatifs, paiements et dettes en Standard (3.15) ; catalogue fournisseur, OCR, bons de commande, consignes, avoirs avancés, analyses, réapprovisionnement, échéanciers en Pro (7.7) ; achat, entrée en stock et paiement distincts | ✅ | 2026-12-23 |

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

## Décisions de l'étape 0.12 (validées le 15/12/2026)

*Point D validé provisoirement, sous réserve des essais sur Android et iPhone réels et de la validation visuelle des interfaces.*

### D41 · Mémos de soirée → consignes de soirée ✅
Le mémo de soirée (`memo.create`, 1 à 280 caractères, append-only, droit `e012.ecrire_un_memo_de_soiree`) est **conservé**. Il deviendra progressivement un **module de consignes de soirée** :
- **Standard** : consignes simples et consignes prioritaires ;
- **Pro** (entitlements, jamais codé en dur) : accusés de lecture, ciblage par équipe, programmation, pièces jointes.

### D42 · Durée hors ligne ✅
- Jusqu'au Lot 1 : **16 h depuis le dernier contact** avec le serveur, réglables par le Super Admin (`offlineMaxHours`, 1 à 48 h).
- Au Lot 1 : règle de D10, **fin de la soirée + 8 h**, les 8 h étant réglables.
- L'expiration ne supprime **jamais** les données en attente : l'appareil passe en lecture seule et envoi (D10, D21).

### D43 · Droits sur les QR ✅
Trois actions distinctes, chacune vérifiée par le serveur (et filtrée sur l'appareil pour l'affichage) :
- **lire** : afficher le contenu d'un QR ;
- **transmettre** : porter la saisie jusqu'au serveur, sans en prendre la responsabilité ;
- **valider** : produire l'effet métier (accepter, confirmer une remise d'argent, constater une remise).

Les droits dépendent du **rôle**, du **type d'opération**, de l'**établissement**, de la **soirée** et du **destinataire**. Un serveur ne peut **jamais valider** une opération destinée à un gérant. La table détaillée par type d'opération est établie au Lot 1, avec les opérations concernées. Acquis de l'étape 0.12, inchangés : signature de l'appareil vérifiée hors ligne puis par le serveur ; enregistrement unique ; saisie « portée » par un autre compte mise de côté (`CARRIED_BY_OTHER`).

### D44 · Effacement local ✅
- Le **contenu** d'une saisie est effacé du téléphone **24 h après sa confirmation définitive** par le serveur (enregistrée en base centrale).
- Une **référence** (identifiant, état, date) est gardée 30 jours : un QR relu ou une copie retrouvée est reconnu comme doublon.
- **Jamais effacées** : les saisies en attente (« Sur ce téléphone », « Envoyée ») et en conflit (« À vérifier »).
- **Téléphone emprunté** : contenu effacé **dès la confirmation**, et copies du flux du club effacées à la fin de la session. Les saisies en attente restent, chiffrées, jusqu'à leur envoi.

## Décisions du lancement du Lot 1 (validées le 15/12/2026)

### D45 · QR signé et code de secours ✅
Remplace la proposition 🟡 du point D.

**QR.** Toute saisie transmise par un collègue est un **QR signé** par la clé de l'appareil d'origine (étape 0.12). Si le contenu est trop dense, il est **découpé en 2 à 4 QR plus gros**, lus l'un après l'autre (« 1/3 », « 2/3 »…). Le QR s'**agrandit en plein écran** d'un geste : fond blanc pur, marge blanche large, luminosité maximale demandée au téléphone quand c'est possible, rien d'autre à l'écran. Il est ainsi lisible dans une salle sombre.

**Code de secours de 8 caractères.** Sous chaque QR s'affiche un code `XXXX-XXXX` (alphabet Crockford de 32 symboles : ni I, ni L, ni O, ni U, donc aucune confusion avec 0 et 1 ; à la saisie, O vaut 0 et I ou L valent 1).
- 7 caractères identifient la saisie (35 bits tirés de l'empreinte SHA-256 de la saisie signée) ; le 8ᵉ est une **clé de contrôle** (Luhn mod 32) qui détecte toute faute sur un caractère et presque toutes les inversions de deux caractères voisins.
- **Pourquoi 8 caractères suffisent.** Le code n'a pas à être unique dans le monde : il est toujours rapproché dans une portée étroite (même appareil d'origine, même soirée, même nature, même montant). Pour 500 saisies d'un même appareil dans une soirée, la probabilité qu'au moins deux codes coïncident est d'environ 500² / 2³⁶ ≈ 4 × 10⁻⁶ (une chance sur 270 000 par soirée et par appareil), avant même la vérification de la nature et du montant. Et une coïncidence ne confirme jamais rien : elle fait passer la saisie « À vérifier ».
- **Le code ne protège rien à lui seul.** Il ne contient aucun secret. La preuve reste la saisie signée, qui ne peut être fabriquée sans la clé privée de l'appareil d'origine. Les 16 caractères de la proposition initiale n'apportaient donc pas de sécurité supplémentaire, seulement plus de fautes de saisie dans le noir.

**Déclaration par code.** Hors ligne, quand ni la caméra ni le réseau ne sont disponibles, le destinataire peut saisir le code et la nature de la saisie. Cela crée une **déclaration** sur son appareil :
- une déclaration n'autorise **jamais à elle seule une opération financière**. Elle n'encaisse rien, ne confirme aucune remise d'argent et ne sort aucun stock ;
- au retour du réseau, elle est rapprochée de la saisie signée d'origine (envoyée par le téléphone de l'émetteur ou par un QR lu plus tard). Si tout concorde, la saisie d'origine est appliquée une seule fois et la déclaration lui est rattachée. Sinon, ou si la saisie d'origine n'arrive pas, le cas passe « À vérifier » chez le gérant.

### D46 · Espaces et tables au Lot 1 ✅
Remplace la proposition 🟡 du point D. Anticipé au Lot 1, avant la première démonstration :
- **espaces configurables** par le gérant principal ou le patron (nom, ordre, actif) ;
- dans chaque espace, des **tables ordinaires et des tables VIP** (repère, capacité, active) ;
- état visible de chaque table : **libre** (aucune facture ouverte) ou **occupée** (au moins une facture ouverte dans la soirée). Une table occupée **continue de recevoir de nouvelles commandes** ;
- **plusieurs factures sur une même table** (une par client ou par groupe), et plusieurs commandes sur chaque facture ;
- **plusieurs serveurs sur une même table** : chaque facture a un **titulaire** ; un deuxième serveur ouvre sa propre facture sur la table occupée. Ajouter une commande à la facture d'un collègue reste soumis aux droits (titulaire de la ligne, D14) ; la reprise d'une facture passe par le transfert de facture existant.

Restent au Lot 2 : réservations, acomptes VIP (D7), prix par espace, plan graphique de la salle, déplacement et fusion de groupes, gestion avancée des espaces.

### D47 · Appareils de la première démonstration ✅
- **Gérant** : principalement un grand écran d'ordinateur (barre latérale, vue liste + détail ; file du comptoir).
- **Serveurs** : leur téléphone personnel (PWA).
- **Gérant principal** : téléphone, pour travailler au comptoir **et** consulter la supervision.
- **Patron** : les deux formats (téléphone et grand écran).

Chaque écran métier du Lot 1 est donc conçu et vérifié dans les deux formats (téléphone 390 px et grand écran 1440 px), sauf la prise de commande, conçue d'abord pour le téléphone.

## Décisions du 16/12/2026 (retours des premiers essais du fondateur)

### D48 · Numéros de téléphone internationaux ✅
Demandé par le fondateur le 16/12/2026. Un seul composant pour tous les formulaires (connexion, activation, invitations, récupération du compte, configuration des établissements) :
- le pays et le numéro national sont **séparés automatiquement** à la frappe, au collage et au remplissage automatique (`+224 600…`, `00224…`, `(+224) 600.00.00.04`, `224600…` sans « + », `011…` depuis l'Amérique du Nord) ;
- un autre indicatif **change le pays** s'il est sans ambiguïté. Pour un indicatif partagé (+1, +7, +44…), le numéro tranche quand il le peut (Toronto → Canada) ; sinon on garde le pays choisi s'il partage l'indicatif, ou bien le pays principal ;
- **formatage progressif** et **validation propres à chaque pays** (plans de numérotation mobile de libphonenumber, données embarquées : tout fonctionne **hors ligne**). Les zéros significatifs sont conservés, seuls les préfixes nationaux de numérotation sont retirés ;
- **enregistrement unique au format E.164** ;
- recherche du pays par **nom** (accents ignorés), **indicatif** ou **code** ; drapeaux en images (Windows n'affiche pas les drapeaux emoji) ; **Guinée par défaut** à la première utilisation, puis le pays du dernier numéro utilisé sur l'appareil.

Les numéros fictifs du Super Admin (`+22469900000x`, hors plan mobile guinéen) deviennent `+22460090000x`.

### D49 · Tarif d'un nouveau carré VIP ✅
Une table VIP peut être créée dans n'importe quel espace (D46). Elle rejoint alors le carré VIP de cet espace, créé au besoin. Or le tarif VIP est porté par chaque carré (S34 : carré VIP > espace > général). Un carré nouveau n'aurait donc aucun prix VIP, et ses tables seraient vendues **au tarif général sans que personne s'en aperçoive**.

**Décision validée :** un nouveau carré VIP reprend par défaut le **tarif VIP en vigueur** dans l'établissement (le plus récent par format). Ce sont de nouvelles lignes de prix, datées et attribuées à l'auteur. Le carré reste **configurable indépendamment** : le gérant principal ou le patron peut ensuite lui fixer un tarif propre dans le catalogue (étape 1.7).

**Alternative :** un tarif VIP unique pour tout l'établissement, quel que soit le carré. C'est plus simple, mais on ne peut plus différencier un carré « rooftop » d'un carré « salle ».

### D50 · Facture partagée avec l'accord du titulaire ✅
Demandé par le fondateur le 16/12/2026 (anticipation de S66, prévue au Lot 2). Complète D46.
- Un deuxième serveur **demande** au titulaire d'une facture l'autorisation d'y ajouter des consommations. Rien n'est ajouté avant la réponse : **le silence ne suffit pas** (matrice S66).
- **Seul le titulaire répond.** Ni le gérant, ni le patron, ni le demandeur ne peuvent répondre à sa place.
- **Accord** : le demandeur commande sur cette facture, à n'importe quel comptoir. Le titulaire reste le même ; **seul le titulaire encaisse** la facture.
- **Refus** : il porte un motif. Le demandeur ouvre **sa propre facture**, sur la même table.
- **Traçabilité** : chaque commande garde son serveur. La demande garde son auteur et son heure, la réponse garde son auteur, son heure et son motif. La facture affiche « Par … » sur chaque ligne dès que plusieurs serveurs y ont commandé.
- Une demande ouverte ou accordée par serveur et par facture ; une demande traitée n'est jamais effacée.

Restent au Lot 2 : la consignation hors ligne de l'accord par le gérant (S66), le retrait d'un accord, le partage des performances (S67).

### D51 · QR compact et code de secours lié à la saisie ✅
Demandé par le fondateur le 16/12/2026 : « réduire les commandes courantes à un seul QR signé sans compromettre les garanties de sécurité ». Précise D45.

**QR `NX2:`.** Même saisie, même signature, écriture plus courte :
- l'enveloppe est écrite en JSON canonique ; chaque identifiant (UUID) devient 16 octets ;
- le tout est compressé (deflate, dictionnaire des clés usuelles) ;
- la signature ECDSA reste en binaire brut (64 octets) ;
- les octets sont écrits en Base45 (RFC 9285), que le QR code en **mode alphanumérique**, plus dense que le mode octet.

Mesures (correction L) :

| Commande | Avant (NX1) | Après (NX2) |
|---|---|---|
| 1 ligne | 3 QR (version 25) | **1 QR (version 12)** |
| 3 lignes | 3 QR (version 28) | **1 QR (version 13)** |
| 5 lignes | 4 QR (version 31) | **1 QR (version 15)** |
| 8 lignes | 4 QR (version 35) | **1 QR (version 16)** |
| 12 lignes | 4 QR | 2 QR (version 18) |
| 20 lignes | 4 QR | 2 QR (version 22) |

Le seuil de découpage garde la **même densité** qu'avant : le découpage devient exceptionnel (au-delà d'environ 10 lignes).

**Garanties inchangées.** La signature est vérifiée sur l'enveloppe **reconstruite** ; elle ne peut être fabriquée sans la clé privée de l'appareil d'origine. Le codage vérifie lui-même que la relecture redonne exactement la même saisie, sinon il écrit l'ancien format `NX1:`, qui reste lu.

**Code de secours.** Il est calculé sur l'**identité de la saisie** (club + UUIDv7 permanent, D12) et non plus sur le texte du QR. Ainsi :
- le code est le même quel que soit le format du QR ;
- le **serveur le recalcule** et l'enregistre avec chaque saisie, ce qui permet le rapprochement ;
- la probabilité de collision et la clé de contrôle de D45 sont inchangées.

**Déclaration par code (fin de D45).** Le destinataire saisit le code, la nature (commande, encaissement, remise d'argent, autre) et, s'il le connaît, le montant annoncé. La déclaration :
- n'a **aucun effet** financier ni de stock ;
- est **rapprochée** (affichée « Confirmé ») dès que la saisie signée d'origine arrive, avant ou après elle ;
- passe **« À vérifier »** en cas d'écart (nature, montant, soirée). À la fin du service, une déclaration dont la saisie d'origine n'est jamais arrivée passe aussi « À vérifier ». Si cette saisie arrive en retard, la déclaration est rapprochée à son arrivée.

Pour la déclarer, il faut seulement pouvoir synchroniser ses opérations (S39, tous les rôles), puisqu'elle n'autorise rien.

**Validé par le fondateur :** le code de secours est calculé sur l'identité de la saisie (identifiant permanent, D12). Aucune déclaration par code ne provoque de mouvement financier ou de stock avant rapprochement et validation de l'opération d'origine.


## Décisions du 21/12/2026 (étape 1.7, configuration minimale)

### D52 · Ce qui est figé dans la configuration, et l'abonnement d'un nouveau club ✅
Validé par le fondateur le 21/12/2026, avec une précision : « Chaque établissement possède son propre abonnement, dont le statut et la durée doivent rester configurables par le Super Admin. »

**Rien n'est supprimé.** Comptoir, magasin, frigo, produit et format se **désactivent**. Restent actifs :
- un comptoir dont la caisse est ouverte ;
- un emplacement qui contient du stock.

**Figé après la création.** Ce qui détermine les sorties de stock ne se modifie pas :
- l'unité de stock et le volume d'un produit ;
- le produit et le nombre d'unités sorties d'un format ;
- le type d'un emplacement et son comptoir.

Pour changer l'un d'eux, on désactive l'élément et on en crée un nouveau. Le nom, la catégorie et le libellé restent modifiables. Un nouveau prix est une nouvelle écriture (S34) ; les lignes déjà commandées gardent leur prix figé (CFG-05).

**Vente à l'unité seulement au Lot 1.** La vente au verre ou à la dose (S21) arrive au Lot 3.

**Droits.**
- Comptoirs et emplacements : S10.
- Produits et formats : S21.
- Pour ces deux droits, le patron a « Oui » et le gérant principal « Sur accord ».

**Création d'un club (S80).** Le Super Admin crée l'établissement :
- statut « en préparation » ;
- formule choisie, phase d'abonnement **active** ;
- un coffre ;
- une invitation personnelle du patron ;
- une trace dans le journal de la plateforme, avec son motif.

L'essai gratuit, la grâce et leurs durées paramétrées (D2, D23) arrivent avec le module plateforme (Lot 5). Le premier lancement autorisé par le patron (S80) arrive avec la reprise des soldes initiaux.

**Précision du fondateur (21/12), mise en œuvre.** Chaque établissement a son propre abonnement. Le Super Admin (ou le profil facturation) règle depuis la liste des établissements :
- la **phase** : essai, actif, grâce, lecture seule, archivé ;
- l'**échéance** (facultative).

Chaque changement est tracé avec son motif. Une soirée ouverte n'est jamais interrompue (D22). Les effets automatiques de chaque phase (D2, D23) restent au Lot 5.

### D53 · Réactiver un employé désactivé ✅
Validée par le fondateur, avec ses précisions.

- **Nouvelle invitation obligatoire** : la réactivation n'est effective qu'à son acceptation. Une seule invitation de réactivation vivante par fiche (index unique) ; une nouvelle tentative révoque la précédente.
- **Même fiche** : identifiant, historique complet, dettes, avances, écarts de caisse et opérations financières conservés. Pas de nouvelle ligne membre, donc **aucune double facturation**.
- **Rôle choisi explicitement** à chaque réactivation (un ancien gérant peut revenir serveur) ; **motif obligatoire**.
- Rien ne revient automatiquement : permissions personnalisées (closes à la désactivation), missions, affectations. Les anciennes sessions restent révoquées.
- **Numéro changé** : seul le patron (ou l'associé) peut envoyer l'invitation à un nouveau numéro, qui ne doit appartenir à aucun autre membre ; à l'acceptation, la fiche est rattachée au nouveau compte (journal `member.account_changed`).
- **Journal** : désactivation, invitation de réactivation et réactivation, avec auteur, date et motif.
- **Anti-doublon** : inviter le numéro d'un ancien employé désactivé est refusé (`FORMER_MEMBER`) et l'interface propose « Réactiver sa fiche » ; une invitation ordinaire acceptée par un ancien employé est refusée de même.


### D54 · Fin d'une soirée encore ouverte, pour la durée hors ligne (D42) ✅ (modifiée le 21/12/2026)
**Validation du fondateur (fait foi)** :
- heure de fin prévue **configurable par établissement**, **06 h par défaut** ; heure différente possible **pour une soirée particulière** ;
- échéance hors ligne = fin prévue + **8 h de tolérance (D10)** ; **prolongée** quand le serveur central confirme que la soirée continue ;
- **aucune fermeture automatique** d'une soirée active ; à expiration de l'autorisation hors ligne : **lecture seule**, sans perdre les saisies ;
- fuseau horaire de l'établissement ; distinguer clairement la **clôture métier** de la soirée et l'**expiration de l'autorisation hors ligne**.
*Mise en œuvre* : réglage versionné `night_planned_end` (club.club_setting, opération `club.planned_end`, droit D46) ; `night.planned_end_at` fixé à l'ouverture, modifiable par `night.planned_end` (droit d'ouvrir la soirée). Une heure avant midi tombe le lendemain de la date métier.

Texte d'origine de la proposition :

D42 fixe l'échéance hors ligne à « fin de la soirée + 8 h ». Une soirée ouverte n'a pas d'heure de fin connue. On retient :
- **soirée en cours** : fin prévue = **06 h le lendemain de sa date métier** (l'heure limite qui sert déjà à la date métier). Si la soirée se prolonge au-delà, l'échéance part de l'heure du contact : une soirée n'est jamais interrompue (D22) ;
- **service terminé** : fin = heure de fin de service ;
- **pas de soirée**, ou échéance déjà passée : dernier contact + 16 h (`offlineMaxHours`).
L'échéance est recalculée à chaque contact avec le serveur. Les 8 h (`offlineAfterNightHours`, 1 à 24 h) et les 16 h sont des paramètres versionnés du Super Admin. Au-delà : lecture seule et envoi, rien n'est supprimé (D21).

### D55 à D62 · Issues de l'analyse Nuit Indigo (D54–D62 ✅ le 21/12/2026)
Propositions, à valider par le fondateur. Détail, motifs et risques : [09_Analyse_Nuit_Indigo.md](09_Analyse_Nuit_Indigo.md) §7.
- **D55** ✅ (appliquée à la demande du fondateur, 21/12/2026 : écrans d’accès et jetons, voir [10_Acces_Nuit_Indigo.md](10_Acces_Nuit_Indigo.md)) : Nuit Indigo (12 planches + 20 écrans d’accès) remplace G2/G3 (D5). Hibou D6 et Manrope conservés. Couleurs : violet pour agir, or pour le VIP, menthe avec libellé pour confirmé, ambre pour en attente. Photo du compte ou initiales ; ni marque réelle ni portrait réaliste.
- **D56** : opération atomique `line.serve` (acceptation, réservation, sortie au coût figé, journal) avec un seul UUIDv7 et réservée au gérant du comptoir. Stock insuffisant → refus entier, avec les propositions « Accepter uniquement » ou « Remettre partiellement ». « Encaisser et remettre » d'une facture = deux opérations distinctes dans un même envoi.
- **D57** : mode Rush par appareil, manuel ; suggestion au-delà de N commandes en attente (paramètre du club, 8 par défaut). Il ne change que la présentation.
- **D58** : annulation après remise. Perte par défaut. Retour au stock seulement pour un article intact et fermé, sur contrôle explicite du gérant qui a accepté la ligne, avec motif. Le remboursement est une sortie de caisse distincte.
- **D59** : chaque espace a un comptoir par défaut. Le serveur peut le changer avant l'envoi et ne choisit jamais de gérant.
- **D60** : favoris du comptoir = les 8 articles les plus vendus de la soirée précédente, épinglables par le gérant principal.
- **D61** : classement et ventes d'un serveur = ventes remises attribuées au titulaire de la commande, annulations déduites, pourboires exclus et sans tenir compte de qui encaisse. « Vs soirée précédente » = dernière soirée clôturée du même jour de la semaine, à la même heure écoulée depuis l'ouverture.
- **D62** : « Suspendu » affiche la phase D4 de consultation et d'export ; aucun nouvel état d'abonnement.

#### Précisions du fondateur (21/12/2026), qui priment sur les propositions ci-dessus
- **D56** : stock insuffisant (ex. 12 demandées, 8 disponibles) → quantités disponibles affichées tout de suite ; choix : accepter et remettre les 8, accepter et réserver les 8, modifier la quantité, refuser la commande ou les lignes. Les 4 restantes ne sont jamais réservées fictivement : elles sont **refusées explicitement avec un motif** renvoyé au serveur (quantité refusée portée par la ligne). Action atomique (`line.serve`), tracée, protégée contre le double clic.
  - *Précision du fondateur (21/12/2026)* : distinguer la **rupture** de la **remise volontairement progressive**. 12 commandées / 8 disponibles → remettre les 8, traiter explicitement les 4 manquantes ; 12 / 12 disponibles / 6 récupérées → les 6 autres **restent réservées** ; 12 / 12 / 12 → accepter et remettre en un geste. Des quantités non récupérées ne sont **jamais** considérées automatiquement comme refusées.
- **D57** : bascule en un geste ; décor réduit, boutons agrandis, vente directe immédiate, commandes par ancienneté, serveurs identifiés d’un coup d’œil, alertes visuelles fortes (salle bruyante). Aucune protection métier levée.
- **D58** : le gérant précise obligatoirement le devenir du produit : intact récupéré → retour en stock après contrôle ; ouvert → perte ou bouteille entamée ; cassé → casse ; consommé → consommation à justifier ; offert avec autorisation → consommation offerte ; non récupéré → perte à examiner. Aucune responsabilité financière personnelle automatique. Si la commande est payée : parcours de remboursement.
  - Mise en œuvre (Lot 2, précisée le 2026-12-21) :
    - **Devenirs distincts dans le registre et le rapport de clôture** : intact → stock libre ; entamée exploitable → « bouteille ouverte » du comptoir avec le volume restant mesuré en ml (une bouteille entière, valorisation et doses suivantes selon S21, Lot 3) ; ouvert perdu → perte « ouvert » ; cassé → perte « casse » ; consommé → reste sorti, écart à examiner ; offert → reste sorti, valeur en « offert » sur autorisation nominative S22 ; non récupéré → stock inexpliqué, écart à examiner. Jamais imputé à une personne.
    - **Jamais de seconde sortie** : le produit remis n'est déplacé que depuis le compte « sorti » ; consommé et offert ne bougent pas le stock.
    - **Contrôle physique** (intact, entamée) : gérant d'origine, ou sa **relève** au comptoir (poste successeur après la fin du sien, S12) ; la relève valide aussi l'annulation. Le remplaçant officiel (mission) valide sans contrôle physique.
    - **Argent** : le dépassement du nouveau dû est d'abord une **créance annulée** (écriture inverse sur le crédit client, accord S25 nominatif, historique append-only, aucun faux paiement), puis un **remboursement réparti par paiement d'origine** et par son moyen (espèces : caisse de celui qui valide sur ce comptoir ; Mobile Money, carte, banque : même compte), jamais au-delà de l'encaissé de chaque paiement sur la ligne (contrôle serveur et base). Un paiement déclaré non vérifié bloque l'annulation jusqu'à sa vérification.
    - Conséquences physiques et financières affichées avant la confirmation.
- **D59** : comptoir par défaut configurable par espace ; le serveur peut choisir un autre comptoir autorisé (rupture, fermeture, affluence) ; le comptoir réellement utilisé répond de ses mouvements.
- **D60** : favoris configurés du comptoir + produits fréquents calculés sur les ventes réelles ; réorganisables ; ruptures visibles ; favoris personnels des serveurs.
  - *Validation du fondateur (21/12/2026)* : le patron et le gérant principal administrent les favoris de tous les comptoirs ; le gérant qui tient un comptoir personnalise ceux de son comptoir ; chaque serveur garde ses favoris ; « Fréquents » = 8 articles les plus remis sur 30 jours, par comptoir, nets des annulations et retours ; dernier comptoir mémorisé par utilisateur, appareil et établissement. Ordre de priorité validé.
  - *Mise en œuvre (2.0)* : comptoir proposé = choix fait sur l'écran > comptoir par défaut de l'espace > dernier choix du téléphone > premier comptoir ouvert. Favoris du comptoir définis par qui configure la salle (droit D46 : gérant principal, patron) ; favoris personnels écrits par leur seul titulaire. « Fréquents » = 8 articles les plus remis à ce comptoir sur 30 jours (suggestion, jamais imposée). Chaque modification écrit une nouvelle version complète (historique conservé).
- **D61** : montant net des ventes remises (après annulations, remboursements, remises commerciales) ; hors pourboires, offerts et annulées. Indicateurs : meilleur vendeur, commandes servies, quantités, panier moyen, progression, objectifs. Vente attribuée à son auteur, partage des performances des factures collaboratives respecté. Comparaisons : soirée précédente, même jour de la semaine précédente, période personnalisée, à durée de service équivalente.
- **D62** : consultation et export 90 jours, nouvelles opérations bloquées selon les règles d’expiration, renouvellement possible, données conservées, saisies hors ligne déjà faites protégées, formule figée pendant une soirée ouverte (D22).

### D63 à D65 · Écrans d’accès (A1–A3 de 10_Acces_Nuit_Indigo.md) ✅
- **D63** : « Abonnement expiré » (phase D62) et « Accès refusé », avec des actions selon le rôle (renouvellement réservé au patron ; les autres contactent le responsable).
- **D64** : maintenance programmée par le Super Admin : motif, message affiché, début et fin prévue, journalisée. Les appareils l’affichent comme « Maintenance », jamais comme une perte de réseau ; les saisies restent sur le téléphone.
- **D65** : écran de connexion hors ligne : dernière synchronisation, saisies en attente, état du réseau. Sur un téléphone emprunté, rien sur les données d’un autre utilisateur.

### D66 · Bibliothèque centrale de produits ✅
*Validée le 22/12/2026.*
- Une **bibliothèque centrale** de produits (nom, catégorie, format, contenance, illustration) est administrée par le **Super Admin** (schéma `plateforme`).
- Chaque établissement **l'adopte et la personnalise** (nom affiché, photo, catégorie, masquage) sans jamais modifier la fiche centrale ; il crée aussi ses **produits locaux**, absents de la bibliothèque.
- **Prix, coûts et stocks restent propres à chaque établissement** (jamais partagés, jamais hérités).
- **Photos personnalisées** : prises au téléphone ou depuis un fichier, recadrées et **compressées sur l'appareil** (WebP, 60 Ko au plus), stockées par établissement, **mises en cache hors ligne** avec le catalogue.
- **Illustrations par défaut** : celles de la bibliothèque centrale ; à défaut, vignette typographique (initiales, teinte par catégorie). Jamais d'image de marque inventée.
- Application par défaut (ajustable par la délégation des droits) : le patron et le gérant principal gèrent les photos et la personnalisation.

### D67 · Import groupé à la création de l'établissement ✅ (fonctionnalité future)
*Validée le 22/12/2026, pour faciliter la commercialisation.* À la création du club, le patron sélectionne plusieurs boissons existantes de la bibliothèque centrale (D66) et les importe en une seule opération ; il fixe ensuite ses prix et ses stocks.


### D68 · Enrichissement du catalogue (D66, D67) ✅
*Validée le 22/12/2026 par le fondateur ; mise en œuvre et précisions ci-dessous.*
- **Fiches centrales** : marque, catégorie, contenance, conditionnement, format proposé, codes-barres (EAN/UPC, 8 à 14 chiffres), illustration. Une première bibliothèque adaptée au marché guinéen est fournie **sans photo ni code-barres** : aucune photo de marque ni aucun code n'est inventé. Les photos réelles et les codes-barres viendront de **sources autorisées** (licence enregistrée) ou des fichiers fournis par le fondateur.
- **Recherche, sélection multiple, import en masse** et **prix saisis juste après** (si l'on détient le droit des prix S34). **Doublons** : une fiche déjà adoptée ou un produit local de même nom est signalé ; on peut **lier** le produit local à la fiche, sans rien recréer.
- **Mises à jour centrales** : un champ modifié localement (nom, catégorie) est **personnalisé** et n'est jamais écrasé ; les autres champs sont proposés à la mise à jour, appliquée par un humain. L'illustration par défaut suit la fiche centrale tant que le club n'a pas sa propre photo.
- **Photos** : prise de vue, galerie, suggestion ou illustration par défaut. Recompression sur l'appareil (WebP ≤ 60 Ko), qui retire les métadonnées ; une image qui en contient (EXIF, XMP) est refusée par le serveur. Les photos partent **après** les opérations métier, en lots séparés : elles ne retardent jamais une vente.
- **Suggestions de photos et code-barres** : d'abord la bibliothèque centrale ; ensuite, seulement si le Super Admin a activé une source externe (liste blanche d'hôtes, licence), et toujours avec **confirmation humaine**. Rien n'est appliqué automatiquement.
- **Proposition au catalogue central** : volontaire ; elle ne contient **jamais** de prix, de coût, de stock ni de vente. Le Super Admin l'accepte (fiche créée) ou la refuse, avec un motif.
- **Aucun partage automatique** d'informations commerciales entre établissements.
- **Droits** (supplément à la matrice) : gérer le catalogue (patron, gérant principal ; gérant **sur délégation explicite**) ; proposer une photo (patron, gérant principal, gérant ; la photo d'un gérant attend la validation d'un gestionnaire du catalogue) ; proposer au catalogue central (patron, gérant principal ; gérant sur délégation). Les prix restent régis par S34.
- **Formules** (conseil du fondateur, réglage du Super Admin via les entitlements) : bibliothèque préremplie et import multiple dans toutes les formules ; recherche par code-barres et suggestions de photos externes en **Pro**.
- **Compléments du 22/12/2026** :
  - Import en masse par le Super Admin (CSV ou Excel lu sur l'appareil), avec prévisualisation, détection des doublons (même code-barres, ou même nom et contenance, dans le fichier comme dans la bibliothèque) et rapport d'erreurs par ligne. Une fiche existante n'est jamais écrasée : on lui ajoute seulement les codes-barres et les pays manquants.
  - Listes « sans photo » et « sans code-barres » pour le Super Admin.
  - La photo propre d'un établissement est conservée lors des mises à jour centrales.
  - Étude des sources : [docs/catalogue/D68_catalogue_et_sources.md](catalogue/D68_catalogue_et_sources.md). Open Food Facts sert seulement à préremplir, avec confirmation humaine (licences ODbL et CC BY-SA), sans importation massive.
- **Démonstration** : Le Baobab en Standard (entrée libre), Prestige en Pro (plusieurs comptoirs, carrés VIP), Horizon en Pro (entrée payante, forte affluence).
  - Les fixtures de test gardent Prestige en Standard, pour continuer à vérifier la règle D6.
  - Le code-barres de démonstration (`2000000000015`) est un code à circulation restreinte : il ne désigne aucun produit réel.

### D69 · Catalogues par pays ✅
*Demandée par le fondateur le 22/12/2026.*
- Chaque établissement porte son pays (code ISO, Guinée par défaut), et chaque fiche centrale la liste des pays où elle est proposée.
- Un établissement ne voit, ne trouve par code-barres et n'adopte que les fiches de son pays. Le Super Admin filtre et importe par pays.
- **Hors périmètre** (décisions à prendre avant l'ouverture d'un deuxième pays) : la devise (le franc CFA pour le Sénégal, la Côte d'Ivoire et le Mali), le fuseau horaire, les tarifs des formules par pays, ainsi que la langue et les moyens de paiement locaux. Aujourd'hui, l'établissement reste contraint au GNF et à Africa/Conakry.

### D70 · Catégories officielles du catalogue ✅
*Demandée par le fondateur le 22/12/2026, avec la validation provisoire de D69 et du catalogue de départ (produits à vérifier sur le terrain).*
- Catégories officielles, dans cet ordre : **Eaux, Softs, Jus, Énergisants, Bières, Vins, Champagnes, Spiritueux, Liqueurs**. Les 42 fiches de départ sont reclassées (migration 0033 ; version de chaque fiche augmentée, les personnalisations locales restent prioritaires).
- Classement : Malta Guinness en **Softs** et Baileys en **Liqueurs** (confirmés par le fondateur le 22/12/2026) ; Martini selon le produit exact (D73) ; Ricard en **Spiritueux**.
- Le Super Admin ajoute, ordonne et met en sommeil des catégories (jamais supprimées, chaque changement journalisé). La catégorie d'une fiche reste un texte libre suggéré par cette liste : un établissement garde ses catégories personnalisées.

### D71 · Configuration par pays ✅ (préparation)
*Demandée par le fondateur le 22/12/2026.*
- Chaque pays porte une configuration **versionnée et motivée** (append-only) : devise (code ISO, libellé, décimales), langue et format monétaire, fuseau horaire par défaut, grille de tarifs par rôle et par formule (D1, en entiers de la devise ; vide = indisponible ; aucune ligne = à définir). Le catalogue par pays reste celui de D69.
- **Guinée** ouverte (GNF, « FG », fr-GN, Africa/Conakry, grille D1). Sénégal, Côte d'Ivoire et Mali préparés **non ouverts** (XOF, « F CFA », tarifs à définir). Un établissement ne peut être créé que dans un pays ouvert (contrôle en base).
- Chaque établissement **garde sa configuration** (devise et fuseau portés par l'établissement, encore contraints au GNF et à Africa/Conakry) et son historique : une nouvelle version d'un pays ne modifie aucun établissement existant.
- Hors périmètre, décisions du fondateur avant l'ouverture d'un deuxième pays : ouverture effective (aucune route ne l'active), facturation selon la grille, migration d'un établissement d'une devise à une autre, langue et moyens de paiement locaux.


### D72 · Indicateurs d'argent distincts et rapprochement indépendant ✅
*Correction P0 demandée par le fondateur le 22/12/2026 (75 275 000 FG de « reste client » pour 3 894 000 FG de ventes).*
- Cause : le « reste client » comptait les lignes **acceptées non remises** (réservées) comme des créances. Une commande de 40 Moët acceptée au Bar 3 (72 M FG) apparaissait comme un reste dû alors qu'aucune bouteille n'était servie. Le registre, lui, était juste.
- Désormais, partout (synthèse, comptoir, facture), on distingue :
  - **Ventes servies** (registre, boissons remises) ;
  - **Reste à encaisser** (sur le servi seulement) ;
  - **Accepté, pas encore remis** (réservé, prévisionnel) ;
  - **En attente du comptoir** ;
  - **Total prévisionnel** ;
  - **Encaissé**, **argent détenu par les serveurs**, **en transit** (remis, pas encore compté, jamais inclus dans le détenu) et **écarts**.
- Le calcul se fait dans `packages/domain` (`moneyPosition`). Le paiement est imputé d'abord au servi. On contrôle aussi « ventes du registre = servi recalculé depuis les lignes » : un écart s'affiche en erreur.
- `pnpm demo:rapprochement` refait un rapprochement indépendant en SQL brut, par comptoir et par établissement, à partir des écritures sources. Il vérifie les ventes contre le servi, les paiements contre les lignes, les espèces contre caisse + serveurs + transit + écarts, et l'équilibre de chaque écriture. Il échoue au premier écart.

### D73 · Sous-catégories facultatives et configurables ✅
*Validée par le fondateur le 22/12/2026.*
- Les **neuf catégories principales** actuelles restent inchangées (D70).
- Le Super Admin crée, renomme, ordonne, met en sommeil et réactive des **sous-catégories** par catégorie. Une sous-catégorie n'est jamais supprimée : elle est mise en sommeil, et l'historique est conservé.
- Une sous-catégorie est **facultative** sur une fiche centrale comme sur un produit du club. À l'adoption, elle suit la catégorie. Une mise à jour centrale ne remplace pas une catégorie personnalisée par le club.
- Classement : Malta Guinness → **Softs** ; Baileys → **Liqueurs / Crème** ; Martini Bianco → **Vins / Vermouth** ; Martini mousseux → **Vins / Mousseux**. Un mousseux ne va jamais en Champagnes.
- Usage : recherche (bibliothèque, catalogue, vente directe), filtres (bibliothèque, réglages) et rapports (ventes servies par catégorie puis sous-catégorie, en supervision).
- La prise de commande garde les seules catégories principales et rien n'y est chargé en plus : la commande reste aussi rapide.

### D74 · Relève au comptoir (S12, planche 09) ✅ (validée avec ajustements le 23/12/2026)
*Application de S12, des invariants 12 et 13 et de D6 ; même règle que la remise d'argent.*
- **Qui fait la relève** : le titulaire, ou un gérant principal ou un patron s'il fait une relève forcée. La relève forcée exige un **motif** et reste journalisée. L'entrant est un gérant ou un gérant principal qui ne tient pas déjà un comptoir.
- **Premier comptage** : le sortant compte sa caisse à l'aveugle. Un écart est à son nom.
- **Transit** : l'argent compté passe en transit, **au nom du sortant**, jusqu'à ce que l'entrant le recompte et confirme. Un nouvel écart est alors « à examiner », au nom du sortant. Les deux comptages restent distincts et ne sont jamais corrigés en silence.
- **Ce qui reste en place** : les factures, les lignes réservées et les montants dus restent au comptoir. L'entrant remet ce que le sortant avait accepté. Les décisions, les remises et les paiements passés gardent leur auteur.
- **Saisie tardive** : une saisie faite hors ligne par le sortant avant la relève, et reçue après, est appliquée à son heure réelle et en son nom. Son argent reste dans l'**ancien tiroir**, jamais dans la caisse de l'entrant. La clôture le signale (« arrivés après comptage · à remettre »).
- **Ce qui ne change pas** : une relève ne change ni les prix figés ni le vendeur, et n'efface ni dette ni écart.
- **Factures d'un serveur sortant** (S13) : un gérant les confie à un collègue, facture par facture, avec un motif. Le reste dû suit la facture. L'argent déjà encaissé reste chez le serveur qui l'a reçu, et les statistiques gardent le vendeur réel.

- **Ajustements validés (23/12/2026)** :
  - **Double comptage indépendant** : sortant et entrant comptent chacun sans voir l'attendu ni le comptage de l'autre ; les résultats s'affichent après les deux validations. Trois écarts distincts : **initial** (sortant − attendu), **entre les deux comptages** (entrant − sortant), **global** (entrant − attendu). La caisse de l'entrant démarre au montant **réellement reçu et confirmé**. Aucune dette personnelle automatique.
  - **Examen d'un écart** (`variance.review`) : **contestation** (personne concernée ou gérant), **recomptage** journalisé par le titulaire de la caisse qui a reçu (la différence est inscrite au registre, rien n'est effacé), **arbitrage** nommé par le gérant principal ou le patron, jamais sur son propre écart (décision : erreur de comptage, perte acceptée, suivi avec la personne).
  - **Stock transmis** : contrôle facultatif dans la relève (compté à l'aveugle, réservées comprises ; endommagé mis à part en quarantaine de stock ; justification). Écarts positifs ou négatifs « à examiner » ; mouvements antérieurs à leurs auteurs réels.
  - **Approvisionnement** réglé par le patron, par établissement (`club.storeroom_mode`) : **double contrôle** par défaut (celui qui sort et celui qui réceptionne sont deux personnes) ou **simple** (le gérant affecté prend lui-même au magasin et confirme). Chaque mouvement est journalisé ; une même sortie n'est jamais appliquée deux fois.
  - **Clôture** : chaque anomalie affichée mène à son action de résolution.
- **Exemple chiffré (test `lot2-d74`)** : attendu 60 000, sortant 55 000, entrant 52 000 → écart initial −5 000, entre comptages −3 000, global −8 000 ; caisse de l'entrant 52 000 ; recomptage à 54 000 → +2 000 inscrit, caisse 54 000 ; arbitrage « erreur de comptage » par le gérant principal ; dette du personnel 0.

### D75 · Écart non arbitré et clôture définitive ✅ (validée avec ajustements le 23/12/2026)
- La clôture définitive est **permise** avec des écarts non arbitrés : ils restent au nom de leur titulaire, visibles et arbitrables après le verrouillage. **Aucune retenue automatique** (D18).
- **Dossier de suivi** (`club.variance_assignment`, inaltérable) : à la définitive, chaque écart non arbitré est confié à qui verrouille (responsable du traitement). Le patron, ou un gérant principal habilité (s41), peut le confier (`variance.assign`, motif facultatif) à une personne qui peut arbitrer (patron, associé, gérant principal). La dernière affectation fait foi ; l'historique reste complet. Statut : « À examiner » jusqu'à l'arbitrage (D74).
- **Notification** : le badge et la liste « À traiter » (D82) signalent aux personnes autorisées les soirées qui gardent un écart, avec le nombre d'écarts qui leur sont confiés.
- Tests : `lot2-finalisation` (affectation à la définitive, réaffectation refusée à un gérant et vers un serveur, arbitrage après verrouillage, dette du personnel 0).

### D76 · Traitement de la quarantaine ✅ (validée avec ajustements le 23/12/2026)
Une saisie hors ligne mise en quarantaine reste au journal, avec son auteur. Le gérant principal (s41) la traite depuis l'écran de clôture, y compris après la définitive. Toute décision est **autorisée, motivée, nommée, journalisée** et protégée contre les doublons :
- **refus motivé** : aucun mouvement ;
- **rejeu**, quand la cause du blocage est levée (par exemple un accord arrivé après la commande, D85) : droits, états et montants revérifiés à l'heure de la saisie, au nom de son auteur ;
- **régularisation** d'une saisie légitime reçue après la clôture définitive, pour un fait déjà accompli : argent reçu, paiement confirmé, boisson remise ou servie, vente directe, dépense, crédit accordé et **remise d'argent réellement faite** ;
  - la saisie est rejouée au nom et à l'heure de son auteur ;
  - **transfert** (remise à une caisse, dépôt au coffre) : il ne peut plus rester en transit sur une soirée verrouillée. La personne qui régularise compte et confirme la réception (montant compté obligatoire). Elle n'est jamais l'émetteur. Un écart entre « À examiner » et au dossier de suivi (D75) ;
  - une commande ou une ouverture de caisse reste non régularisable : elle ouvrirait un état à suivre ;
  - le **rapport définitif initial n'est jamais réécrit** : un rapport complémentaire versionné le cite (empreinte), avec la saisie, l'auteur, le décideur, le motif et la réception comptée.
- **Doublons** : une saisie de même auteur, de même type et de même contenu déjà appliquée sur la soirée est signalée « Doublon possible » ; la régularisation exige une vérification explicite. Une saisie déjà traitée ne l'est jamais deux fois (ALREADY_DONE).
- La décision nommée remplace le second contrôle « à la réception » des saisies anciennes (RIGHTS_CHANGED) ; le contrôle à l'heure de saisie demeure.

Tests : `lot2-after-close`, `lot2-s66` (rejeu), `lot2-finalisation` (dépôt au coffre reçu après la définitive : montant compté exigé, patron refusé, écart −500 à examiner et confié, rapport initial unique). Scénario lot2e C-05 à C-07.

### D77 · Espèces tardives et clôture définitive ✅ (validée le 23/12/2026)
- Espèces tardives : saisie capturée avant la clôture d'un tiroir et reçue après elle. L'argent reste dans l'ancien tiroir, au nom de son titulaire (D74).
- La **clôture provisoire** reste permise. La **définitive est bloquée** (blocage `late_cash`) tant que cet argent n'est ni remis et confirmé, ni déposé au coffre et confirmé.
- Remise possible :
  - à une **caisse ouverte** (`cash_handover`, `fromShiftId`), confirmée par son titulaire ;
  - ou **au coffre**, par l'ancien titulaire. Le gérant principal ou le patron (s23) compte et confirme la réception. L'émetteur ne confirme jamais sa propre remise.
- Tests : `lot2-finalisation`.

### D78 · Caisse provisoire (S32) ✅ (validée le 23/12/2026)
- Mission temporaire explicite (`provisional_till`), distincte de l'ouverture et **limitée au comptoir** qu'elle nomme : pas de caisse provisoire, de vente ni d'encaissement ailleurs.
- Gestes couverts : accepter et remettre, vendre directement, encaisser, confirmer les dépôts, compter et clôturer sa caisse, compter le stock transmis à la relève.
- Interdits : arbitrage, clôture de la soirée, autorisations financières exceptionnelles (crédit, offert, dérogation), confirmation de ses propres remises.
- Les droits temporaires **expirent à la reprise** par un gérant (recomptage à l'aveugle) ; les ventes restent à leur auteur.
- Tests : `lot2-s32`.

### D79 · Relève à l'aveugle et entrant absent ✅ (validée le 23/12/2026)
- Double comptage à l'aveugle **pour tous les rôles**, supervision comprise, jusqu'aux deux validations (D74).
- **Entrant absent** (`shift.handover_reroute`, migration 0041) : tant que l'entrant n'a ni recompté ni agi, le gérant principal ou le patron (s12, relève forcée), motif obligatoire, confie la caisse à un autre gérant, qui n'est ni le sortant ni l'absent ;
  - le poste inutilisé de l'absent est clos à zéro ;
  - l'argent compté par le sortant **reste en transit à son nom** ;
  - le transfert initial passe « Reporté » (`rerouted`) et un nouveau transfert attend le recomptage à l'aveugle du nouvel entrant ;
  - rien n'est effacé : le journal des relèves affiche « Entrant absent » ;
  - le sortant ne décide pas lui-même de ce report.
- Tests : `lot2-finalisation`.

### D80 · Ligne arrivée après la fermeture de la caisse de son comptoir ✅ (validée le 23/12/2026)
- Non servie : le gérant principal (s41) la **refuse avec motif**, sans mouvement.
- **Réellement remise** : le gérant principal **constate la remise** (`line.serve` avec `observedReason`), quantité remise seulement. Le stock sort du rayon du comptoir ; un manque devient un écart de stock à examiner. Le reste dû suit la facture : encaissement, ou impayé qualifié (D83).
- Réservé après la fin de service, quand plus personne ne tient la caisse.
- Tests : `lot2-finalisation`.

### D81 · Caisse tenue et stock du comptoir ✅ (validée le 23/12/2026)
- Tenir la caisse d'un comptoir vaut affectation aux rayons et frigos **de ce comptoir**, le temps du poste, pour les seuls gestes du poste (compter, réceptionner, approvisionnement simple).
- Ni magasin central, ni autre comptoir, sauf affectation explicite.
- **Un retrait explicite prime** : une affectation à cet emplacement terminée pendant le poste, ou une restriction de permission, l'emporte jusqu'à la fin du poste.
- Les opérations antérieures légitimes sont conservées.
- Tests : `lot2-finalisation` (entrant d'une relève sans affectation).

### D82 · Soirées nécessitant une intervention ✅ (validée le 23/12/2026)
- Écran **« À traiter »** (gérant principal, patron, associé) : liste paginée des soirées à reprendre. Il comprend :
  - les fins de service et clôtures provisoires ;
  - les écarts non arbitrés (montant, nombre confié à moi) ;
  - les quarantaines ouvertes ;
  - les impayés au reste dû ;
  - les espèces tardives.
- Chaque ligne ouvre la clôture de cette soirée (`/club/closing?nightId=`). Une soirée d'un autre établissement n'est jamais présentée.
- Les rapports détaillés restent au Lot 3.
- Tests : API `service` (accès, pagination, soirée choisie).

### D83 · Impayé qualifié à la clôture définitive ✅ (validée avec ajustements le 23/12/2026)
- La définitive est bloquée tant qu'une facture garde un reste dû non qualifié.
- L'écran de clôture propose **Encaisser** ou **Qualifier en impayé** (s41, motif obligatoire).
- L'impayé (`club.unpaid_case`, inaltérable) distingue :
  - le **titulaire** de la facture ;
  - les **auteurs réels du crédit** (qui ont pris les commandes restées dues) ;
  - le **responsable du recouvrement** (qui qualifie, par défaut, ou une personne nommée).
- Un impayé client ne devient **jamais** une dette personnelle du serveur. La créance reste au registre. Le chiffre d'affaires n'est **pas compté deux fois** (ventes inchangées par la qualification).
- Un paiement reçu ensuite et régularisé (D76) solde la ligne.
- **Lot 3** : recouvrement total ou partiel, historique, justificatifs, soldes et abandons de créance autorisés.
- Tests : `lot2-t02`, `lot2-finalisation`.

### D84 · Partage des performances : périmètre du Lot 2 ✅ (validée le 23/12/2026, conformément au registre)
Mis en œuvre selon la consigne du fondateur. Au Lot 2 :
- chaque vente remise est créditée **une seule fois** à **qui a pris la commande** (`contributions`, dans le domaine). Cela vaut après une reprise de facture, un ajout chez un collègue avec accord, une relève de comptoir ou une remise partielle ;
- les remises physiques restent au nom de qui les a faites, et l'argent au nom de qui l'a reçu ;
- une annulation retire la contribution ;
- une vente directe est comptée dans le total mais exclue du classement (S45) ;
- la somme des contributions égale les ventes de la soirée (test par propriétés) ;
- lecture selon le droit s45 : le patron et le gérant principal voient toute l'équipe, le gérant ses comptoirs, le serveur sa seule part.

Réservés au Lot 7.10 Pro : partage paramétrable (70/30), classements avancés, défis, objectifs, primes et analyses de progression.

### D85 · Accord consigné hors ligne et retrait d'un accord (S66) ✅ (validée le 23/12/2026)
- **Accord consigné** : réseau coupé, un gérant habilité consigne l'accord donné devant lui par le titulaire et le demandeur (`tab.share_record`, motif). Le titulaire reste l'auteur de l'accord ; le gérant en est le témoin nommé. **Aucun participant n'est son propre témoin.**
- Droit : ligne indépendante de la matrice **« Consigner l'accord de deux serveurs »** (`s66.consigner_laccord_de_deux_serveurs`, fiche D85). Elle est autorisée par défaut au gérant principal et au gérant, pour toutes les formules.
- **Ordre d'arrivée** : une commande capturée après l'accord, mais reçue avant lui, part en quarantaine. Le gérant principal la **rejoue** ensuite (D76).
- **Retrait** (`tab.share_withdraw`, motif) : par le titulaire, le demandeur ou un gérant. Il ne vaut que pour l'avenir : il prend effet après la dernière commande déjà reçue du demandeur sur la facture. Les saisies capturées avant restent valables ; celles d'après sont refusées.
- **Règle des 60 s vérifiée** : une coupure prolongée ne met pas en quarantaine les commandes légitimes. Les droits sont revérifiés à la réception, et un accord ou un poste toujours valides le restent. Testé avec des coupures de 5 min, 30 min et 3 h, avec accords, retraits et synchronisations dans plusieurs ordres (`lot2-outage`, 12 cas).

### D86 à D97 · Lot 3 ✅ (validées le 23/12/2026)

Base : [12_Decisions_D86_D97.md](12_Decisions_D86_D97.md). Les ajustements du fondateur ci-dessous priment sur ce document.

- **D86 · Recouvrement** : remboursement total ou partiel, pendant une soirée ou en dehors. Hors soirée, l'opération entre au **journal hors service** de l'établissement. Elle porte des justificatifs, le solde restant et son rattachement à la créance initiale. Le chiffre d'affaires n'est jamais compté deux fois : il reste celui du jour de la vente. L'abandon de créance est réservé au patron ou à un associé explicitement habilité, avec un motif.
- **D87 · Mobile Money et banque** : plusieurs valideurs peuvent être désignés. L'auteur d'un paiement ne le valide jamais lui-même. Les contrôles portent sur la référence de transaction, les doublons, les montants partiels et les affectations à plusieurs factures. Un paiement en attente ne devient jamais confirmé automatiquement. La définitive reste bloquée, sauf report nommé au dossier de suivi (D75).
- **D88 · Bouteilles ouvertes** : chaque bouteille ouverte est suivie individuellement (emplacement, doses servies, reste, transferts, écarts). Les formats de service sont configurables, en ml. La tolérance est versionnée, par établissement, et vaut 0 ml par défaut. Les restes mesurés sont repris avant les nouveaux approvisionnements.
- **D89 · Offerts et consommations internes** : plafonds configurables par soirée et par personne habilitée. On conserve le coût réel et la valeur commerciale offerte, ainsi que le bénéficiaire, l'autorisateur et le motif. Une réduction commerciale compte au chiffre d'affaires pour le montant net réellement vendu.
- **D90 · Pourboires** : les pourboires privés restent confidentiels. Les pourboires collectés sont attribués au bénéficiaire désigné et suivis jusqu'à leur remise effective.
- **D91 · Solde client** : aucun solde positif ni aucune créance ne disparaît automatiquement, même après douze mois. La conservation des données personnelles fera l'objet d'une décision séparée. Si un client anonyme part sans récupérer sa monnaie, la somme est conservée à restituer, avec une référence traçable.
- **D92 · Reçus** : modèles personnalisables par établissement (logo, coordonnées, références, articles, réductions, paiements, monnaie rendue, duplicatas). Les modèles de démonstration sont clairement identifiés. Les mentions fiscales et réglementaires doivent être validées avant tout usage officiel.
- **D93 · Cahier central** : avant la définitive, les corrections suivent les droits. Après la définitive, toute correction financière exige l'approbation du patron ou d'un associé habilité, sur demande que le gérant principal peut soumettre. On conserve l'original, les motifs, les écritures correctives et les rapports complémentaires.
- **D94 · Fonds de caisse** : configurable par comptoir, provenance tracée, confirmation en deux temps. Le fonds initial, le réapprovisionnement en espèces, les recettes et la restitution du fonds restent distincts.
- **D95 · Avances de frais** : échéance, plafond configurable, justificatifs, restitutions partielles et confirmation de chaque restitution. Elles sont distinctes des avances sur salaire. Aucune retenue automatique (D18).
- **D96 · Rapports** : ils respectent les droits, les délégations et l'isolation des établissements. Rapports PDF détaillé et synthétique, lisibles au téléphone et à l'impression.
- **D97 · Relève exceptionnelle** : délégation au patron, à un associé habilité ou à un remplaçant désigné à l'avance (mission datée, avec sa durée). Aucune auto-validation. Les espèces restent en transit jusqu'à leur réception.
- **Complément (remboursement entre comptoirs)** : la caisse qui a réellement encaissé peut rembourser directement, après autorisation, une consommation servie par un autre comptoir, sans attendre sa fermeture. L'annulation, le retour physique et le remboursement restent trois gestes distincts.
- **Références** : les retenues sur salaire relèvent de D18 ; D8 concerne la billetterie.

### Compléments de l'étape 3.3 ✅ (validés le 23/12/2026, modes remplacés par D99)

- **Contrôle des restes** : mode strict (par défaut : avant tout mouvement) ou flexible, réglé par le patron et versionné. En mode flexible, un contrôle tardif exceptionnel est possible : motif obligatoire, journalisé, mouvements nets de la soirée reconstitués ; son écart est marqué « période indéterminée ».
- **Attribution** : un écart de reprise revient à la dernière soirée qui a mouvementé l'emplacement ; sans elle, il reste « indéterminé ». Jamais d'attribution arbitraire à une ancienne soirée.
- **Recomptage** : une erreur de saisie se corrige par un recomptage rattaché au comptage initial, qui reste intact ; seule la différence passe au registre. Motif et accord d'une autre personne que celle qui a compté (S44). Si les écarts du produit se compensent, ils sont soldés ensemble.
- **Démonstrations** : `pnpm demo:reset` recrée les données fictives (base de développement uniquement ; refus si un établissement ou un compte n'est pas fictif). Les scénarios ne laissent que quelques anomalies réalistes.

### D98 · Bouteilles conservées pour un client ⏳ (proposée le 23/12/2026, à valider)

Une bouteille entièrement payée par un client et conservée à l'établissement pour une prochaine visite.

- **Distinction** : elle n'appartient plus au stock commercial. Elle quitte le stock vendable à la vente (sortie au coût figé, D17) et entre dans un registre de garde distinct, jamais revendable ni comptée dans le stock disponible.
- **Fiche** : client (fiche client), numéro de bouteille unique et étiquette, produit, volume restant en ml, emplacement de garde, date de dépôt, durée de conservation, photo facultative.
- **Retraits** : chaque service au client est un retrait en ml (dose ou volume mesuré), sans nouvelle vente (montant 0) ; historique complet ; le volume restant ne devient jamais négatif. Le client est identifié à chaque retrait (fiche ou code de la bouteille).
- **Exceptions** : casse ou évaporation constatée (motif, nommée), bouteille réclamée à emporter, bouteille non réclamée après la durée prévue (aucune suppression ni revente automatique, D91 ; décision nommée du patron).
- **Contrôle** : inventaire des bouteilles gardées distinct du stock ; écart = examen, jamais imputé automatiquement.
- **Périmètre proposé : Pro** (proposition du fondateur, retenue comme recommandation) : valeur forte pour les établissements VIP ; en Standard, la vente d'une bouteille entière reste possible, sans garde.
- **À trancher** : durée de garde par défaut, sort d'une bouteille non réclamée, garde par espace VIP ou réserve centrale.

### D99 · Reprise du stock à la prise en charge ✅ (validée le 23/12/2026)

Remplace les modes « strict / flexible » des compléments 3.3 (harmonisation : strict → mode C ; flexible → contrôle tardif motivé, conservé comme procédure exceptionnelle des modes A et B).

- **Mode A · Reprise automatique** : NOCTIS reprend les quantités du dernier comptage de clôture validé, plus les mouvements intervenus depuis. Actions : confirmer la reprise, signaler une différence ; comptage volontaire toujours possible.
- **Mode B · Reprise intelligente (défaut)** : contrôles décidés selon la situation, produit par produit quand c'est possible (contrôle ciblé) :
  même gérant sans incident → reprise automatique ; changement de responsable → recomptage à l'aveugle ; écart précédent non résolu → produits concernés ; mouvement pendant la fermeture → produits concernés ; frigo signalé ouvert pendant la fermeture → recomptage complet ; aucun comptage fiable → recomptage obligatoire ; contrôle demandé par le patron (y compris contrôle surprise programmé, non annoncé) → recomptage obligatoire ; synchronisation précédente incomplète → vérification avant reprise.
- **Mode C · Contrôle strict** : comptage à l'aveugle obligatoire à chaque prise en charge ; aucune vente ni approvisionnement de l'emplacement avant validation, sauf procédure exceptionnelle autorisée et journalisée.
- **Configuration** : trois modes dès Standard ; mode par défaut de l'établissement, personnalisable par comptoir ou emplacement (D100) ; changements versionnés et journalisés ; le gérant ne change pas les règles sans autorisation ; les règles appliquées sont conservées avec chaque prise en charge.
- **Ouverture ≠ prise en charge** : ouvrir la soirée n'attribue aucun stock. Une caisse provisoire (S32) ne prend en charge que le stock de son comptoir ; les autres attendent leur responsable ; l'arrivée du gérant suit la relève (D74).
- **Reprise ≠ entrée** : jamais une livraison, un achat ni une duplication ; coût de revient inchangé. Recette : 32 repris, +48 livrés = 80, −55 remis = 25 théoriques, 24 comptés → −1 à examiner.
- **Traçabilité** : responsable précédent et nouveau, heure, dernier comptage physique, mode appliqué, produits recomptés, quantités reprises sans vérification, anomalies, mouvements entre les deux services. Une reprise automatique n'est pas une preuve de présence physique ; aucun manquant d'origine incertaine n'est imputé à l'ancien ou au nouveau responsable.
- **Hors ligne** : reprise depuis le dernier état fiable connu, données potentiellement obsolètes signalées, une seule prise en charge par emplacement (la seconde est refusée), aucun double mouvement, mouvements tardifs traités explicitement, saisies locales conservées.
- **Bouteilles** : les bouteilles entamées sont reprises individuellement (volume restant, emplacement, dernier contrôle) ; entières, entamées, réservées, endommagées et bouteilles de clients (D98) sont distinguées.

### D100 · Règles de gestion configurables ✅ (validée le 23/12/2026)

- Espace « Règles de gestion » dans les réglages du patron, organisé par domaine (stock, caisse, service…).
- Hiérarchie : établissement → espace → comptoir → emplacement ; chaque niveau hérite tant qu'il n'est pas personnalisé.
- Pour chaque règle : explication simple, valeur recommandée, conséquences, valeur actuelle, retour à la valeur recommandée.
- Modifications sensibles versionnées et journalisées (auteur, date, ancienne et nouvelle valeur) ; prise d'effet immédiate ou à la prochaine soirée selon la règle (une soirée ouverte garde ses règles, D22).
- Valeurs recommandées prêtes à l'emploi ; aucun choix opérationnel propre à une seule boîte codé en dur. Invariants financiers, sécurité, limites d'abonnement et intégrité restent non contournables.

### D101 · Fournisseurs et approvisionnements ✅ (validée le 23/12/2026)

Détail : [13_Fournisseurs_approvisionnements.md](13_Fournisseurs_approvisionnements.md).

- Chaque établissement a son répertoire ; un fournisseur est une fiche commerciale (aucun compte, aucune facturation NOCTIS). Seul le nom est obligatoire ; doublons détectés (nom normalisé, téléphone) ; désactivation sans perte d'historique.
- **Achat, entrée en stock et paiement sont trois événements distincts** : la facture crée la dette, la réception crée le stock, le paiement éteint la dette. Une facture tardive ne crée aucune seconde entrée ; la dette n'est jamais réduite sans justificatif ou décision autorisée.
- Deux fiches créées hors ligne pour le même fournisseur sont **fusionnées** à la synchronisation : l'identifiant de la seconde reste valide et renvoie à la première (D12, jamais réattribué).
- **Primauté sur la matrice v1** : le règlement d'une dette fournisseur (`s57.regler_une_dette_fournisseur`, Pro) passe en Standard sous la clé `d101.regler_un_fournisseur` ; la préparation et l'envoi de bons (`s57.preparer_un_bon_fournisseur`, `s57.envoyer_le_bon_au_fournisseur`) et les consignes (S29) restent Pro (7.7).
- Règles de gestion du domaine « Approvisionnement » (D100) : fournisseur obligatoire, occasionnels, photo obligatoire, prix obligatoire ou à compléter, réception simple ou double contrôle, livraison sans document, achats à crédit, plafond de validation.
- Passage de Pro à Standard : historique conservé, obligations en cours réglables, seules les nouvelles opérations Pro refusées côté serveur.
