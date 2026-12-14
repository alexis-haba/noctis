# NOCTIS — Environnement de développement local

Décision [D30](01_Registre_decisions.md). Aucun élément de cet environnement n'est publié ni déployé. Le dépôt Git est **local**, sans dépôt distant.

## 1. Inventaire du poste (14/12/2026)

| Élément | Constat | Conséquence pour NOCTIS |
|---|---|---|
| Windows 11 Famille 10.0.26300, i7-1355U, 15,7 Go RAM, 243 Go libres | Hyperviseur actif (WSL 2 disponible, aucune distribution installée) | Docker Desktop installable (moteur WSL 2) |
| Node 20.20.2 global via nvm-windows (`C:\nvm4w`) | Utilisé par d'autres projets | **Non modifié.** NOCTIS utilise **Node 24 local au projet** (`devEngines.runtime`, téléchargé par pnpm dans `node_modules`) |
| pnpm 10.33.0 | Compatible | Épinglé (`packageManager`) |
| Git 2.55 | — | Dépôt local, hooks dans `.githooks/` (configuration locale au dépôt) |
| PostgreSQL 18 (service, port 5432) et 13 (service, port 5434) | Services d'autres projets, protégés par mot de passe | **Non utilisés, non modifiés.** NOCTIS lance ses **propres instances** à partir des binaires PG 18 |
| Docker | Absent | Repli automatique sur les binaires locaux ; à installer pour l'environnement cible (voir §4) |
| Redis | Absent | Pas nécessaire avant les files de tâches (Lot 3 ou 5) ; prévu dans Compose (profil `redis`) |
| FleetVue (`C:\Users\cecea\FleetVue*`) | Next.js et émulateurs Firebase : ports 3000, 4000, 5001, 8080, 8085, 9099, 9199, 9399 | Aucun port commun avec NOCTIS |
| EduGUI | Introuvable sur ce disque | Ports NOCTIS choisis hors des plages habituelles ; contrôle automatique `pnpm env:check` |

## 2. Ressources propres à NOCTIS

| Ressource | Valeur | Modifiable dans `.env` |
|---|---|---|
| PostgreSQL développement | `127.0.0.1:55432`, base `noctis_dev` | `NOCTIS_PG_DEV_PORT` |
| PostgreSQL test (jetable, sans fsync) | `127.0.0.1:55433`, base `noctis_test` | `NOCTIS_PG_TEST_PORT` |
| Redis (plus tard) | `127.0.0.1:56379` | `NOCTIS_REDIS_PORT` |
| API | 3180 | `NOCTIS_API_PORT` |
| Application web | 5180 | `NOCTIS_WEB_PORT` |
| Laboratoire hors ligne (0.3) | 5190 (HTTPS) | `NOCTIS_LAB_PORT` |
| Données locales | `.local/` (bases, journaux, certificats, secrets générés) — jamais versionné | — |
| Docker | projet `noctis`, conteneurs `noctis-*`, volumes `noctis_*` | — |

Toutes les bases écoutent **uniquement sur 127.0.0.1**. Le mot de passe administrateur est généré aléatoirement au premier lancement, dans `.local/secrets/`.

## 3. Commandes

| Commande | Effet |
|---|---|
| `pnpm install` | Installe les dépendances, Node 24 local et les hooks Git |
| `pnpm env:check` | Vérifie Node, Docker, PostgreSQL, Git et la disponibilité des ports |
| `pnpm db:up` / `db:down` / `db:status` | Démarre, arrête ou affiche les instances NOCTIS (Docker ou binaires locaux) |
| `pnpm db:reset` | Recrée la base de test vide |
| `pnpm verify` | Environnement, secrets, formatage, lint, typage, tests, audit des dépendances |
| `pnpm certs` | Crée l'autorité de certification locale et le certificat HTTPS du réseau local (§5) |

Les instances locales ne démarrent pas avec Windows. Après un redémarrage, lancer `pnpm db:up`.

## 4. Interventions sur le poste, à faire par toi

1. **Docker Desktop** (droits administrateur, peut demander un redémarrage) :
   - installation : `winget install Docker.DockerDesktop` ;
   - au premier lancement, choisir le moteur WSL 2 ;
   - ensuite, `pnpm db:up` bascule automatiquement sur Docker ;
   - les instances locales peuvent alors être supprimées (`pnpm db:down`, puis effacer `.local/pg`).
2. **Certificat de développement sur les téléphones** (§5) : à installer une fois par téléphone, au moment des essais.

Node 24 **ne demande aucune installation globale**.

## 5. HTTPS local pour les essais sur téléphone

Une PWA (service worker, stockage persistant, installation) exige HTTPS, sauf sur `localhost`. Pour tester sur de vrais téléphones du réseau Wi-Fi :

- `pnpm certs` crée une **autorité de certification de développement NOCTIS** :
  - la clé reste dans `.local/certs/` et ne quitte jamais le poste ;
  - l'autorité est **restreinte par contraintes de nom** aux adresses privées (10.x, 172.16–31.x, 192.168.x, 127.x) et à `localhost` : même divulguée, elle ne permettrait pas d'usurper un site public ;
  - elle signe un certificat de serveur couvrant les adresses IP actuelles du poste.
- Le certificat de l'autorité (`noctis-dev-ca.crt`, sans clé) est installé sur le téléphone :
  - **iPhone** : ouvrir le fichier → Réglages → Profil téléchargé → Installer, puis Réglages → Général → Informations → Réglages des certificats → activer la confiance totale ;
  - **Android** : Paramètres → Sécurité → Chiffrement et identifiants → Installer un certificat → Certificat CA.
- Le téléphone ouvre ensuite `https://<IP du poste>:5190`. Le pare-feu Windows demandera d'autoriser Node sur le **réseau privé** uniquement.
- **Repli Android par câble USB** (si le Wi-Fi bloque les échanges entre appareils) : `adb reverse tcp:5190 tcp:5190`, puis ouvrir `https://localhost:5190`. Le certificat de l'autorité doit être installé sur le téléphone.

Le pare-feu et le Wi-Fi restent locaux : rien n'est exposé sur Internet.
