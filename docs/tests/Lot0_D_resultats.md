# Lot 0 — point D, étape 0.11 : interfaces d'accès (résultats intermédiaires)

*15/12/2026. Étape 0.11 réalisée. L'étape 0.12 (synchronisation hors ligne et QR) reste à faire avant la validation du point D. Rien n'est déployé ni publié (D26).*

## 1. Ce qui est livré

| Élément | Contenu |
|---|---|
| Design system `packages/ui` | Jetons G2 (Minuit, violet #9747FC, Menthe, Ambre, Corail), police Manrope servie localement, logo D6 vectoriel, 47 icônes au trait. Composants : boutons, champs (téléphone +224, mot de passe avec œil et jauge, code à 6 chiffres), case à cocher, pavé PIN, cartes, listes, badges d'état, étapes d'envoi, montants, bandeaux, état vide, squelette, dialogue de confirmation, notifications, segments, onglets, avatar, navigation basse, barre latérale. |
| Application `apps/web` | PWA (manifeste et service worker), routeur hors ligne, écrans de la section 3, coque téléphone (navigation basse) et grand écran (barre latérale), catalogue vivant des composants (`#/catalogue`). |
| Coffre local `packages/sync` | Clé de l'appareil protégée par le PIN (PBKDF2 + AES-GCM), jeton chiffré, compteur d'erreurs hors ligne, blocage après 5 erreurs, rien n'est effacé (D21). |
| API | Code distinct `SESSION_REPLACED` ; `replacedOtherDevice` à la connexion ; aperçu d'invitation `POST /auth/invitation` (migration 0013) ; `POST /auth/recovery` (réponse honnête, D38). |
| Visuels | Icônes de l'application générées depuis le seul tracé D6, au modèle de la planche 040. Photo d'ambiance de la maquette 043 **séparée de son logo** : le logo imprimé est effacé, et le logo D6 vectoriel est superposé, net à toute résolution. |

## 2. Exigences d'expérience : comment elles sont tenues

| Exigence | Réalisation |
|---|---|
| Identité D6, couleurs, typographie | Un seul tracé du logo pour les icônes, les écrans et le catalogue ; jetons G2 ; Manrope locale (fonctionne hors ligne). |
| Pas d'élément provisoire | Plus aucun pictogramme provisoire. Les images viennent des maquettes 040 et 043. |
| Animations discrètes, transitions | Entrée des écrans par glissement de 16 px (sens inversé au retour) ; apparition des icônes ; respect de « réduire les animations » du téléphone. |
| Retour immédiat | Bouton « occupé » pendant l'envoi ; points du PIN qui se remplissent ; secousse et vibration sur erreur ; notifications de confirmation. |
| Clavier numérique pour le PIN | Pavé 3 × 4 de 68 px (pouce) ; clavier physique accepté ; le code 2FA ouvre le clavier numérique du téléphone (`inputmode=numeric`, `one-time-code`). |
| Erreurs dans les formulaires | Message sous le champ concerné, avec icône (numéro, mot de passe, confirmation, PIN, essais restants, blocage avec compte à rebours). |
| Petits et grands écrans | Vérifié à 320 px, 412 px (Pixel 7) et 1440 px. Aucune barre de défilement horizontale (mesurée). |
| Cibles tactiles | 48 px minimum ; 56 à 68 px pour les actions principales. |

## 3. Captures réelles

Les captures viennent de Chromium, qui parcourt l'application servie en HTTPS local et branchée sur l'API et la base de développement. Elles sont dans [point-D/captures/](point-D/captures/). On les régénère avec `pnpm demo:captures`.

| Écran demandé | Captures |
|---|---|
| Connexion sur ordinateur | [01](point-D/captures/01-connexion-ordinateur.png), avec ses erreurs : [01b](point-D/captures/01b-connexion-ordinateur-erreurs.png) |
| Connexion sur mobile | [02](point-D/captures/02-connexion-mobile.png), identifiants refusés : [02b](point-D/captures/02b-connexion-mobile-refus.png), petit téléphone de 320 px : [02c](point-D/captures/02c-connexion-petit-telephone.png) |
| Activation par invitation | Code : [03a](point-D/captures/03a-activation-code.png) ; invitation : [03](point-D/captures/03-activation-invitation.png) ; erreurs : [03b](point-D/captures/03b-activation-erreurs.png) ; prête : [03c](point-D/captures/03c-activation-prete.png) |
| Création et confirmation du PIN | [04a](point-D/captures/04a-pin-creation.png), [04b](point-D/captures/04b-pin-confirmation.png), codes différents : [04c](point-D/captures/04c-pin-confirmation-differente.png), enregistré : [04d](point-D/captures/04d-pin-enregistre.png) |
| Déverrouillage par PIN | [05](point-D/captures/05-deverrouillage-pin.png), erreur et essais restants : [05b](point-D/captures/05b-deverrouillage-erreur.png) |
| Mot de passe oublié | [06](point-D/captures/06-mot-de-passe-oublie.png), réponse actuelle : [06b](point-D/captures/06b-mot-de-passe-oublie-reponse.png) |
| Téléphone emprunté | Case cochée : [07a](point-D/captures/07a-telephone-emprunte-connexion.png) ; écran : [07](point-D/captures/07-telephone-emprunte.png) ; accueil : [07b](point-D/captures/07b-telephone-emprunte-accueil.png) |
| Session remplacée | [08](point-D/captures/08-session-remplacee.png). C'est l'ancien téléphone, après la connexion sur le téléphone emprunté. |
| Connexion hors ligne | [09](point-D/captures/09-connexion-hors-ligne.png), déverrouillage hors ligne : [09b](point-D/captures/09b-deverrouillage-hors-ligne.png), session hors ligne : [09c](point-D/captures/09c-accueil-hors-ligne.png) |
| Double authentification du Super Admin | Code : [10](point-D/captures/10-double-authentification.png) ; espace plateforme : [10b](point-D/captures/10b-plateforme.png) ; première configuration avec QR : [10c](point-D/captures/10c-configuration-2fa.png)* |
| Sessions et appareils | [11](point-D/captures/11-sessions-ordinateur.png), [11b](point-D/captures/11b-appareils-ordinateur.png) |
| Catalogue des composants | [12](point-D/captures/12-catalogue-composants.png) |

\* La clé 2FA visible sur la capture 10c appartient à un compte fictif local dont la configuration n'a pas été terminée. Elle est régénérée à chaque configuration et a été effacée après la capture (`demo:setup`) : elle ne permet aucun accès.

## 4. Comparaison maquettes ↔ interfaces

Les planches sont dans [point-D/comparaisons/](point-D/comparaisons/) : maquette à gauche (cadrage seul, sans retouche), capture réelle à droite.

| Planche | Maquette | Écarts volontaires |
|---|---|---|
| [Connexion ordinateur](point-D/comparaisons/01-connexion-ordinateur.png) | 043 | Photo identique, logo D6 vectoriel séparé ; case « Téléphone emprunté » ajoutée (D35, d'après 161). |
| [Connexion mobile](point-D/comparaisons/02-connexion-mobile.png) | 162 | Violet G2 et logo D6 au lieu du magenta de G3 (règle d'harmonisation : G2 pour les jetons). |
| [Activation](point-D/comparaisons/03-activation.png) | 164 | Les deux écrans réunis en un ; pas de code SMS (D11 : SMS réservés à la récupération) ; mot de passe de 15 caractères minimum, avec jauge (D35). |
| [Création du PIN](point-D/comparaisons/04-creation-pin.png) | 042 | Conforme ; étape de confirmation ajoutée. |
| [Déverrouillage](point-D/comparaisons/05-deverrouillage.png) | 162 | **6 chiffres** (D11) au lieu de 4 ; essais restants affichés. |
| [Mot de passe oublié](point-D/comparaisons/06-mot-de-passe-oublie.png) | 042 | Conforme ; l'envoi du SMS attend D38. |
| [Téléphone emprunté](point-D/comparaisons/07-telephone-emprunte.png) | 169 | Pas d'interrupteur : le mode est choisi à la connexion. La fermeture de l'autre session est signalée **après** la connexion, voir la question ci-dessous. |
| [Session remplacée](point-D/comparaisons/08-session-remplacee.png) | 128 | La maquette montre le nouvel appareil ; l'interface montre aussi l'ancien. |
| [Connexion hors ligne](point-D/comparaisons/09-connexion-hors-ligne.png) | 162 | Conforme (badge « Hors ligne », « Connexion requise pour changer de compte »). |
| [Sessions, grand écran](point-D/comparaisons/10-sessions.png) | 057 | Même barre latérale et même élément actif ; vue « mes sessions ». Le tableau plateforme complet viendra avec le module Super Admin. |

## 5. Tests et vérification

`pnpm verify` est **entièrement vert** : environnement, secrets, formatage, lint, typage, tests (dont l'intégration PostgreSQL) et dépendances.

| Paquet | Tests | Nouveautés de l'étape |
|---|---|---|
| domaine | 49 | — |
| moteur (`packages/db`) | 77 | — |
| coffre local (`packages/sync`) | 5 | Bon PIN ; blocage à 5 erreurs, y compris pour le bon PIN ensuite, sans rien effacer ; remise à zéro ; refus d'oublier un compte avec des saisies en attente ; PIN invalide. |
| API | 43 | `SESSION_REPLACED` (3 tests mis à jour) ; aperçu d'invitation sans numéro de téléphone ; mot de passe oublié. |
| Parcours de bout en bout (Chromium) | 31 captures | Chaque capture est une étape réelle : activation, PIN, déverrouillage en ligne et hors ligne, téléphone emprunté, remplacement de session, 2FA. |

## 6. Démonstration locale

```
pnpm api:start          # API locale https://127.0.0.1:3180 (base de développement)
pnpm demo:setup         # comptes fictifs, mots de passe générés dans .local/demo/comptes.json
pnpm web:build
pnpm demo:web           # https://127.0.0.1:5180
```

Les identifiants de démonstration sont dans `.local/demo/comptes.json`, hors dépôt. Pour essayer sur un téléphone du réseau local, ajoutez `NOCTIS_WEB_HOST=0.0.0.0` et installez sur le téléphone le certificat `noctis-dev-ca.crt` (D30). Ce serveur n'est jamais exposé à Internet.

## 7. Limites et suites

- **Essais sur Android et iPhone réels** : indispensables avant la validation définitive du point D. Ils porteront sur l'installation de la PWA, le clavier numérique, la vibration, le mode avion, la fermeture forcée et le rendu à la lumière d'une salle.
- **Étape 0.12** : boîte d'envoi chiffrée, synchronisation, QR signés, fermeture forcée, changement de téléphone, reprise après coupure, doublons. L'écran « Session remplacée » affichera alors le nombre réel de saisies en attente ; il n'y en a aucune à l'étape 0.11.
- **Relais local** : l'API voit toutes les requêtes venir du serveur de démonstration. La limitation des tentatives par adresse IP y est donc commune à tous les téléphones de la démonstration. C'est à régler avec l'hébergement (D13).
- **Coffre local** : voir [05_Securite.md](../05_Securite.md) §5.5. Le PIN protège contre l'usage opportuniste du téléphone, pas contre une analyse d'un téléphone volé.

## 8. Questions pour le fondateur

1. **D38 — Mot de passe oublié** : quel fournisseur SMS, quel parcours, et quel repli sans SMS ? Le détail est dans le registre.
2. **Téléphone emprunté (maquette 169)** : la maquette demande une confirmation « Remplacer la session » **avant** de fermer l'autre téléphone. Aujourd'hui, la connexion ferme l'autre session (S06) et le signale ensuite. Faut-il ajouter cette étape de confirmation ? Elle demande un aller-retour de plus à la connexion.
