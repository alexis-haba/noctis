# NOCTIS — Politique de sécurité du développement

Version 1.0 · 14/12/2026 · Étape 0.3. Référentiel : **OWASP ASVS 5.0, niveau 2**. Priorités (D24) : séparation des établissements, contraintes financières, traçabilité, sécurité.

## 1. Ce que l'on protège

| Bien | Pourquoi |
|---|---|
| Argent et stock de chaque club | Fraude interne, erreurs, litiges entre employés |
| Séparation des clubs | Concurrence directe entre établissements clients |
| Données personnelles | Téléphones, salaires, dettes du personnel, clients VIP |
| Comptes et sessions | Un téléphone personnel peut être prêté, perdu ou volé |
| Traçabilité | Preuve en cas d'écart, de litige ou de contrôle |
| Plateforme NOCTIS | Facturation, accès du support |

## 2. Modèle de menaces

| # | Menace | Scénario | Parades (étape) |
|---|---|---|---|
| M1 | **Club voisin** | Un utilisateur du club A tente de lire ou d'écrire des données du club B (identifiant deviné, requête modifiée) | RLS forcée et clés composites (0.5) ; contexte club fixé côté serveur à partir de la session, jamais depuis la requête (0.9) ; réponse « introuvable » ; suite d'isolation générée |
| M2 | **Employé malveillant** | Un serveur modifie un prix, efface une vente, s'attribue une remise d'argent, annule la ligne d'un collègue | Droits vérifiés côté serveur (0.10) ; prix figés et immuabilité en base (0.6) ; registre en append-only ; transfert en deux temps (D6) ; journal d'audit |
| M3 | **Téléphone prêté** | Un collègue ouvre l'application sur le téléphone d'un autre | Base locale isolée par (utilisateur, club), chiffrée ; PIN à 6 chiffres ; changement de compte sans fuite (0.12) |
| M4 | **Téléphone perdu ou volé** | Accès aux données locales ou à la session | Chiffrement local (WebCrypto, clé dérivée du PIN et d'un secret serveur) ; révocation de l'appareil ; jetons courts ; verrouillage après 5 PIN erronés (0.9) |
| M5 | **Rejeu et falsification** | Renvoi d'une opération, modification du contenu, QR forgé | Idempotence avec empreinte du contenu (0.6, prouvée en 0.3) ; QR signé (0.12) ; séquence par appareil |
| M6 | **Employé révoqué** | Il continue à saisir hors ligne après son départ | Révocation constatée à la reconnexion ; opérations tardives mises en **quarantaine**, jamais appliquées sans examen, jamais supprimées (D21) |
| M7 | **Agent de support** | Il consulte des ventes ou des salaires sans raison | Données techniques seulement ; accès métier sur **autorisation du patron**, borné en périmètre et en durée, journalisé (D19) |
| M8 | **Vol de compte** | Mot de passe deviné ou réutilisé | argon2id ; limitation des tentatives ; 2FA obligatoire pour la plateforme ; session unique (0.9) |
| M9 | **Attaques web classiques** | Injection SQL, XSS, CSRF, téléversement malveillant | Requêtes paramétrées uniquement ; CSP stricte ; pas de `innerHTML` avec des données ; jetons dans l'en-tête Authorization (pas de cookie de session pour l'API) ; validation zod |
| M10 | **Fuite par les journaux** | Mot de passe, PIN, jeton ou téléphone dans les journaux | Journalisation structurée avec masquage automatique, testée (0.9) |
| M11 | **Chaîne de dépendances** | Paquet compromis ou vulnérable | Versions exactes, fichier de verrouillage, audit dans `pnpm verify`, dépendances minimales |
| M12 | **Secrets dans le dépôt** | Clé ou mot de passe commité | Hook de pré-commit et contrôle global (0.2) ; `.local/` et `.env` ignorés |
| M13 | **Perte de données** | Panne, erreur de migration, restauration ratée | Sauvegardes, restauration par club (Lot 4) ; migrations immuables ; pas de suppression physique |

## 3. Règles

### Authentification et sessions
- **Mots de passe** : argon2id (paramètres OWASP), au moins 10 caractères, vérification contre une liste de mots de passe courants.
- **PIN** : 6 chiffres. Il déverrouille **l'appareil enregistré**, il ne remplace pas le mot de passe. 5 erreurs → mot de passe exigé.
- **Jetons** :
  - jeton d'accès court (≤ 15 min) ;
  - jeton de rafraîchissement lié à l'appareil, à rotation, avec détection de réutilisation ;
  - **une seule session active par compte** : la nouvelle révoque l'ancienne.
- **Comptes de la plateforme** : nominatifs, avec 2FA TOTP obligatoire (D19).

### Contrôle d'accès
- Un **seul point de décision** côté serveur, qui calcule les droits effectifs : rôle + missions + ajustements (D14), puis formule.
- Il est utilisé par l'API **et** par l'application des opérations synchronisées.
- Le club actif est déterminé par la session et posé dans `app.club_id` **au début de chaque transaction**, puis réinitialisé.

### Données
- **Chiffrement** :
  - TLS partout, y compris en développement sur le réseau local ;
  - chiffrement au repos à la charge de l'hébergeur (D13) ;
  - chiffrement applicatif des données locales du téléphone.
- **Données personnelles** :
  - minimisation : on ne collecte que l'utile ;
  - visibilité limitée : un salaire n'est visible que par la personne concernée et par ceux que le patron habilite ;
  - suppression des données personnelles sur demande, sans toucher aux écritures financières (pseudonymisation).

### Journalisation et audit
- **Journal d'audit métier** (append-only, en base) : qui, quoi, quand, appareil, club, valeur avant/après, motif.
- **Journaux techniques** : sans données personnelles ni secrets.

### Développement
- Aucune donnée réelle en développement : uniquement le *seed* fictif (D20).
- L'autorité de certification de développement est restreinte aux adresses privées. Sa clé ne quitte pas `.local/`.

## 4. Correspondance entre les règles de CLAUDE.md et leurs contrôles

| # | Règle | Contrôle automatique | Étape |
|---|---|---|---|
| 1 | Montants en FG entiers, volumes en ml | Type `Fg` + tests par propriétés ; colonnes `bigint`/`integer` + CHECK | 0.7, 0.5 |
| 2 | Isolation entre clubs | Suite d'isolation générée pour **chaque** table (RLS + API) ; test « aucune table métier sans RLS » | 0.5, 0.9 |
| 3 | UUIDv7 dès la saisie, idempotence | Test de rejeu et de conflit (prouvé en labo 0.3) ; contrainte d'unicité et empreinte en base | 0.6, 0.12 |
| 4 | Registre append-only | Triggers refusant UPDATE/DELETE ; test d'écriture déséquilibrée | 0.6 |
| 5 | Aucune purge d'opération non synchronisée | Tests Playwright : expiration, révocation, déconnexion, mise à jour | 0.12 |
| 6 | Droits côté serveur | Cas de contrôle de la matrice Permissions v1 rejoués par l'API et la synchronisation | 0.10 |
| 7 | Entitlements | Test « action Pro refusée en Standard » sur l'API et la synchronisation | 0.10 |
| 8 | Soirée ouverte jamais interrompue | Test d'expiration pendant une soirée | Lot 5 |
| 9 | Fuseau et date métier | Tests du passage de minuit (`domain`) | 0.7 |
| 10 | Calculs dans `domain` uniquement | Règle de lint interdisant certains imports + revue | 0.7 |
| 11 | Prix et coûts figés | Trigger d'immuabilité testé | 0.6, Lot 1 |
| 12 | Transfert d'argent en deux temps | Test « déclaré ≠ compté → écart conservé » | 0.6 |
| 13 | Stock : réservation puis sortie | Test S65 (88/12/76) | Lot 2 |
| 14 | Décisions sensibles validées par une personne | Tests : retenue, dérogation et accès du support impossibles sans validation | Lots 5, 6, 7 |
| 15 | Pas de données personnelles dans les journaux | Test de masquage | 0.9 |

## 5. Limites des protections (demandé au point B)

Les protections décrites ici visent les **utilisateurs de l'application**. Elles n'arrêtent pas tout le monde : voici, sans complaisance, ce qu'elles ne couvrent pas.

### 5.1 Super Admin applicatif (comptes de la plateforme)
- **Ce qui le contient** : il se connecte par le schéma `platform` et n'a **aucun rôle dans un club** (colonne `super_admin` = « Non » partout dans la matrice). L'API ne pose `app.club_id` pour lui que dans le cadre d'un **accès du support autorisé par le patron** (D19, Lot 7), borné en durée et en périmètre, journalisé dans `platform_audit`. Sa 2FA est obligatoire ; tant qu'elle n'est pas configurée, il ne peut rien faire d'autre.
- **Ce qui ne le contient pas** : le Super Admin règle les **paramètres versionnés** (tarifs, limites, durées, plafonds de droits). Un réglage malveillant ou erroné agit sur tous les clubs. Parade : chaque changement est versionné et journalisé ; les plafonds de droits sont contrôlés par un trigger (un ajustement ne dépasse jamais la matrice) ; mais **la justesse du paramètre relève de la gouvernance**, pas du code.
- Un Super Admin **ne peut pas** écrire dans le registre d'un club, ni modifier une opération confirmée : il n'a pas d'autre chemin que l'API, qui passe par `applyOperation` et les droits du club.

### 5.2 Superutilisateur PostgreSQL et administrateur du serveur
- **Aucune protection applicative ne résiste au superutilisateur** (`postgres`, propriétaire des tables, ou toute personne ayant la main sur le serveur ou les sauvegardes) : il peut désactiver la RLS, les triggers d'immuabilité (`session_replication_role = replica`), réécrire le journal et le registre, lire toutes les données.
- **Ce qui réduit le risque** :
  - l'application se connecte avec `noctis_app` : **NOBYPASSRLS**, sans `DELETE`, sans propriété des tables, sans droit de modifier le schéma ;
  - les migrations sont appliquées par un compte distinct, et leur **somme SHA-256** est vérifiée (une migration modifiée après coup est détectée) ;
  - chaque club peut être **exporté avec une empreinte** (`fingerprint`, 0.7) : deux empreintes prises à des moments différents révèlent une altération du passé ;
  - en production (Lot 8) : accès superutilisateur réservé, nominatif, tracé par l'hébergeur ; sauvegardes chiffrées ; journal d'audit externe (copie hors de la base).
- **Ce qui reste hors d'atteinte du code** : la détection d'une altération par le superutilisateur est **a posteriori** (comparaison d'empreintes, journaux de l'hébergeur), jamais préventive. Une chaîne de hachage du journal d'opérations (chaque opération signant la précédente) pourra être ajoutée si le besoin de preuve l'exige ; c'est noté pour le Lot 8.

### 5.3 Appareil compromis
- Un téléphone **rooté** ou dont le navigateur est compromis peut lire les données locales une fois le PIN saisi. Le chiffrement local protège contre le vol d'un appareil verrouillé, pas contre un appareil piégé pendant son usage. La révocation de l'appareil et la durée hors ligne limitée (D10) bornent l'exposition.

### 5.4 Heure du téléphone modifiée à la main (vérifié au point C)
L'heure déclarée par un téléphone **date** une saisie (date métier, rapports) ; elle ne suffit **jamais seule** à l'autoriser.
- **Double vérification** : quand une saisie arrive plus de 60 s après l'heure qu'elle déclare (saisie hors ligne, ou horloge reculée), chaque droit est vérifié à l'heure déclarée **et** à l'heure de réception par le serveur. Cela couvre le rôle, la mission, l'affectation de stock, l'ajustement et l'accord. Un droit retiré entre-temps ne peut pas être prouvé par l'heure du téléphone : la saisie part **« À vérifier »** (`RIGHTS_CHANGED`), jamais appliquée d'office et jamais perdue (D21). Une saisie légitime faite juste avant un retrait de droit est donc examinée par un responsable, comme le prévoit le contrôle n° 17 de la matrice (« Examiner »).
- **Horloge reculée sur un même téléphone** : les saisies d'un appareil sont numérotées dans l'ordre. Une saisie datée de plus de 5 min avant une saisie antérieure du même appareil est mise de côté (`CLOCK_SKEW`).
- **Horloge avancée** : une heure de plus de 10 min dans le futur est refusée (`CLOCK_SKEW`).
- **Accords D34** : un code d'accord vaut 5 min et est lié à une opération. Une confirmation vaut 15 min et est liée au contenu exact de l'opération (empreinte SHA-256). Une confirmation expirée à la réception est « À vérifier ».
- **Limite** : un appareil hors ligne ne peut pas prouver l'heure réelle d'une saisie. NOCTIS ne prétend pas la deviner ; il refuse d'en tirer un droit. Les tests sont dans `packages/db/test/clock.test.ts`.

### 5.5 Coffre local et PIN hors ligne (étape 0.11)
- Chaque compte enrôlé sur un téléphone reçoit une clé locale K (AES-GCM 256), **enveloppée par une clé dérivée du PIN** (PBKDF2-SHA-256, 600 000 itérations, sel aléatoire). Le jeton de rafraîchissement est chiffré par K ; la boîte d'envoi le sera à l'étape 0.12.
- En ligne, le **serveur fait foi** pour le PIN (compteur et blocage D35). Hors ligne, le téléphone compte lui-même les erreurs ; au 5e échec, le PIN est bloqué et seul le mot de passe, en ligne, le débloque. Un blocage n'efface rien (D21).
- **Limite** : un PIN de 6 chiffres (10⁶ possibilités) ne résiste pas à une copie du stockage du navigateur suivie d'une attaque hors ligne. Il protège contre l'usage opportuniste d'un téléphone posé sur le comptoir, pas contre une analyse du téléphone volé. Mesures compensatoires : révocation de l'appareil à distance, sessions courtes, durée hors ligne bornée (D10). Évolution possible : clé non exportable dans le matériel du téléphone (WebAuthn/passkey), à étudier après les essais sur téléphones réels.
- Téléphone emprunté : rien n'est conservé (ni jeton ni PIN) ; la session vit en mémoire et se ferme à la fin de la soirée.

### 5.6 Récupération du compte et Wi-Fi partagé (D38, D40)
- **Récupération** : le code (6 chiffres, 5 min, usage unique) est stocké haché, lié à sa demande. Au plus 5 essais par code, 3 codes par demande et 5 demandes par numéro en 15 min, soit au plus 75 essais sur un million de combinaisons. La réponse ne révèle jamais si un numéro a un compte. Le SMS reste aussi sûr que la carte SIM : un vol de SIM permet la récupération. Pour le limiter, la récupération ferme toutes les sessions, et l'ancien téléphone affiche pourquoi.
- **Procédure assistée** : elle repose sur la vérification d'identité faite **en personne** par le responsable, qui est nommé et journalisé avec son motif. Un responsable malveillant pourrait l'abuser ; le journal permet de le retrouver. Le patron et les associés en sont exclus.
- **Fournisseur simulé** : il écrit les codes en clair dans `.local/messages/` (poste de développement, hors dépôt). Il est refusé en production.
- **Wi-Fi partagé** : un attaquant présent sur le même réseau ne peut plus bloquer tout le personnel. Il ne bloque que les comptes qu'il vise (protection par compte) ; au-delà du seuil réseau, ses propres appareils inconnus sont refusés, et les téléphones habituels passent toujours. L'adresse n'est lue dans `X-Forwarded-For` que si elle vient d'un relais déclaré.

### 5.7 Synchronisation hors ligne et QR signés (étape 0.12, D43, D44)

- **Signature** : chaque saisie est signée par une clé ECDSA P-256 créée sur l'appareil et **non exportable**. Le serveur ne connaît que la clé publique, enregistrée une seule fois ; une autre clé pour le même appareil est refusée. Un QR modifié est rejeté sur l'appareil qui le lit, même hors ligne, puis par le serveur.
- **Ce que la signature ne fait pas** : elle prouve l'appareil d'origine, pas la personne. Un téléphone compromis (§5.3) peut signer ce qu'il veut. Les droits restent donc vérifiés par le serveur, et une saisie « portée » par le compte d'un autre membre est mise de côté pour examen.
- **Chiffrement local** : les saisies et le flux des changements sont chiffrés (AES-GCM) par la clé du compte, protégée par le PIN (§5.5). Sur un téléphone emprunté, la clé locale du compte n'est pas protégée par un PIN : elle protège contre la lecture directe des fichiers, pas contre l'usage du navigateur ouvert.
- **Conservation** : une saisie non confirmée n'est jamais effacée, y compris en cas de révocation, de déconnexion, de remplacement de session ou de mise à jour (D21). Les saisies d'un appareil révoqué sont reçues et mises en quarantaine.
- **QR** : il contient la saisie en clair (pas de secret, pas de jeton). À montrer seulement à un collègue du club.

## 6. Signaler un problème de sécurité

Pendant le développement, une faille découverte est notée immédiatement dans `docs/tests/securite.md` (date, gravité, correction) et corrigée avant la suite du lot. Une faille critique interrompt le lot.
