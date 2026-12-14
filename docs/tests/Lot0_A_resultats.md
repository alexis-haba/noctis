# Lot 0 — Point de validation A (étapes 0.2 à 0.4) : résultats

Date : 14/12/2026. Poste : Windows 11, Node 24.24.0 (local au projet), PostgreSQL 18.3 (instances NOCTIS), Chromium 160 (sans interface).

## 0.2 — Socle du dépôt et environnement

| Critère | Résultat | Preuve |
|---|---|---|
| Clone vierge → `pnpm install` → `pnpm verify` sans intervention | ✅ | Clone dans un dossier temporaire : installation en 4 s, vérification complète verte (avec d'autres ports, voir ligne suivante) |
| `pnpm db:up` démarre les bases ; `pnpm db:reset` < 30 s | ✅ | Création des instances : 25 s la première fois, puis démarrage en 2 s ; réinitialisation de la base de test en **0,5 s** |
| Un secret dans un fichier suivi est détecté au pré-commit | ✅ | Commit d'un fichier contenant `password = "…"` **refusé** par le hook ; 8 tests unitaires du détecteur |
| Versions épinglées ; mauvaise version → message clair | ✅ | `node scripts/check-env.mjs` avec Node 20 → « Node 24 attendu (lancer via pnpm) », code de sortie 1 |
| Isolation des autres projets | ✅ | Node global (20) inchangé ; services PostgreSQL 5432/5434 non touchés ; aucun port commun avec FleetVue ; ports configurables (preuve : le clone a tourné en parallèle sur 55442/55443) |

## 0.3 — Conventions, sécurité, preuve technique hors ligne

| Critère | Résultat | Preuve |
|---|---|---|
| Chaque règle de CLAUDE.md est reliée à un contrôle | ✅ | [05_Securite.md §4](../05_Securite.md) (15 règles → contrôle et étape) |
| Audit des dépendances dans `pnpm verify` | ✅ | « No known vulnerabilities found » |
| Documents relus et validés par toi | ⏳ | [04_Conventions.md](../04_Conventions.md), [05_Securite.md](../05_Securite.md), [ADR](../adr/README.md) |
| Essai automatisé : saisie hors ligne → arrêt brutal → réouverture → envoi → 3 envois = 1 effet | ✅ | `pnpm test:e2e` : **13/13 étapes**, 4 exécutions consécutives sans échec (détail ci-dessous) |
| Fiche d'essai sur téléphones réels prête | ✅ | [0.3-fiche-essai-telephone.md](0.3-fiche-essai-telephone.md) |
| Fiche remplie sur Android et iPhone | ⏳ | Nécessite tes téléphones (voir la démonstration) |
| HTTPS local pour les téléphones | ✅ | Autorité de développement restreinte aux adresses privées ; preuve : un certificat `example.com` signé par elle est **rejeté** (« permitted subtree violation ») |

**Détail de l'essai de bout en bout** (Chromium réel, HTTPS, profil persistant) :

1. Serveur HTTPS local démarré.
2. PWA chargée ; service worker actif et contrôlant la page.
3. Stockage persistant demandé (non accordé sans interface : normal).
4. Serveur coupé : la PWA se recharge depuis le cache.
5. 3 opérations saisies sans serveur, gardées sur l'appareil.
6. Navigateur **tué** (`taskkill /F`).
7. Réouverture sans serveur : les 3 opérations sont présentes.
8. Retour du serveur : envoi, 3 reçues, 3 sur le serveur.
9. Réponse coupée **après** validation du serveur : l'opération reste « Envoyée » ; le serveur l'a enregistrée.
10. Nouvel envoi : « Reçue », **aucun second effet** (4 opérations sur le serveur).
11. Même opération envoyée 3 fois en parallèle : aucun effet supplémentaire.
12. Même identifiant avec un montant modifié : **refusé** (conflit).
13. Capacités relevées : Background Sync, Web Locks, WebCrypto et BroadcastChannel disponibles sur Chromium ; quota de 10 Go.

**Constats pour l'étape 0.12 :**
- **Libellé « Envoyée »** : une opération pour laquelle une tentative a échoué s'affiche « Envoyée » et non « Sur ce téléphone ». Pour un serveur en salle, c'est trompeur. Il faut garder « Sur ce téléphone » tant qu'aucun accusé n'est reçu, et ajouter un sous-état « dernière tentative à HH:MM ».
- **Stockage persistant** : il n'est pas accordé automatiquement. Sur iPhone, l'installation sur l'écran d'accueil sera exigée (déjà prévu).
- **Bibliothèque de certificats** : `@peculiar/x509` n'a pas d'extension de contraintes de nom. Elle est construite par ASN.1 : sans conséquence, mais c'est un point de maintenance.

## 0.4 — Modèle de données conceptuel

| Critère | Résultat | Preuve |
|---|---|---|
| Chaque fiche S01–S80 reliée à une structure ou marquée « hors données » | ✅ | [07_Modele_donnees.md §16](../07_Modele_donnees.md) : 78 fiches reliées, 2 « hors données » (S37 interface, S78 processus) ; annexes A–G couvertes |
| Chaque faille du §4 de l'harmonisation a sa correction | ✅ | §15 : 16 corrections |
| Mouvements d'argent et de stock en écritures équilibrées | ✅ | §7 : 28 types de comptes ; C1 (29/6/23), C2 (380 000), S65 (88/12/76) et S70 vérifiés à la main en écritures |
| `club_id` partout, exemptions justifiées | ✅ | §14 |
| Modèle validé par toi | ⏳ | Point de validation A |

## Anomalies et corrections faites en cours de route

| Problème | Correction |
|---|---|
| `engines` + `engine-strict` bloquaient pnpm, qui tourne sous le Node global 20 | Retrait : `devEngines.runtime` et `env:check` font le contrôle |
| TypeScript 7.0 incompatible avec typescript-eslint | TypeScript 6.0 ([ADR 0003](../adr/0003-typescript-6.md)) |
| `pg_ctl start` bloquait le script sous Windows (sorties héritées) | Sorties ignorées au démarrage |
| Test de fuseau dépendant de la locale (« 23 h ») | Lecture par `formatToParts` |
| Propriété de paramètre TypeScript non exécutable par Node | Règle `erasableSyntaxOnly` respectée |
