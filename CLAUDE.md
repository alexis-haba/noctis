# CLAUDE.md — NOCTIS

SaaS de gestion de boîtes de nuit (Guinée d'abord). PWA hors ligne d'abord : les serveurs utilisent leur téléphone personnel, les gérants un grand écran.
Langue de travail avec le fondateur : **français**.

## Documents de référence (à lire avant toute fonctionnalité)

- [docs/00_Rapport_analyse_NOCTIS.md](docs/00_Rapport_analyse_NOCTIS.md) : analyse complète, contradictions, failles SQL, architecture.
- [docs/01_Registre_decisions.md](docs/01_Registre_decisions.md) : décisions D1–D30. **Une décision ✅ fait foi** ; elle prime sur les sources d'origine.
- [docs/03_Harmonisation.md](docs/03_Harmonisation.md) : contradictions tranchées, vocabulaire officiel et **glossaire FR→EN du code**.
- [docs/02_Feuille_de_route.md](docs/02_Feuille_de_route.md) : lots, périmètre et critères de validation.
- Sources d'origine (lecture seule, ne jamais les modifier) : `C:\Users\cecea\Downloads\NOCTIS_Projet_complet\NOCTIS\`
  - `02_Conception/NOCTIS_Cahier_des_charges_v1.md` : fiches S01–S80 et annexes A–G (règle métier de référence) ;
  - `02_Conception/NOCTIS_Permissions_v1.xlsx` : matrice des droits (source de vérité des permissions) ;
  - `02_Conception/NOCTIS_Parcours_v1.html` : écrans E01–E55 ;
  - `04_PostgreSQL/` : schéma v0.1 (point de départ, à refondre) ;
  - `06_Images/` : maquettes. Références : **G2 (036–088)** pour les jetons, **G3 (089–174)** pour les mises en page. G1 (001–035, 175–178) est obsolète.

Ordre de priorité en cas de conflit : registre des décisions > harmonisation > cahier v1 > matrice des permissions > parcours > maquettes > documents 01–07 > SQL v0.1.

## Règles de travail

- **Avancer lot par lot, fonctionnalité par fonctionnalité.** Ne pas commencer un lot sans validation écrite du fondateur. Pas de code avant que le lot en cours soit ouvert.
- Toute ambiguïté métier devient une nouvelle entrée du registre (Dxx), au lieu d'une supposition silencieuse.
- **Ne rien publier, ne rien déployer** (pages web, hébergement, magasins d'applications, dépôts publics) sans accord explicite (D26).
- Commit uniquement sur demande. Jamais de secrets dans le dépôt.
- Les exemples chiffrés du cahier (« Recette ») deviennent des tests automatisés.

## Économie de tokens (consigne permanente du fondateur)

- **Communication** : réponses brèves et directes ; pas d'introduction, de reformulation des consignes, de rappel des décisions validées ni de long rapport intermédiaire ; ne pas redemander une autorisation déjà donnée.
- **Analyse** : lire uniquement les fichiers et sections utiles, avec des recherches ciblées ; ne pas relire la documentation déjà analysée sans changement pertinent ; limiter les sorties de terminal ; ne pas afficher de fichiers entiers ; pas de documentation superflue ni de modification hors périmètre ; réutiliser l'existant.
- **Tests** : tests ciblés pendant le développement ; `pnpm verify` complet aux étapes importantes et avant chaque commit ; pas de simulation lourde répétée sans justification ; ne rapporter que les erreurs utiles ; ne recapturer que les écrans modifiés.
- **Autonomie** : une mission validée est menée jusqu'au bout. S'interrompre seulement pour une décision métier indispensable, une opération sensible soumise à autorisation ou un vrai blocage.
- **Compte rendu de fin de mission** (150 mots environ au maximum) : Réalisé · Tests · Problèmes restants · Commit · Prochaine étape.
- **Règle fondamentale** : l'économie ne compromet jamais la qualité du code, la sécurité, les règles métier, l'intégrité financière, les tests indispensables ni la fiabilité hors ligne.

## Stack (validée, D25 ; schéma : D24 ; environnement : D30)

Monorepo pnpm + Turborepo, TypeScript strict.

- `apps/web` : React + Vite + PWA (Workbox), IndexedDB (Dexie), TanStack Query ;
- `apps/api` : NestJS (monolithe modulaire) ;
- `packages/domain` : règles de calcul pures partagées client/serveur et schémas zod ;
- `packages/sync` : boîte d'envoi, protocole, QR ;
- `packages/ui` : design system ;
- `packages/db` : migrations SQL, RLS, Drizzle ;
- PostgreSQL 16+, Redis + BullMQ, SSE/WebSocket pour réveiller les appareils ;
- Tests : Vitest (dont tests par propriétés), intégration sur un vrai PostgreSQL avec RLS, Playwright (coupures réseau).

## Invariants non négociables

1. **Montants** en `bigint`, en francs guinéens entiers (aucun flottant). **Volumes** en ml entiers. Une répartition préserve toujours le total.
2. **Isolation** : chaque table métier porte `club_id`, avec des clés composites `(club_id, id)` et une **RLS** activée (`app.club_id`). Le schéma `plateforme` est séparé. Toute fonctionnalité ajoute ses tests d'accès croisé.
3. **Identité et idempotence** : chaque opération ou entité reçoit un **UUIDv7 dès sa saisie**, sur l'appareil, même hors ligne. Il est permanent et jamais réattribué (D12). Chaque écriture passe par le journal d'opérations : même clé et même contenu → même résultat ; même clé et contenu différent → refus.
4. **Registre append-only** pour l'argent et le stock (écritures de compte à compte). Pas d'`UPDATE` ni de `DELETE` sur une opération confirmée : on corrige par contre-passation, avec auteur et motif.
5. **Aucune opération non synchronisée n'est supprimée automatiquement** (D21) : purge locale seulement après accusé de réception du serveur, quel que soit l'événement (expiration, révocation, déconnexion, mise à jour).
6. **Droits vérifiés côté serveur** (rôle, mission, comptoir, titulaire de la ligne, gérant d'origine, formule), y compris au moment de la synchronisation. L'interface ne fait que masquer.
7. **Entitlements** : chaque fonctionnalité Pro est contrôlée par la formule active, et jamais codée en dur.
8. **Expiration** : une soirée ouverte n'est jamais interrompue (D22). Tarifs, limites, essai, grâce et périodes sont des paramètres versionnés du Super Admin (D2, D23).
9. Fuseau `Africa/Conakry` ; la **date métier est celle de la soirée**. On conserve l'heure réelle de l'appareil, l'heure serveur et le décalage.
10. Calculs d'attendu (caisse, stock) **uniquement dans `packages/domain`** (formules C1/C2 du rapport).
11. Prix, coût et remise **figés** sur la ligne au moment de la commande ; le coût est figé sur chaque sortie de stock (D17).
12. **Transfert d'argent en deux temps** : remise déclarée, puis réception confirmée avec le montant compté. D'ici là, l'argent est « en transit » au nom de l'émetteur. Un écart est examiné, jamais corrigé en silence (D6).
13. **Stock** : réservation à l'acceptation, sortie à la remise physique ; le paiement ne déclenche jamais de sortie (D16).
14. **Aucune décision sensible automatique** : retenues sur salaire, dérogations de billetterie et accès du support aux données métier exigent une validation humaine nommée et journalisée. L'accès du support exige l'**autorisation du patron** (D8, D18, D19).
15. Aucune donnée personnelle (téléphone, salaire, client) dans les journaux techniques, ni dans les messages d'erreur.

## Vocabulaire des états (interface)

`Confirmé` · `En attente` · `Hors ligne`. Détail d'un envoi : `Sur ce téléphone` → `Envoyée` → `Reçue` → (`À vérifier`).
Ne jamais afficher « reçue », « payée » ou « remise » avant la confirmation du serveur.

## Rôles

Super Admin · Patron (associé = variante) · Gérant principal · Gérant · Serveur.
Ouverture, billetterie et magasin sont des **missions** temporaires, pas des rôles.

## Identité visuelle (D5, remplacée par D55 Nuit Indigo)

- Logo **hibou D6** (conserver tel quel) ; nom NOCTIS.
- Police **Manrope**.
- Référence : planches Nuit Indigo (`Downloads/NOCTIS-Nuit-Indigo`, `…-Authentification`). Jetons dans `packages/ui/src/styles.css` : fond `#080610`, surfaces `#151123`, contour `#393249`, texte `#F8F7FC`, action violet → fuchsia, Menthe (confirmé), Ambre (en attente), Corail (hors ligne / erreur), or pour le VIP. Photo d’accès : `make-ambiance.ts`.
- Thème sombre nocturne, néon atténué, cibles tactiles ≥ 48 px, contraste AA. Mobile pour le serveur ; barre latérale et vue liste + détail pour le grand écran.

## Conventions de code

- Interface et messages utilisateurs en **français**, avec uniquement les termes officiels. Code, identifiants, tables et colonnes en **anglais**, selon le glossaire de [docs/03_Harmonisation.md](docs/03_Harmonisation.md) §5 (soirée → `night`, comptoir → `counter`, poste → `shift`, facture → `tab`, remise → `delivery`, remise d'argent → `cash_handover`, registre → `ledger`…). Un nouveau terme s'ajoute d'abord au glossaire.
- Migrations SQL versionnées, jamais modifiées après application.

## Commandes

Toujours via `pnpm` (Node 24 local au projet ; le Node global reste en 20).

- `pnpm install` puis `pnpm env:check` : installation et contrôle de l'environnement (ports réservés d'EduGUI et FleetVue refusés).
- `pnpm db:up` / `pnpm db:down` / `pnpm db:status` : instances PostgreSQL 18 NOCTIS (dev 55432, test 55433), dans `.local/pg/`.
- `pnpm db:migrate` / `pnpm db:seed` : base de développement migrée et remplie (D31). Variantes `:test`. `pnpm db:reset` recrée la base de test vide.
- `pnpm verify` : vérification complète (secrets, formatage, lint, typage, tests dont l'intégration PostgreSQL, vulnérabilités).
- `pnpm sim:night` : simulation d'une soirée complète des trois clubs (`SIM_ORDERS`, `SIM_PAUSE_MS`, `SIM_NAME`) ; résultats dans `.local/sim/`.
- `pnpm lab:offline` / `pnpm test:e2e` : labo de preuve hors ligne (étape 0.3).
- `pnpm api:start` : API locale (https://127.0.0.1:3180, base de développement) ; `pnpm api:build` compile seulement.
- Écriture métier : **uniquement** par `applyOperation` (`packages/db/src/engine`). Nouvelle table club : `club.secure_table()` dans une nouvelle migration.
