# Essais physiques du point D (Android et iPhone)

**But :** confirmer sur de vrais téléphones ce que les essais automatisés prouvent sur Chromium. C'est la dernière réserve avant la validation définitive du point D.

**Matériel :**
- le poste de développement, branché au Wi-Fi ;
- au moins un téléphone, idéalement un Android et un iPhone. Avec deux téléphones, l'un joue le **serveur** et l'autre le **gérant**. Avec un seul téléphone, le gérant est joué sur le poste.

**Données :** uniquement des comptes fictifs, sur le réseau Wi-Fi local. Rien n'est publié (D26).

Durée estimée : 45 minutes la première fois, puis 20 minutes.

---

## A. Préparation sur le poste (5 min)

Dans un terminal PowerShell, à la racine du projet :

```powershell
pnpm certs                       # certificat couvrant l'adresse actuelle du poste sur le Wi-Fi
pnpm api:start                   # laisser ouvert
```

Dans un second terminal :

```powershell
pnpm demo:setup                  # comptes fictifs prêts ; identifiants dans .local\demo\comptes.json
pnpm web:build
$env:NOCTIS_WEB_HOST = '0.0.0.0'
pnpm demo:web                    # laisser ouvert
```

- `pnpm certs` affiche l'adresse du poste, par exemple `192.168.1.20`. L'adresse des essais est alors **`https://192.168.1.20:5180`**.
- Si Windows demande d'autoriser Node.js dans le pare-feu, cochez **réseau privé uniquement**.
- Ouvrez `.local\demo\comptes.json` pour relever les numéros et mots de passe des comptes `serveur` (Ibrahima, Le Baobab) et `gerant` (gérant principal, Le Baobab). Ce fichier reste sur le poste. Ne le photographiez pas et ne l'envoyez pas.

## B. Préparation de chaque téléphone (5 min, une seule fois)

1. Connecter le téléphone au **même Wi-Fi** que le poste.
2. Ouvrir `https://<adresse>:5180/ca` et accepter l'avertissement **une seule fois** :
   - iPhone : « Afficher les détails » → « Visiter ce site web » ;
   - Android : « Paramètres avancés » → « Continuer ».

   Le fichier `noctis-dev-ca.crt` se télécharge.
3. Installer ce certificat :
   - **iPhone** : Réglages → Profil téléchargé → Installer. Puis Réglages → Général → Informations → Réglages des certificats → activer « NOCTIS Dev CA ».
   - **Android** : Paramètres → Sécurité → Chiffrement et identifiants → Installer un certificat → Certificat CA.
4. Ouvrir `https://<adresse>:5180` : le cadenas doit être normal, sans avertissement.
5. Installer l'application :
   - **iPhone** : Safari → Partager → « Sur l'écran d'accueil » (**indispensable sur iPhone**) ;
   - **Android** : Chrome → menu → « Installer l'application ».
6. Ouvrir NOCTIS **depuis l'icône**, se connecter avec le compte `serveur`, choisir un PIN à 6 chiffres, puis choisir « Le Baobab » si l'écran le demande.

Le certificat « NOCTIS Dev CA » est limité aux adresses privées et à `localhost` : il ne permet pas d'intercepter un site Internet. Vous pourrez le retirer après les essais, au même endroit des réglages.

## C. Essais

Notez pour chaque ligne : ✅ conforme, ❌ non conforme (décrire), — non testé.

### C1. Hors ligne, fermeture et redémarrage

| # | Action | Résultat attendu | Android | iPhone |
|---|---|---|---|---|
| 1 | Accueil → « Mémo de soirée » : écrire « Essai 1 », Enregistrer | Onglet Envois : « Aucun envoi en attente » après quelques secondes, puis la saisie passe « Reçue » | | |
| 2 | Activer le **mode avion**, écrire « Essai 2 » et « Essai 3 » | « 2 saisies à envoyer », chaque ligne « Sur ce téléphone », bandeau « Hors ligne » | | |
| 3 | **Fermeture forcée** (glisser l'application hors du sélecteur), puis rouvrir | Écran du PIN, puis Envois : les 2 saisies sont là | | |
| 4 | **Redémarrage complet** du téléphone, toujours en mode avion, puis rouvrir | L'application s'ouvre sans réseau, PIN accepté, les 2 saisies sont là | | |
| 5 | Couper le mode avion et revenir sur l'application | En moins de 15 s : « 2 saisies reçues », « Aucun envoi en attente » | | |
| 6 | Sur le poste, ouvrir l'application avec le compte `gerant` → Mémo de soirée | « Essai 2 » et « Essai 3 » apparaissent **une seule fois** chacun | | |

### C2. QR signé dans une salle sombre

Préparer : téléphone A (serveur) en mode avion, avec une saisie « Essai QR » en attente. Le gérant est sur le téléphone B, ou sur le poste avec une webcam.

| # | Action | Résultat attendu | Android | iPhone |
|---|---|---|---|---|
| 7 | A : Envois → bouton QR sur « Essai QR » | QR blanc, net, avec l'état « Sur ce téléphone » | | |
| 8 | B : Accueil → « Lire le QR d'un collègue » → « Scanner un QR », lumière de la pièce **allumée**, luminosité de A **au maximum** | « Saisie récupérée » en moins de 3 s | | |
| 9 | Même essai, pièce **éteinte**, luminosité de A **à 50 %** | Lu, ou temps de lecture noté | | |
| 10 | Même essai, pièce éteinte, luminosité de A **au minimum** | Lu, ou échec noté (D45 traite le cas d'échec) | | |
| 11 | Relire le même QR | « Déjà lue » | | |
| 12 | Distance de lecture | Noter la distance maximale (en cm) qui permet encore la lecture | | |
| 13 | B se reconnecte au réseau, puis A | Le mémo apparaît une seule fois, « transmis par QR par… » | | |

### C3. Batterie et stockage

| # | Action | Résultat attendu | Android | iPhone |
|---|---|---|---|---|
| 14 | **Batterie vide pendant une opération** : batterie sous 2 %, mode avion, enregistrer un mémo et laisser le téléphone s'éteindre. Recharger, rallumer, rouvrir | Le mémo est soit présent (« Sur ce téléphone »), soit absent, mais **jamais à moitié** ; les saisies précédentes sont intactes | | |
| 15 | *Variante plus simple* : maintenir le bouton marche pour **éteindre de force** juste après « Enregistrer » | Même résultat que le n° 14 | | |
| 16 | **Stockage presque plein** : remplir le téléphone (vidéos), laisser moins de 500 Mo libres, puis ouvrir Envois | Bandeau « Stockage du téléphone presque plein » si le navigateur l'estime à 90 % ou plus | | |
| 17 | Dans cet état, enregistrer un mémo | Il est enregistré, ou un message clair indique qu'il **n'a pas** été enregistré ; aucune saisie précédente n'est perdue | | |

### C4. Session et téléphone emprunté

| # | Action | Résultat attendu | Android | iPhone |
|---|---|---|---|---|
| 18 | Mode avion, un mémo en attente, puis Compte → « Se déconnecter » | Écran « Avant de se déconnecter », 1 saisie en attente ; « Retour au service » ramène à l'accueil | | |
| 19 | Se connecter au compte `serveur` **sur le poste** pendant que le téléphone a une saisie en attente, puis rouvrir le téléphone | « Session remplacée », avec le nombre réel de saisies conservées | | |
| 20 | Interface : texte lisible à bout de bras, boutons faciles à toucher au pouce | Pas de texte coupé, pas de bouton trop petit | | |

## D. Capacités relevées

| Capacité | Android (modèle, version) | iPhone (modèle, iOS) |
|---|---|---|
| Application installée depuis l'icône | | |
| Fonctionne en mode avion après installation | | |
| Caméra autorisée dans l'application installée | | |
| Lecteur de QR intégré (BarcodeDetector), sinon jsQR | | |
| Stockage persistant accordé | | |

## E. Retour

Renvoyez ce tableau rempli, avec vos observations : délais, messages inattendus, captures d'écran si utile, **sans aucun identifiant visible**. Chaque ❌ devient une correction, ou une entrée du registre s'il s'agit d'un choix métier.
