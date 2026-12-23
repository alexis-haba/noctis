# Lot 2 · Résultats des tests (23/12/2026)

`pnpm verify` : conforme. Toutes les étapes sont vertes : environnement, secrets, formatage, lint, typage, tests, vulnérabilités critiques.

| Paquet | Fichiers | Tests | Résultat |
|---|---|---|---|
| `packages/domain` | 10 | 76 | Tous réussis (dont tests par propriétés) |
| `packages/sync` | 3 | 17 | Tous réussis |
| `packages/db` (PostgreSQL réel, RLS) | 26 | 168 | Tous réussis |
| `apps/api` | 14 | 106 | Tous réussis |
| `apps/web` | 2 | 5 | Tous réussis |
| **Total** | **55** | **372** | **Tous réussis** |

## Ajouts de cette livraison

| Test | Ce qu'il prouve |
|---|---|
| `db:lot2-after-close` | D83 : la définitive est bloquée par un reste dû. La qualification en impayé est refusée au serveur et accordée au gérant principal, avec le titulaire comme responsable et sans dette du personnel. D76 : une commande ne se régularise pas. Un encaissement légitime est régularisé au nom de son auteur : rapport complémentaire v1, empreinte du rapport définitif inchangée. Le même encaissement venu d'un second téléphone est signalé « doublon possible », puis refusé. |
| `db:lot2-s66` | D85 : un gérant consigne l'accord, comme témoin nommé ; les deux serveurs concernés ne peuvent pas le faire. Une commande arrivée avant l'accord est rejouée. Le retrait est motivé : une saisie antérieure reste valable, une saisie postérieure est refusée. Un tiers ne peut pas retirer l'accord. Une nouvelle demande reste possible. |
| `db:lot2-t02` | Recette T02 complète : table VIP, deux comptoirs, ajout refusé, facture séparée, soldes distincts au prix VIP figé. L'annulation est refusée au mauvais gérant puis acceptée par le gérant d'origine. |
| `db:lot2-s64` | Recette S64 : 10 bouteilles à 30 000 FG (espace du client) font 300 000 FG. Le stock baisse de 10 au comptoir du plein air ; les autres comptoirs sont inchangés. |
| `dom:contributions` | D84 : une vente reste à son auteur après une reprise, un ajout partagé ou une relève. Cas couverts : remise partielle, annulation, vente directe hors classement. Propriété vérifiée : la somme des contributions égale les ventes. |
| `api:service` | Vue de clôture avec le blocage `unpaidTabs`. Contributions selon le droit s45 : le gérant principal voit l'équipe, le serveur sa seule part. Un identifiant invalide renvoie 404. |

## Scénarios joués dans l'application

- `pnpm demo:lot2d` : réussi.
- `pnpm demo:lot2e` (Club Horizon) : réussi, 24 captures. Nouveautés :
  - S66-01 et S66-02 : accord consigné, puis retiré ;
  - C-04a à C-04c : les 80 000 FG non soldés, qualifiés en deux impayés à suivre ;
  - C-06 : régularisation ;
  - C-07 : doublon possible.
- Les captures d'échec (`_echec-*`) obsolètes sont supprimées et exclues de l'archive.
