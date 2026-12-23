# Lot 3 — Comptes du matin : plan détaillé

*Version 1 · 23/12/2026 — **proposition**, à valider par le fondateur avant toute ligne de code. Références : [feuille de route](02_Feuille_de_route.md) (Lot 3), [registre](01_Registre_decisions.md) (D6, D8, D16, D17, D28, D72, D74–D85), cahier v1 (S10, S11, S15–S17, S21–S28, S30, S33, S41–S44, S68–S73, C1–C4, FIN-01 à FIN-05), parcours E29, E30, E36, E39–E46, E49–E51. Rien ne sera publié ni déployé (D26).*

## 1. Objectif

Le matin, le patron ouvre NOCTIS et retrouve **une soirée juste au franc et à la bouteille**. Ce qui ne concorde pas reste visible et nommé, jamais corrigé en silence. Le cahier papier n'est plus nécessaire.

**Démonstration finale** : clôture complète du Prestige Club, du serveur jusqu'au patron, avec un écart réel resté visible. Une soirée fictive est comparée au cahier papier : concordance au franc et à la bouteille.

## 2. Ce qui existe déjà (Lots 1 et 2)

| Domaine | Déjà livré | Reste au Lot 3 |
|---|---|---|
| Registre | Écritures de compte à compte en `bigint`, contre-passation (`tx.reverse`), comptes `customer_credit`, `change_due`, `tips_payable`, `staff_advance` déjà prévus au schéma | Les utiliser dans les parcours |
| Stock | Réception simple, transferts avec transit, comptage, relève avec stock transmis, approvisionnement simple ou double (D74) | Coût et dommages à la réception, retours, bouteille ouverte (ml), contrôle des restes, report d'une soirée à l'autre |
| Caisse | Comptage à l'aveugle, écarts à examiner, arbitrage, dépôt au coffre (D77), remise d'argent en deux temps | Retraits, collecte, dépenses et avances justifiées, fonds de caisse, formule C2 complète |
| Paiements | Espèces, paiement mobile ou carte déclaré puis confirmé, encaissement global Pro sur accord | Paiements mixtes, partage d'addition, valideur désigné, trop-perçu, monnaie et solde client, pourboires |
| Crédits | `credit.grant` (autorisateur nommé), impayés qualifiés (D83) | Recouvrement total ou partiel, historique, justificatifs, soldes, abandon de créance |
| Clôture | Fin de service, provisoire, définitive, quarantaine et régularisation (D76), dossier de suivi (D75), liste « À traiter » (D82) | Clôture progressive serveur → comptoir → consolidation, rapports C1–C4, cahier central versionné, reçus |

## 3. Étapes proposées

Chaque étape livre la règle (`packages/domain` d'abord, invariant 10), le moteur (`applyOperation`), l'API, l'écran, les tests et le parcours joué dans l'interface. Une étape n'est jamais close sur la seule foi de l'API.

| Étape | Contenu | Fiches | Dépend de | Critères (recettes) |
|---|---|---|---|---|
| **3.1 Formules C1 à C4** | Attendu de stock et de caisse dans `domain` : fonctions pures, tests par propriétés (conservation des totaux, aucun flottant) | C1–C4, FIN-01 | — | C1 (29 physiques, 23 libres) · C2 (380 000 FG) · FIN-02 (écart −10 000 sans imputation) |
| **3.2 Réception complète** | Reçues, acceptées, abîmées, quarantaine, à retourner ; coût figé (D17) ; registre des dommages ; retour au fournisseur | S11, S30 | 3.1 | S30 (96 vendables, 4 au registre des dommages) |
| **3.3 Magasins, transferts, contrôle des restes** | Transfert magasin → frigo sans recette ; reprise du stock d'une soirée à la suivante ; écarts isolés avant les apports | S10, S33, S43, S28 | 3.1 | S10 · S33 (écart 2 isolé, physique 57) · S43 (départ à 23, 2 manquantes sur l'ancienne soirée) · S28 (+2/−2 jusqu'au rapprochement) |
| **3.4 Verre, shot et bouteille ouverte** | Ventes en ml entiers ; bouteille ouverte suivie ; mesure du reste ; écart en ml sans déduction d'une bouteille entière | S21 | 3.1, 3.3 | S21 (600 ml ; 350 ml mesuré 320 → −30 ml) |
| **3.5 Offerts, consommations internes, réductions** | Autorisation nommée, motif, plafond ; valorisation au coût ; jamais comptés en ventes | S17, S22 | 3.1 | Recettes du cahier S17 et S22 |
| **3.6 Mouvements de caisse** | Fonds de caisse, retraits (refusés au-delà du contenu), collecte au coffre, dépenses justifiées, avances de frais et restitution | S23, S24, doc 03 | 3.1 | S23 (500 000 en caisse, trésorerie identique) · S24 (30 000 à restituer) · retrait de 200 000 sur 150 000 refusé |
| **3.7 Paiements mixtes et partage d'addition** | Plusieurs moyens sur une facture ; partage ; arrondis qui préservent le total ; trop-perçu contrôlé | S15, S16, S70, S72 | 3.1 | S16 (reste exactement 50 000) · S70 (seuls 8,5 M en caisse physique) · S72 (facture ouverte, contrôle du trop-perçu) |
| **3.8 Mobile Money et banque** | Déclaré, puis vérifié par un valideur désigné (mission `payment_validator`) ; affectation partielle d'un transfert | S71 | 3.7 | Contrôle n° 9 · S71 (500 000 déjà affectés à 400 000 → 100 000 de plus) |
| **3.9 Monnaie, solde client, pourboires** | Monnaie due, solde client, pourboire seulement sur instruction ; pourboires privés invisibles au patron | S68, S69 | 3.7 | S68 (20 000 de monnaie, pas un pourboire) · S69 (reste 20 000 à verser) · contrôle n° 14 |
| **3.10 Crédits et recouvrement** | Qui accorde, qui saisit ; remboursement total ou partiel ; impayés D83 : historique, justificatifs, soldes, abandon de créance autorisé ; aucun double comptage du chiffre d'affaires | S25, D83 | 3.7 | S25 (le gérant est l'autorisateur) · recouvrement après définitive sans rouvrir la soirée |
| **3.11 Clôture progressive et rapports** | Serveur → comptoir → consolidation ; rapport provisoire puis version verrouillée ; écarts à examiner, sans débit salarial ; dossier de suivi (D75) et « À traiter » (D82) enrichis | S26, S27, S41, S44 | 3.1 à 3.10 | S27 (5 bouteilles à examiner, aucun débit salarial) · S41 (comptoir non rapproché au provisoire, définitive verrouillée) |
| **3.12 Cahier central versionné et régularisations** | Corrections versionnées (les deux versions consultables, écart justifié) ; régularisations liées au rapport initial (D76) | S42, T06 | 3.11 | S42 (300 000 corrigé à 30 000 : écart de 270 000 justifié) · T06 |
| **3.13 Reçus** | Provisoire, acquitté, duplicata tracé ; PDF et partage ; aucun coût dans la vue client | S73 | 3.7 | S73 |
| **3.14 Comparaison papier** | Soirée fictive complète au Prestige : cahier papier et NOCTIS au franc et à la bouteille ; rapprochement régénéré | — | tout | Concordance totale, écart réel resté visible |
| **3.15 Fournisseurs et approvisionnements (D101)** | Répertoire, occasionnel, conditionnements, 8 quantités contrôlées, factures et justificatifs, paiements et dettes, règles « Approvisionnement », achats au rapport du matin | S30, S56, S57, D101 | 3.2 | 120/118/3 → 115, 3, 2, 5 ; 3 000 000 − 1 000 000 − 500 000 → 1 500 000 |

**Chemin critique** : 3.1 → 3.6 → 3.7 → 3.11 → 3.14. Les étapes stock (3.2 à 3.4) avancent en parallèle de l'argent (3.5 à 3.10).

## 4. Scénarios métier (joués dans l'interface)

1. **Matin du patron** : il ouvre « À traiter ». Il y trouve la soirée d'hier : un écart confié, un impayé à recouvrer, un paiement mobile à vérifier. Il traite chacun, ou le confie.
2. **Clôture progressive** : chaque serveur rend ses comptes ; chaque comptoir compte à l'aveugle ; le gérant principal consolide ; le patron lit le rapport verrouillé.
3. **Mobile Money tardif** : paiement déclaré à 01 h, validé à 10 h par le valideur ; la facture reste ouverte entre-temps, sans double encaissement.
4. **Bouteille ouverte** : whisky servi au verre toute la soirée ; mesure à la clôture ; écart en ml « à examiner ».
5. **Avance de frais** : 200 000 FG avancés pour de la glace, 170 000 justifiés, 30 000 restitués et confirmés.
6. **Livraison abîmée** : 100 bouteilles livrées, 4 cassées, retour au fournisseur tracé.
7. **Recouvrement d'impayé** : client revenu trois jours après ; paiement partiel puis solde ; la soirée d'origine n'est jamais rouverte.
8. **Correction du cahier** : dépense saisie à 300 000 au lieu de 30 000 ; la correction garde les deux versions et le motif.
9. **Coupure le matin** : comptages faits hors ligne, envoyés au retour du réseau, sans perte ni doublon (D21).
10. **Concordance papier** : soirée Prestige complète, rapprochement au franc et à la bouteille.

## 5. Décisions manquantes (à trancher avant ou pendant le lot)

| N° proposé | Question | Recommandation |
|---|---|---|
| D86 | **Recouvrement d'un impayé après la définitive** : dans quelle caisse entre l'argent, et sur quelle soirée ? Qui autorise un abandon de créance, et à partir de quel montant ? | Encaissé dans la soirée du jour, lié à l'impayé d'origine. Abandon réservé au patron, motif obligatoire, sans seuil au départ. |
| D87 | **Valideur Mobile Money** : qui le désigne, et que devient la définitive si un paiement reste « à confirmer » ? | Mission désignée par le patron. La définitive reste bloquée ; le paiement peut être reporté au dossier de suivi par décision nommée. |
| D88 | **Bouteille ouverte** : tolérance de mesure en ml avant un écart « à examiner », et reprise d'une soirée à l'autre | Tolérance réglable par établissement (versionnée), 0 par défaut ; la bouteille ouverte est reprise à son reste mesuré. |
| D89 | **Offerts et consommations internes** : plafond, autorisation, valorisation | Valorisés au coût figé, jamais en ventes ; plafond par soirée réglé par le patron ; au-delà, son accord nommé. |
| D90 | **Pourboires** collectés par la caisse ou privés : qui voit quoi, et y a-t-il une répartition ? | Privés invisibles au patron (contrôle n° 14) ; collectés tracés au registre ; répartition au Lot 7. |
| D91 | **Solde client et monnaie due** : client anonyme ou nommé, durée de conservation, données personnelles | Solde seulement pour un client nommé ; numéro de téléphone masqué dans les journaux (invariant 15) ; durée à fixer. |
| D92 | **Reçus** : mentions obligatoires en Guinée, numérotation, taxes | Source réelle à fournir par le fondateur (modèle de reçu utilisé aujourd'hui). |
| D93 | **Cahier central versionné** : qui corrige et jusqu'à quand après la définitive ? | Gérant principal et patron, motif obligatoire, sans limite de temps ; chaque version reste consultable. |
| D94 | **Fonds de caisse** : montant fixe ou libre, et d'où vient-il (coffre) ? | Montant réglable par comptoir, sorti du coffre par une remise en deux temps. |
| D95 | **Avances de frais** : plafond, justificatif (photo), délai de restitution | Justificatif photo facultatif au départ ; reste à restituer suivi au nom de la personne, jamais retenu automatiquement (D18). |
| D96 | **Contenu des rapports** : ce que voient le patron, le gérant principal et le gérant | Patron : tout ; gérant principal : la soirée ; gérant : ses comptoirs. Export PDF au Lot 3, Excel au Lot 4. |
| D97 | **Relève dont le sortant est le gérant principal** (D79) : il ne peut pas confier lui-même sa caisse si l'entrant est absent | Délégation exceptionnelle au **patron**, à un **associé habilité** ou à un **remplaçant préalablement désigné**, motif obligatoire ; **toute auto-validation interdite**. Détail : [12_Decisions_D86_D97.md](12_Decisions_D86_D97.md). |

## 6. Reporté hors du Lot 3

- Reversement entre deux caisses ouvertes, avec la traçabilité des reversements : Lot 7.1 (Pro).
- Partage paramétrable des performances, défis et primes : Lot 7.10 (Pro).
- Exports Excel et CSV, archive complète : Lot 4.

## 7. Validation proposée

- Chaque recette de la section 3 devient un test automatisé (règle du dépôt).
- Chaque étape est jouée dans l'interface, avec ses captures.
- `pnpm verify` est complet avant chaque commit.
- Le rapprochement financier est régénéré après la dernière démonstration.
- Le lot est clos quand la comparaison papier du Prestige concorde.
