# Lot 1 — première démonstration : résultats

*15/12/2026. Les 12 scénarios demandés au lancement du Lot 1 sont jouables dans l'application réelle, sur la base de développement, et vérifiés automatiquement (`pnpm demo:lot1`, 36 captures dans [lot1/captures](lot1/captures/)). `pnpm verify` est entièrement vert. Rien n'est déployé ni publié (D26).*

## 1. Ce qui est livré

| Élément | Contenu |
|---|---|
| Base (migration 0016) | Espaces activables, table `club.cancel_request` (une seule demande en attente par ligne, RLS, journal des changements). |
| Moteur `applyOperation` | `line.cancel_request` / `line.cancel_decline` ; `line.cancel` relié à la demande validée ; `area.save` / `table.save` (D46) ; une table désactivée ne reçoit plus de commande. |
| Domaine | Calcul d'une facture (`tabTotals`), répartition d'un paiement (`allocatePayment`), rendu de monnaie. Totaux préservés, montants entiers. |
| API | `GET /club/service` (vue de la soirée selon le rôle et les droits) et `GET /club/service/wait` (réveil des appareils en moins d'une seconde). |
| Synchronisation | Code de secours `XXXX-XXXX` (D45), QR découpé en parties, copie chiffrée de la vue de service pour travailler hors ligne. |
| Écrans | Accueil de service, ouverture de la soirée (093), prise de commande par table (088/089), factures, argent du serveur, comptoir liste + détail (091/096), vente directe (099), supervision (064), salle et configuration des tables (D46), QR plein écran. |

## 2. Les 12 scénarios

| # | Scénario | Ce qui est vérifié | Captures |
|---|---|---|---|
| 1 | Un serveur désigné ouvre la soirée | Mission d'ouverture donnée par le patron ; soirée ouverte en mode `designated_waiter`. | L1-01a, L1-01b |
| 2 | Le gérant rejoint la soirée et ouvre sa caisse | Poste ouvert sur Bar 1. | L1-02a, L1-02b |
| 3 | Table VIP, boissons | T7 VIP, 4 Skol au **tarif VIP figé** (20 000 FG). | L1-03a à c |
| 4 | Le gérant reçoit, accepte, remet | Réservation à l'acceptation, sortie de stock à la remise ; le serveur voit « Remise ». | L1-04a à c |
| 5 | Deuxième serveur sur la même table | Table occupée toujours disponible ; la facture du collègue reste fermée au deuxième serveur. | L1-05a |
| 6 | Deux clients, deux factures | T7 porte deux factures de deux titulaires. | L1-06 |
| 7 | Client debout au comptoir | Vente directe servie et encaissée par le gérant. | L1-07a |
| 8 | Client qui règle au comptoir | Facture du serveur 2 soldée par la caisse. | L1-08a |
| 9 | Client qui paie son serveur | Encaissement en espèces par le serveur, puis remise déclarée : argent « en transit » à son nom. | L1-09a à c |
| 10 | Remise avec écart | 80 000 déclarés, 75 000 comptés : remise « à examiner », écart −5 000 FG visible, rien n'est corrigé. | L1-10a, L1-13c |
| 11 | Annulation validée par le gérant concerné | Demande du serveur sur une ligne acceptée ; seul le gérant qui l'a acceptée peut valider. | L1-11a à c |
| 12 | Coupure, QR, synchronisation | Commande saisie hors ligne, QR signé (3 parties) et code de secours, lue par le gérant hors ligne ; au retour du réseau, **une seule commande** en base, marquée « QR ». | L1-12a à f |

Appareils (D47) : serveurs au format téléphone, gérant principal sur grand écran **et** au format téléphone (comptoir, supervision), patron sur les deux formats (L1-13 à L1-15).

## 3. Jouer la démonstration soi-même

1. `pnpm db:up`, puis `pnpm demo:setup` : soirée précédente mise en fin de service, mission d'ouverture donnée au serveur Ibrahima. Les identifiants sont dans `.local/demo/comptes.json` (non versionné) : `serveur`, `serveur2`, `gerant` (gérant principal, tient Bar 1), `patron`.
2. `pnpm api:start` et `pnpm demo:web`, puis ouvrir https://127.0.0.1:5180 dans un navigateur par personne (ou des fenêtres privées distinctes).
3. Suivre l'ordre du tableau. Pour la coupure : outils du navigateur, onglet Réseau, « Hors ligne ».
4. `pnpm demo:lot1` rejoue tout automatiquement (relancer `pnpm demo:setup` avant).

## 4. Limites connues et points à valider

- **Essais physiques** (Android, iPhone) toujours à faire : lecture caméra du QR découpé en 3 parties, plein écran et luminosité.
- **Code de secours** : il est affiché et contrôlable (clé de contrôle), mais la **déclaration hors ligne par code** (rapprochement côté serveur) n'est pas encore construite. Conformément à D45, elle n'autorisera jamais seule une opération financière.
- Dans les données du Baobab, le gérant principal tient le seul comptoir : il joue le rôle de « gérant » des scénarios. Un gérant ordinaire se démontre au Prestige Club.
- Une annulation n'est possible que sur une ligne non encore payée ; au-delà, il faudra une contre-passation (Lot 2).
- Réservations et gestion avancée des espaces : Lot 2 (D46).
