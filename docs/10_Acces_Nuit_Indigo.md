# 10 · Écrans d'accès Nuit Indigo

Date : 21/12/2026. Source (lecture seule) : `Downloads/NOCTIS-Nuit-Indigo-Authentification`. Elle contient 20 écrans × 2 formats, la photo originale `Visuels/Nuit-Indigo.png` et `Integration.md`.
Captures réelles : `docs/tests/auth-indigo/avant` et `docs/tests/auth-indigo/apres`. Chacun de ces dossiers contient 38 captures (ordinateur 1440 px, téléphone 390 px et 320 px) produites par `apps/web/scripts/capture.ts`.

## 1. Ce qui a été intégré (graphique uniquement)

- **Coque commune** `AuthLayout`, utilisée par toutes les pages d'accès :
  - **grand écran** : photo à 55 % (46 % entre 900 et 1120 px), logo D6 vectoriel en haut, filet ambre, « La nuit sous contrôle. » et signature ; formulaire de 430 px au plus ; « Assistance » en haut à gauche et pastille de connexion à droite ;
  - **téléphone** : bandeau photo fondu dans le fond, logo et signature (bandeau réduit sur les écrans d'état et à 320 px) ; « Assistance » en bas, à portée du pouce.
- **Photo** : versions WebP produites par `apps/web/scripts/make-ambiance.ts` (1 400 px = 55 Ko, 800 px = 28 Ko, contre 1,8 Mo pour l'original). Un voile indigo léger l'harmonise avec les tableaux de bord. Elle est mise en cache par la PWA et disponible hors ligne. Si elle ne charge pas, un dégradé indigo la remplace, et la connexion reste utilisable.
- **Jetons Nuit Indigo**, appliqués à toute l'application pour éviter toute rupture entre les modules :
  - fond `#080610`, surfaces `#151123`, contour `#393249`, texte `#F8F7FC` ;
  - bouton principal en dégradé violet → fuchsia, avec un texte blanc à 4,5:1 au moins ;
  - pastille « En ligne / Hors ligne » avec libellé et point.
- **Démarrage** (écran 01) : logo D6 en ligne dans `index.html`, barre de chargement et « Chargement de votre espace… ». Il s'affiche sans réseau et sans attendre le code. L'animation est coupée si l'utilisateur réduit les animations.
- **Connexion** (écran 02) : « Espace personnel · Bon retour », « Numéro de téléphone », « Mot de passe oublié ? » sur la ligne du libellé (zone tactile conservée), « Activer mon compte » sous le bouton.
- **Clavier mobile** : aucune mise en page ne change au focus. Un premier essai réduisait le bandeau au focus ; le bouton se déplaçait sous le doigt et le toucher était perdu. Ce défaut a été trouvé par les captures automatiques et corrigé. Le défilement place le champ actif au-dessus du clavier.

Rien n'a changé dans les règles : sessions, invitations, PIN, 2FA, saisies hors ligne, D21, D35, D39, D42, D48.

## 2. Les 20 écrans comparés à l'existant

| # | Écran | NOCTIS | État | Remarques |
|---|---|---|---|---|
| 01 | Démarrage | `index.html` | ✔ ajouté | — |
| 02 | Connexion | `LoginScreen` | ✔ | Collage international et indicatif séparé une seule fois (D48, `verify:ui`). Message neutre : il ne révèle pas si le compte existe. |
| 03 | Votre invitation | `ActivateScreen` | ✔ | Le titre reste « Mon invitation ». Le lien « Ce n'est pas mon invitation » n'existe pas : « Retour » en tient lieu. |
| 04 | Créer un mot de passe | `ActivateScreen` | ✔ | Le mot de passe est défini sur le même écran que l'invitation (une étape de moins). **Minimum : 15 caractères** (paramètre D35), et non 10 comme sur l'image. |
| 05–06 | Créer et confirmer le PIN | `PinCreateScreen` | ✔ | 6 chiffres, pavé numérique, « Étape 1 sur 2 ». |
| 07 | Déverrouillage | `UnlockScreen` | ✔ | Le PIN est propre au téléphone ; nom et établissement affichés. |
| 08 | Mot de passe oublié | `ForgotScreen` | ✔ | SMS ou e-mail vérifié (D38) et procédure assistée sans SMS (lien remis par le responsable). |
| 09 | Téléphone emprunté | `BorrowedScreen` | ✔ | Mode temporaire ; les opérations restent séparées de celles du propriétaire. |
| 10 | Session remplacée | `ReplacedScreen` | ✔ | Elle ne se rouvre pas avec le PIN : reconnexion par mot de passe. |
| 11 | Choisir un club | `ClubScreen` | ✔ | Affiché seulement si plusieurs clubs sont accessibles. |
| 12 | Double vérification | `MfaScreen` | ✔ | Terme conservé : « Double authentification » (D19). |
| 13 | Sans connexion | `UnlockScreen` | ✔ | D65 : avant déverrouillage, dernière synchronisation et saisies en attente de ce compte seulement ; l’écran de connexion n’affiche rien d’un compte. |
| 14 | Abonnement expiré | `SubscriptionScreen` | ✔ | D62–D63 : phase de consultation (une fois par session, puis bandeau) ; renouvellement réservé au patron (avec l’équipe NOCTIS tant que le paiement en ligne n’existe pas), les autres préviennent le patron. |
| 15 | Maintenance | `MaintenanceScreen` | ✔ | D64 : fenêtres programmées et closes par le Super Admin (journalisées, jamais modifiées), `/status` public, 503 `MAINTENANCE` sur les routes métier ; saisies conservées. |
| 16 | Accès refusé | `AccessDeniedScreen` | ✔ | D63 : page refusée par le rôle, ou accès au club suspendu ou retiré. |
| 17 | Avant de partir | `BeforeLogoutScreen` | ✔ | Les opérations non confirmées ou en conflit sont conservées (D21). |
| 18 | PIN verrouillé | `UnlockScreen` | ✔ | 5 erreurs (paramètre), puis déblocage par mot de passe. |
| 19 | Lecture seule | Bandeau du moteur (D10, D42) | ◐ | Ce n'est pas un écran dédié ; les saisies restent conservées. |
| 20 | Changer d'appareil | `ReplaceSessionScreen` | ✔ | Confirmation présentée seulement si une session concurrente existe (D39). |

## 3. Contradictions écartées (les décisions priment)

- Mot de passe de 10 caractères sur l'image → **15** (D35, paramètre du Super Admin).
- Pastille « Hors ligne » ambre sur l'image → **corail** : l'ambre est réservé à « en attente », le corail à « hors ligne » (vocabulaire des états).
- « Double vérification » → « Double authentification » (D19).
- Symbole de l'image : approximatif. Le hibou D6 vectoriel du dépôt est conservé.

## 4. Points à arbitrer

- **A1** : écrans d'accès dédiés pour « Abonnement expiré » (phase de consultation D4) et « Accès refusé ». Proposition : les ajouter dans l'étape 2.0b (coque), sans nouvelle règle.
- **A2** : « Maintenance en cours ». Il faut un indicateur de maintenance publié par la plateforme (Super Admin, avec motif et journal) que les appareils lisent. Les saisies restent sur le téléphone. C'est une nouvelle fonction : Lot 5 proposé.
- **A3** : « Sans connexion » avant déverrouillage : afficher la dernière synchronisation et le nombre de saisies en attente sur l'écran de connexion hors ligne. Ces données sont locales, sans aucune donnée personnelle. Proposition : oui, dans l'étape 2.0b.

## 5. Non-régression (21/12/2026)

- `pnpm verify` : vert (formatage, lint, typage, tests unitaires et intégration PostgreSQL, secrets).
- `demo:lot1` : 12 scénarios réussis ; `demo:lot1c` : finalisation réussie ; `capture.ts` : 38 états d'accès, aucun secret visible ; connexion vérifiée en 320, 390, 768, 1366, 1440 et 1920 px (`12-connexion-*`).
- `verify:ui` : 43 contrôles sur 43, à deux reprises. Deux corrections ont été nécessaires :
  - **défaut corrigé** : une saisie en attente affichait l'identifiant technique (`memo.create`). Elle affiche maintenant « Consigne · texte » avec « Sur ce téléphone », et jamais d'identifiant de code ;
  - **script de contrôle** : il attend désormais le bandeau « Hors ligne » et force un rendu avant de lire l'écran. Chromium sans fenêtre différait l'affichage pendant la coupure ; la consigne était bien conservée.
- **Défaut évité pendant l'intégration** : un bandeau réduit au focus déplaçait le bouton sous le doigt, et le toucher était perdu. Aucune mise en page ne dépend plus du focus.
