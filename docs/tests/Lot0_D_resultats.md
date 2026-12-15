# Lot 0 — point D : interfaces d'accès (0.11) et synchronisation hors ligne (0.12)

*15/12/2026. Étapes 0.11 et 0.12 réalisées. Décisions D38 à D44 validées. **Point D validé provisoirement**, sous réserve des essais sur Android et iPhone réels ([procédure](Essais_physiques_point_D.md)) et de la validation visuelle des interfaces. Rien n'est déployé ni publié (D26).*

## 1. Ce qui est livré

| Élément | Contenu |
|---|---|
| Design system `packages/ui` | Jetons G2 (Minuit, violet #9747FC, Menthe, Ambre, Corail), police Manrope servie localement, logo D6 vectoriel, 47 icônes au trait. Composants : boutons, champs (téléphone +224, mot de passe, code à 6 chiffres, **texte sur plusieurs lignes**), pavé PIN, cartes, listes, badges d'état, étapes d'envoi, bandeaux, dialogues, notifications, navigation basse et barre latérale. |
| Application `apps/web` | PWA (manifeste et service worker), écrans d'accès (0.11), récupération du compte (D38), « Remplacer la session » (D39). Écrans 0.12 : **Synchronisation** (maquette 130), **Mémo de soirée**, **QR d'une saisie**, **Lire un QR**, **Avant de se déconnecter** (maquette 169, droite). |
| Synchronisation `packages/sync` | Boîte d'envoi chiffrée (AES-GCM, clé du compte protégée par le PIN), saisies **signées par la clé de l'appareil** (ECDSA P-256, non exportable), QR signés, moteur d'envoi avec curseur des changements, transport interchangeable (D9). |
| API et base | `POST /club/sync`, `GET /club/device-keys`, `POST /device/key` ; table `club.memo` (migration 0015, RLS, append-only) ; récupération du compte, ticket de connexion et fournisseurs de messages (migration 0014). |

## 2. Décisions D38 à D40 (validées)

| Décision | Réalisation |
|---|---|
| **D38 — Récupération du compte** | Trois méthodes : SMS, e-mail vérifié, procédure assistée (lien remis en personne par le patron). Code valable 5 min, à usage unique, 5 essais, renvoi après 60 s. Une récupération réussie ferme les sessions **sans effacer les saisies en attente**. Fournisseurs versionnés, changeables depuis la plateforme ; fournisseur **simulé** en développement (aucun SMS réel, aucune dépense, refusé en production). Orange Developer (Guinée) est préparé, sans identifiants. |
| **D39 — « Remplacer la session »** | Confirmation demandée après la vérification des identifiants, seulement si une session existe sur un autre appareil ; l'ancienne session n'est fermée qu'après confirmation (ticket de 2 min, lié à l'appareil). |
| **D40 — Wi-Fi partagé** | Blocage **par compte** (5 échecs) et seuil **réseau** large (100 échecs) qui ne vise que les appareils inconnus du compte. Une dizaine de collègues sur le même Wi-Fi ne se bloquent plus entre eux. |

## 3. Synchronisation hors ligne (étape 0.12)

| Exigence | Réalisation | Preuve |
|---|---|---|
| Saisie sans réseau | Identifiant UUIDv7 et numéro de séquence de l'appareil dès la saisie ; état « Sur ce téléphone ». | Test API 1, scénario 13a |
| **Doubles envois** | Réponse perdue, relance de l'application, opération renvoyée **3 fois → 1 seul effet** (journal d'opérations). | Test API 1 (essai prioritaire du document 04) |
| **Fermeture forcée** | La base locale est fermée puis rouverte ; les saisies sont intactes et partent une seule fois. Réouverture **sans réseau** grâce au service worker. | Test API 2, scénario 13f |
| **QR signés** | Le QR contient la saisie signée. Le gérant la vérifie **hors ligne** (clés des appareils en cache) ; relu : « Déjà lue » ; modifié : refusé sur l'appareil **et** par le serveur. | Test API 3, scénario 13b à 13d |
| **Conflits** | Une saisie transmise par le gérant puis renvoyée par le serveur : enregistrée une fois, marquée « QR », relayée par le gérant. Une saisie d'un autre compte « portée » par un téléphone : mise de côté pour examen (`CARRIED_BY_OTHER`), jamais perdue. | Tests API 3 et 4, scénario 14a, 14b |
| **Téléphone emprunté** | Une portée et une clé par compte : l'emprunteur ne voit ni ne modifie les saisies du propriétaire ; elles restent et partent à son retour. Une saisie scellée par une autre clé est laissée intacte. | Test API 4 |
| **Récupération des opérations en attente** | Révocation pendant la coupure : mode « envoi seulement », saisies transmises puis mises en quarantaine (`DEVICE_REVOKED`), affichées « À vérifier ». Session remplacée : l'écran donne le **nombre réel** de saisies restées sur le téléphone. Déconnexion avec saisies en attente : écran « Avant de se déconnecter ». | Test API 5, scénario 13e |
| Durée hors ligne (D10) | Au-delà de la durée, lecture seule et envoi ; le retour du réseau rétablit la saisie. Décalage de l'horloge mesuré à chaque échange. | Test API 6 |
| Mise à jour de l'application | Le service worker n'applique une mise à jour qu'une fois la boîte d'envoi vide (D21). | Test API 2 (comptage), `pwa.ts` |
| Vocabulaire | « Sur ce téléphone » → « Envoyée » → « Reçue » → « À vérifier » ; « Reçue » seulement après l'accusé du serveur. | Captures 13a, 14b |

## 4. Scénario : deux appareils pendant une coupure Internet

`pnpm demo:scenario` (Chromium réel, API locale, base de développement, club Le Baobab) :

1. Le **serveur** (téléphone) et le **gérant principal** (grand écran) se connectent avec leur PIN. La clé publique de chaque téléphone est enregistrée.
2. **Coupure Internet** sur les deux appareils.
3. Le serveur saisit deux mémos : « 2 saisies à envoyer », « Le serveur ne les a pas encore reçues » ([13a](point-D/captures/13a-serveur-hors-ligne-2-saisies.png)).
4. Il affiche le QR signé du premier ([13b](point-D/captures/13b-serveur-qr-signe.png)). Le gérant, **toujours hors ligne**, le lit : signature vérifiée, saisie récupérée ([13c](point-D/captures/13c-gerant-qr-lu-hors-ligne.png)). Relecture : « Déjà lue ». QR modifié : refusé ([13d](point-D/captures/13d-gerant-qr-modifie-refuse.png)).
5. Le serveur veut se déconnecter : « Avant de se déconnecter », 2 saisies en attente ([13e](point-D/captures/13e-avant-de-se-deconnecter.png)). Il revient au service.
6. **Fermeture forcée** de l'application ; réouverture **sans réseau** ; PIN : les 2 saisies sont là ([13f](point-D/captures/13f-reouverture-hors-ligne.png)).
7. Le réseau revient chez le gérant : il transmet le mémo lu par QR ([14a](point-D/captures/14a-gerant-transmet-qr.png)).
8. Le réseau revient chez le serveur : « 2 saisies reçues », « Aucun envoi en attente » ([14b](point-D/captures/14b-serveur-saisies-recues.png)). Le grand écran du gérant affiche les mémos de la soirée ([14c](point-D/captures/14c-gerant-memos-de-la-soiree.png)).
9. Vérifications en base : **chaque mémo existe une seule fois** ; le premier est marqué « QR », relayé par le gérant ; le second est arrivé directement du téléphone. Aucune erreur JavaScript.

## 5. Galerie locale, statuts et secrets

- **Galerie** : [point-D/galerie.html](point-D/galerie.html), à ouvrir dans un navigateur sur ce poste (fichier autonome, rien n'est publié). Elle contient 61 images : 48 captures réelles et 13 comparaisons avec les maquettes. On peut agrandir une image, naviguer avec les flèches ou par balayage, zoomer, et filtrer par statut.
- **Statuts** affichés sur chaque image : **Terminé** (51), **Simulé** (4 : SMS et e-mails du fournisseur simulé, 06a à 06c et 11d) et **Incomplet** (6) :
  - accueil provisoire du Lot 0 (04e, 07d, 09c) ;
  - lien de la procédure assistée (06f) ;
  - espace plateforme réduit (10b) ;
  - lecture du QR par la caméra, non essayée hors téléphone réel (13c).
- **Capture 10c** : la clé 2FA affichée est **fictive** (« NOCTISDEMOFICTIVE… »), substituée pendant la capture. La vraie clé n'apparaît nulle part.
- **Contrôle automatique des secrets** : chaque capture est refusée si un mot de passe, une clé 2FA, un jeton d'invitation ou un nouveau mot de passe y est visible (texte ou champ non masqué). Résultat : 39 captures vérifiées pour 13 secrets recherchés, aucun visible. Les 9 captures du scénario passent le même contrôle pour les mots de passe.

## 6. Comparaison maquettes ↔ interfaces

| Planche | Maquette | Écarts volontaires |
|---|---|---|
| [Connexion ordinateur](point-D/comparaisons/01-connexion-ordinateur.png) | 043 | Logo D6 vectoriel ; case « Téléphone emprunté ». |
| [Connexion mobile](point-D/comparaisons/02-connexion-mobile.png) | 162 | Violet G2 et logo D6 au lieu du magenta G3. |
| [Activation](point-D/comparaisons/03-activation.png) | 164 | Deux écrans réunis ; pas de SMS (D11) ; 15 caractères minimum (D35). |
| [Création du PIN](point-D/comparaisons/04-creation-pin.png) | 042 | Étape de confirmation ajoutée. |
| [Déverrouillage](point-D/comparaisons/05-deverrouillage.png) | 162 | 6 chiffres (D11) ; essais restants. |
| [Mot de passe oublié](point-D/comparaisons/06-mot-de-passe-oublie.png) | 042 | SMS ou e-mail vérifié ; procédure assistée (D38). |
| [Remplacer la session](point-D/comparaisons/07-telephone-emprunte.png) | 169 (gauche) | Conforme (D39). |
| [Session remplacée](point-D/comparaisons/08-session-remplacee.png) | 128 | L'ancien téléphone est montré aussi. |
| [Connexion hors ligne](point-D/comparaisons/09-connexion-hors-ligne.png) | 162 | Conforme. |
| [Sessions, grand écran](point-D/comparaisons/10-sessions.png) | 057 | Vue « mes sessions ». |
| [Synchronisation hors ligne](point-D/comparaisons/13-synchronisation-hors-ligne.png) | 130 (gauche) | « Saisies » au lieu de « commandes » (mémo d'essai, D41) ; bouton QR (D9). |
| [Synchronisation reçue](point-D/comparaisons/14-synchronisation-recue.png) | 130 (droite) | Conforme. |
| [Avant de se déconnecter](point-D/comparaisons/15-avant-de-se-deconnecter.png) | 169 (droite) | « Se déconnecter quand même » ajouté (rien n'est effacé, D21). |

## 7. Tests et vérification

| Paquet | Tests | Nouveautés |
|---|---|---|
| domaine | 49 | Droit du mémo (complément D41). |
| moteur (`packages/db`) | 77 | Opération `memo.create`, relais QR, saisie portée. |
| coffre local (`packages/sync`) | 5 | — |
| API | 66 | **9 essais 0.12 de bout en bout** (dont l’effacement D44) : moteur réel du téléphone (IndexedDB simulée), transport simulé qui coupe le réseau et perd les réponses, API et PostgreSQL réels. 14 essais D38 à D40. |
| Parcours Chromium | 48 captures | 39 captures des écrans d'accès, plus le scénario à deux appareils (9 captures, 4 vérifications en base). |

Le typage, le lint et le formatage sont verts. `pnpm verify` est relancé avant le commit.

## 8. Démonstration locale

```
pnpm api:start          # API locale https://127.0.0.1:3180 (base de développement)
pnpm demo:setup         # comptes fictifs (dont le gérant principal), dans .local/demo/comptes.json
pnpm web:build && pnpm demo:web   # https://127.0.0.1:5180
pnpm demo:captures      # captures, scénario 0.12, comparaisons, galerie
```

## 9. Limites et suites

- **Essais sur Android et iPhone réels**, indispensables avant la validation du point D :
  - installation de la PWA ;
  - mode avion et fermeture forcée ;
  - lecture du QR par la **caméra** : le QR est dense, il faudra vérifier la distance de lecture ;
  - stockage persistant sur iPhone ;
  - rendu dans la lumière d'une salle.
- **Saisie d'essai** : le mémo de soirée (D41) remplace les commandes jusqu'au Lot 1. Le même moteur portera les commandes, les remises et les encaissements.
- **Durée hors ligne** : 16 h depuis le dernier contact (D42). La règle « fin de soirée + 8 h » de D10 viendra avec les soirées.
- **Téléphone emprunté** : la clé locale n'est pas protégée par un PIN (D44).
- **Relais local** : la démonstration passe par le serveur de l'application, déclaré comme relais (D40).

## 10. Suites de la validation provisoire (15/12/2026)

| Demande | Réponse |
|---|---|
| D44 : effacement après confirmation, références contre les doublons | **Fait** : le contenu est effacé 24 h après « Reçue », et la référence est gardée 30 jours (un QR relu reste « Déjà lue »). Sur un téléphone emprunté, l'effacement a lieu dès la confirmation et à la fin de la session. Les saisies en attente et à vérifier ne sont jamais touchées. Nouveau test automatisé (9 essais 0.12). |
| Stockage presque saturé | **Fait** : bandeau dès 90 % d'occupation ; si une saisie est refusée faute de place, un message clair dit qu'elle n'a **pas** été enregistrée et que les autres sont conservées. Essai réel : C3 de la procédure. |
| Code de secours quand la caméra échoue | Proposition **D45** au registre (code de 16 caractères, déclaration hors ligne rapprochée au retour du réseau, QR découpé). Réalisation à l'étape 1.0 du [plan du Lot 1](../08_Plan_Lot1.md). |
| QR dans une salle sombre, redémarrage complet, batterie vide | Essais C1 n° 4, C2 et C3 de la [procédure physique](Essais_physiques_point_D.md). |
| Procédure d'essais depuis votre téléphone | [Essais_physiques_point_D.md](Essais_physiques_point_D.md). Le serveur de démonstration propose désormais le certificat local à télécharger sur `/ca`. |
| Écrans simulés (4) et incomplets (6) | Liste et étape de finalisation : [plan du Lot 1, §7](../08_Plan_Lot1.md). |
