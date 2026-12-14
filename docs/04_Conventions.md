# NOCTIS — Conventions de développement

Version 1.0 · 14/12/2026 · Étape 0.3. S'applique à tout le code du dépôt. Les règles qui ne peuvent jamais être contournées sont dans [CLAUDE.md](../CLAUDE.md). La sécurité est dans [05_Securite.md](05_Securite.md).

## 1. Organisation du dépôt

| Dossier | Rôle | Règle de dépendance |
|---|---|---|
| `packages/domain` | Règles métier **pures** : calculs, validations, machines à états, schémas zod | Ne dépend de **rien**, sauf zod. Pas d'entrées-sorties, pas d'horloge implicite, pas d'aléa implicite |
| `packages/sync` | Protocole hors ligne : boîte d'envoi, enveloppes d'opérations, QR, transports | Dépend de `domain` |
| `packages/db` | Migrations SQL, RLS, accès aux données | Dépend de `domain` |
| `packages/ui` | Design system (jetons G2, composants) | Ne dépend d'aucun paquet métier |
| `apps/api` | API NestJS : modules par domaine métier | Dépend de `domain`, `db`, `sync` |
| `apps/web` | PWA React | Dépend de `domain`, `sync`, `ui` |
| `labs/*` | Expériences **jetables** | Rien de production n'en dépend |
| `scripts/` | Outils de développement | — |
| `infra/` | Docker Compose local (plus tard : infrastructure, sur accord D26) | — |

Un module de l'API correspond à un domaine (`clubs`, `team`, `nights`, `orders`, `cash`, `stock`, `ticketing`, `billing`…). Un domaine n'écrit **jamais** dans les tables d'un autre domaine : il appelle son service.

## 2. Langue et nommage

- **Interface** : français, avec uniquement les termes officiels ([harmonisation §5](03_Harmonisation.md)). Les messages sont centralisés, jamais écrits en dur dans les composants.
- **Code** : anglais, selon le glossaire. Un nouveau terme métier est ajouté **d'abord** au glossaire.
- **TypeScript** : `camelCase` pour les variables et fonctions, `PascalCase` pour les types et composants, `SCREAMING_SNAKE` pour les constantes globales. Fichiers en `kebab-case.ts`.
- **SQL** : tables au singulier en `snake_case` (`order_line`), clés `id`, clés étrangères `<table>_id`, horodatages `<verbe>_at` (`created_at`, `confirmed_at`), montants `<nom>_fg` (`bigint`), volumes `<nom>_ml` (`integer`).
- **Commentaires et documentation** : en français.

## 3. Règles de code

- **TypeScript strict** : `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`. Pas de `any` (lint `strictTypeChecked`).
- **Argent** : type `Fg` (entier, `bigint` en base, entier sûr en JavaScript, vérifié). Aucun `number` flottant, aucune division sans règle d'arrondi explicite. Toute répartition passe par la fonction de `domain` qui préserve le total.
- **Temps** :
  - aucune lecture directe de l'horloge dans `domain` : l'heure est passée en paramètre ;
  - stockage en UTC (`timestamptz`) ;
  - affichage et date métier en `Africa/Conakry`.
- **Identifiants** : UUIDv7 générés à la saisie, jamais d'identifiant séquentiel exposé. Exception : les numéros lisibles (#N, reçus) attribués par le serveur (D12).
- **Erreurs** : format unique `{ code, message (fr), details? }`. Les codes sont stables (`CASH_INSUFFICIENT`, `RIGHT_DENIED`…). Une ressource d'un autre club donne « introuvable », jamais « interdit ».
- **Validation** : toute entrée externe (API, synchronisation, QR, fichier) est validée par un schéma zod **côté serveur**, même si le client l'a déjà validée.
- **Pas de suppression physique** de données métier. On utilise des états, des contre-passations et des archivages.
- **Dépendances** : versions exactes (`save-exact`). Toute nouvelle dépendance doit être justifiée (maintenance, licence, taille) et ne présenter aucune vulnérabilité critique.

## 4. Base de données

- Migrations SQL **versionnées et immuables** (`packages/db/migrations/NNNN_description.sql`). On corrige une migration appliquée par une **nouvelle** migration.
- Chaque table métier porte `club_id`. Elle a une clé primaire composite ou une contrainte unique `(club_id, id)`, et des clés étrangères composites. La RLS est **activée et forcée**.
- Les règles financières et de stock **critiques** sont aussi des contraintes en base (CHECK, triggers d'immuabilité, écritures équilibrées). La base est le dernier rempart.
- L'application se connecte avec un rôle **sans** `BYPASSRLS` ni droit de propriétaire sur les tables.

## 5. Tests attendus par type de changement

| Changement | Tests obligatoires |
|---|---|
| Règle de calcul (`domain`) | Exemples chiffrés du cahier + tests par propriétés (invariants) |
| Table ou migration | Isolation entre clubs (générée) ; contraintes (cas refusés) ; immuabilité si financier |
| Endpoint ou opération synchronisée | Droits (autorisé, refusé, autre club) ; idempotence (rejeu, conflit) ; validation |
| Écran | Rendu des 3 états (Confirmé, En attente, Hors ligne) ; accessibilité (contraste, cibles de 48 px, libellés) |
| Comportement hors ligne | Essai Playwright avec coupure réseau, plus une ligne dans la fiche d'essai téléphone si la plateforme compte |

Les tests d'intégration utilisent la base de **test** réelle (port 55433), avec la RLS, et **jamais** de simulation de la base pour les règles d'isolation.

## 6. Définition de « terminé »

Une fonctionnalité est terminée quand :

1. `pnpm verify` est vert : environnement, secrets, formatage, lint, typage, tests, audit des dépendances ;
2. ses critères de la [feuille de route](02_Feuille_de_route.md) sont couverts par des tests, ou par un essai manuel consigné ;
3. les résultats sont consignés dans `docs/tests/` ;
4. le registre ou le glossaire est à jour si un terme ou une règle a été précisé ;
5. elle est commitée localement, avec un message en français.

## 7. Git

- **Dépôt local uniquement** (D26) : aucun dépôt distant.
- **Branche** `main`. Les travaux risqués se font sur une branche locale.
- **Commits** petits et cohérents. Message en français : « Lot X.Y : … » + détail.
- **Hook de pré-commit** : détection de secrets. Il ne doit jamais être contourné.
- **Ne sont jamais commités** : `.env`, `.local/`, certificats, clés, données réelles.

## 8. Enregistrements de décisions d'architecture (ADR)

Tout choix technique structurant fait l'objet d'une fiche dans [docs/adr/](adr/) : contexte, décision, conséquences. Une fiche n'est pas modifiée : elle est **remplacée** par une nouvelle.
