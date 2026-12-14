# Labo hors ligne (étape 0.3)

Preuve technique **jetable** : elle valide les choix techniques du moteur hors ligne (étape 0.12) sur de vrais navigateurs. Elle ne sert pas de base au code de production.

- **PWA** : Vite et vite-plugin-pwa, précache Workbox.
- **Stockage** : IndexedDB via Dexie. Chaque opération reçoit un UUIDv7 et une séquence propre à l'appareil, dès la saisie.
- **Envoi** : à l'ouverture, au retour au premier plan, à l'événement `online`, toutes les 15 s, et sur « Réessayer ». Les envois sont exclusifs grâce à Web Locks.
- **Mini-serveur HTTPS** : il applique la règle d'idempotence (même identifiant et même contenu → même résultat ; contenu différent → refus). Il sait aussi simuler une réponse coupée après la validation.

## Lancer

```sh
pnpm lab:offline          # construit puis sert https://localhost:5190 et https://<IP-du-poste>:5190
pnpm test:e2e             # essai automatisé de bout en bout (Chromium local, 13 étapes)
```

Pour les téléphones, voir la [fiche d'essai](../../docs/tests/0.3-fiche-essai-telephone.md).
