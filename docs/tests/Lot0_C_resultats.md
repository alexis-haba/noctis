# Lot 0 — Point de validation C (étapes 0.9 et 0.10) : résultats

*Date : 14/12/2026. Environnement : poste local, PostgreSQL 18 propre à NOCTIS (dev 55432, test 55433), Node 24 local au projet, API en HTTPS sur 127.0.0.1:3180. Aucun déploiement, aucune publication, aucun dépôt distant.*

## 1. En bref

| | Résultat |
|---|---|
| Tests automatiques | **160 verts** : 49 tests du domaine (dont les **18 contrôles** de la matrice), 69 tests d'intégration du moteur sur PostgreSQL avec RLS, 34 tests de l'API par requêtes HTTP, 8 tests des scripts (contre 80 au point B) |
| Vérification complète | `pnpm verify` vert en 68 s : environnement, secrets, formatage, lint, typage, tests réellement exécutés et dépendances sans vulnérabilité connue |
| Contrôles de la matrice v1 | **18 sur 18** conformes au niveau de la décision, dont 9 aussi prouvés de bout en bout |
| Simulation (non-régression) | Exécutée à chaque `pnpm verify`. En passage complet, **7 112 opérations**, **0 anomalie**, aucun contrôle en échec |
| Performances | Capacité : **+30 %** par rapport au point B (208 op/s contre 160 op/s à volume égal). Pointe réaliste : médiane **27 ms** (18 ms au point B) |
| API démarrée réellement | `GET /health` répond « ok » en HTTPS, et `/club` sans session répond 401 |

## 2. Fonctionnalités opérationnelles (côté serveur)

Il n'y a pas encore d'écrans : ils arrivent en 0.11. Les fonctions ci-dessous sont réelles. Elles sont testées par des requêtes HTTP sur l'API ou par le moteur d'opérations.

| Domaine | Ce qui fonctionne |
|---|---|
| **Invitations** | Un responsable invite par numéro et rôle (un serveur ne peut pas inviter, et seul le patron invite un associé ou un gérant principal). L'invitation est valable 72 h et à usage unique, puis elle est révocable. Un compte existant rejoint un second club avec **son** mot de passe (serveur commun, D31). |
| **Connexion** | Connexion par numéro et mot de passe (argon2id ; 10 caractères au moins, mots de passe courants refusés). Un numéro inconnu répond comme un mauvais mot de passe. 5 échecs en 15 min bloquent pendant 15 min. |
| **Session unique** | Une nouvelle connexion ferme la précédente (motif « remplacée »). Le jeton d'accès vaut 15 min. Le jeton de renouvellement change à chaque usage, et sa réutilisation ferme la session (vol présumé). |
| **Appareils et PIN** | Un PIN à 6 chiffres **par téléphone** déverrouille la session rapidement. 5 erreurs le verrouillent et seul le mot de passe le débloque. Le PIN ne rouvre jamais une session remplacée. |
| **Double authentification** | Obligatoire pour les comptes de la plateforme (D19). Sans elle, la session ne permet que de la configurer. Un code TOTP déjà utilisé est refusé. |
| **Établissements** | Le club actif est porté par la session ; le patron commun change de club. L'identifiant d'un autre club renvoie « introuvable », jamais « interdit ». |
| **Droits effectifs** | Un seul point de décision réunit le rôle **à l'instant de la saisie**, les missions en cours, les ajustements du patron et la formule (figée dans la soirée ouverte, D22). Le diagnostic `GET /club/rights/:id` montre chaque droit et **son origine**. |
| **Gestion d'équipe** | Changement de rôle (jamais vers ou depuis patron). Retrait d'un membre (ses rôles, missions et affectations prennent fin). Missions temporaires, ajustements de droits par le patron, affectations de stock par emplacement. Révocation d'appareil. |
| **D32** | Mission « remplacement du gérant principal » donnée par le patron à un gérant pour **une** soirée. Clôture exceptionnelle par le patron avec justification obligatoire, inscrite dans le rapport de clôture. |
| **D33** | `GET /club/position` : pour chaque serveur et chaque comptoir, encaissé, remis en transit, reçu, écart et **reste à remettre**. La facture du client reste payée quel que soit l'écart. |
| **D34** | Accord nominatif par **confirmation personnelle** depuis le téléphone du responsable, ou par **code à usage unique** calculé sur son téléphone et lié à l'opération. Le crédit « sous sa propre responsabilité » et l'autorisation « au nom d'un autre » sont distingués dans le journal. |
| **Fonctions Pro** | Exemple contrôlé : le prix horaire programmé est refusé en Standard et accepté en Pro, y compris par la synchronisation. |

## 3. Scénarios prioritaires demandés : résultats

| Scénario | Ce qui est vérifié | Résultat |
|---|---|---|
| **Changement de téléphone** (S06) | La connexion sur le nouveau téléphone ferme l'ancienne session, et l'ancien jeton est refusé. Les saisies restées sur l'ancien téléphone repartent après reconnexion, **une seule fois**. Le PIN de l'ancien téléphone ne rouvre rien. | ✅ |
| **Appareil emprunté** (S40) | Le collègue qui emprunte le téléphone n'agit **qu'en son nom**, et le titulaire déconnecté est refusé. Une clé d'accord présente sur ce téléphone n'est jamais utilisée pour autoriser à la place de son titulaire. | ✅ |
| **Révocation hors ligne** (S76, D21) | Pour un appareil perdu, les saisies faites hors ligne **avant** la révocation sont reçues **en quarantaine** (ni appliquées, ni perdues). Les saisies nouvelles sont refusées et la reconnexion aussi. | ✅ |
| **Membre retiré** (S05) | Il n'a plus accès au club. Ses saisies en attente sont conservées pour examen, ce qui correspond au contrôle n° 17. | ✅ |
| **Changement de rôle** | Promotion, affectation, puis rétrogradation : le droit suit le rôle **à l'instant de la saisie**. Seul le patron nomme un gérant principal, et personne ne devient patron par un changement de rôle. | ✅ |
| **Missions temporaires** (D32) | Une mission n'est donnée que par le patron, à un gérant existant, pour une soirée. Pendant sa durée, le remplaçant clôture et l'autre gérant reste refusé. Une mission expirée ne laisse **aucun droit résiduel**. | ✅ |
| **Changement d'abonnement** (D22) | Le Super Admin passe le club de Standard à Pro, puis de nouveau à Standard. L'action Pro suit la formule, et le refus est immédiat hors soirée. **La soirée ouverte garde sa formule.** Un profil de plateforme ne lit aucune donnée métier. | ✅ |
| **Accès entre établissements** | Un identifiant du club B demandé avec une session du club A renvoie « introuvable ». Le patron commun ne voit, dans chaque club, que les données de ce club. Les tests d'accès croisé de la RLS (point B) couvrent aussi les nouvelles tables. | ✅ |

## 4. Les 18 contrôles de la matrice v1

Les 18 cas de l'onglet « Contrôles » sont des tests du point de décision unique (`permissions/controls.test.ts`) : **18 sur 18 conformes**.

**Neuf sont aussi prouvés de bout en bout**, par le moteur ou par l'API. Le fichier de test cite chaque test d'intégration :

| N° | Fiche | Cas |
|---|---|---|
| 1 | S19 | annulation par le gérant d'origine seulement |
| 3 | S12 | mission expirée, sans droit résiduel |
| 7 | S66 | facture d'un collègue refusée |
| 10 | S72 | double paiement refusé, électronique laissé « à confirmer » |
| 11 | S42 | écriture tardive après verrouillage, mise en quarantaine |
| 15 | S77 | plateforme sans accès aux données métier |
| 16 | S78 | export limité à son club |
| 17 | S05 | saisie après retrait ou révocation, mise en quarantaine |
| 6 | S40 | emprunt du téléphone : partie serveur |

**Les neuf autres ne sont vérifiés qu'au niveau de la décision.** Le moteur les appliquera quand leur fonction existera :

| N° | Fiche | Cas | Fonction attendue | Arrive à |
|---|---|---|---|---|
| 2 | S19 | annulation de sa propre ligne | annulation des lignes au comptoir | Lot 2 |
| 4 | S31 | comptage des restes par un serveur en mission d'ouverture | ouverture simple | Lot 1 |
| 5 | S32 | vente refusée avec la seule mission d'ouverture | caisse provisoire du serveur désigné | Lot 1 (critère) et Lot 2 |
| 8 | S66 | ajout à la facture d'un collègue avec son accord | accord du titulaire de la facture | Lot 2 |
| 9 | S71 | confirmation d'une capture mobile money sans accès au compte de réception | comptes de réception | Lot 3 |
| 13 | S53 | contrôle des entrées avec la seule mission de vente | billetterie | Lot 7.5 (Pro) |
| 6 | S40 | emprunt du téléphone : brouillons locaux du collègue | isolation locale | étape 0.12, puis Lot 4 |
| 12 | S46 | messagerie interne | messagerie | Lot 7.3 (Pro) |
| 14 | S68 | pourboires privés | pourboires | Lot 3 |
| 18 | S80 | simulation avec ses employés | simulation guidée | Lot 5 |

Le contrôle 6 (S40) figure dans les deux tableaux : sa partie serveur est prouvée, sa partie locale arrive en 0.12.

## 5. Performances (simulation des trois établissements)

| Configuration | Point B | Point C |
|---|---|---|
| Capacité, 20 commandes par serveur, sans pause | 7 038 ops, **160 op/s**, p50 326 ms, p95 894 ms | 7 112 ops, **208 op/s**, p50 241 ms, p95 691 ms |
| Pointe réaliste ×10 (6 commandes, pause de 10 s) | 2 304 ops, 18 op/s, p50 **18 ms**, p95 598 ms | 2 335 ops, 18 op/s, p50 **27 ms**, p95 761 ms |

- **En capacité**, le débit progresse. Les contrôles de droits se lisent dans la transaction déjà ouverte et n'ajoutent pas de contention.
- **En pointe**, chaque opération coûte environ **+9 ms**. Ce coût vient des lectures supplémentaires du point de décision : missions en cours, ajustements, formule de la soirée et affectations de stock. Il reste très en dessous de ce qu'un utilisateur perçoit. Un cache par transaction est possible si nécessaire, mais il n'est pas utile aujourd'hui.
- Le p95 de pointe est dominé par la rafale d'ouverture (toutes les connexions démarrent ensemble), comme au point B.

## 6. Défauts trouvés et corrigés pendant le point C

| Défaut | Correction |
|---|---|
| La fermeture de session après réutilisation d'un jeton de renouvellement était annulée avec la transaction de refus | La révocation est validée d'abord, puis le refus est renvoyé. Même correction pour le verrouillage du PIN. |
| Le masquage des journaux altérait les adresses IP et les identifiants | Motifs plus précis, couverts par des tests unitaires |
| Sous `pnpm verify`, échec intermittent quand les tests du moteur et de l'API tournaient en parallèle (rôle PostgreSQL commun à l'instance) | Exécution en série et cache de tests désactivé : les tests sont toujours réellement exécutés |
| Des tests de droits retiraient des serveurs utilisés par le test de charge | Chaque test crée ses propres membres |

## 7. Limites connues et écarts

- **Pas d'écrans** : connexion, PIN, diagnostic des droits et position du serveur sont accessibles par l'API seulement. Les écrans viennent en 0.11.
- **D34 en pratique** : le code d'accord exige qu'on transmette l'opération du téléphone du serveur à celui du responsable (QR ou référence courte). Cette transmission vient avec les écrans.
- **Identité hors registre d'opérations** : l'activation d'une invitation, la connexion et le PIN écrivent directement dans les tables d'identité, qui sont journalisées mais ne passent pas par `applyOperation`. C'est voulu : ce ne sont ni de l'argent ni du stock, et elles exigent une réponse en ligne. Toutes les décisions sur l'équipe, en revanche, sont des opérations : rôle, mission, retrait, ajustement, révocation d'appareil.
- **Limites face au Super Admin et au superutilisateur PostgreSQL** : documentées dans `docs/05_Securite.md` §5, comme demandé.
- **Base de développement** : elle a été migrée en 0011 mais peuplée avant. Elle n'a donc pas les affectations de stock, et un gérant y serait refusé sur le stock. Les bases de test et de simulation sont recréées à chaque passage et sont correctes. Il faut une commande de réinitialisation de la base de développement (à ajouter en 0.11).
- **Téléphones réels** : les essais sur appareils réels sont inscrits comme **obligatoires pour valider le point D**, et un émulateur ne suffit pas.

## 8. Questions métier soumises (registre, 🟡)

- **D35** : durées et seuils de sécurité (invitation 72 h, session 30 jours, PIN, blocages, validité des accords). Recommandation : garder ces valeurs comme paramètres.
- **D36** : qui consulte le diagnostic des droits. Aujourd'hui, le patron et chacun pour soi. Recommandation : y ajouter les associés et le gérant principal pour son équipe, en lecture seule.
- **D37** : emplacements de stock du gérant principal. Recommandation : affectations explicites, créées automatiquement à sa nomination.

## 9. Reproduire

```
pnpm db:up
pnpm verify                                                   # tout, dont la simulation de non-régression
SIM_NAME=capacite pnpm sim:night                              # capacité (20 commandes par serveur)
SIM_ORDERS=6 SIM_PAUSE_MS=10000 SIM_NAME=pointe pnpm sim:night  # pointe réaliste ×10
pnpm api:build && pnpm api:start                              # API locale https://127.0.0.1:3180 (/health, /openapi.json)
```
