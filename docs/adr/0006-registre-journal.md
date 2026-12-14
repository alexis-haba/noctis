# ADR 0006 — Registre et journal d'opérations

**Contexte :** le schéma v0.1 acceptait un stock négatif, la modification de paiements confirmés et des affectations supérieures au paiement. L'idempotence n'y était limitée qu'aux transferts.

**Décision :**
- **Registre** : tout mouvement d'argent ou de stock est une écriture en partie double entre comptes de registre (tiroir, transit nominatif, coffre, Mobile Money, emplacement de stock, réservé, quarantaine…). Une écriture est équilibrée, immuable, et corrigée par contre-passation.
- **Journal d'opérations** : chaque écriture métier provient d'une opération identifiée par un UUIDv7 client, avec l'empreinte de son contenu. Même identifiant et même empreinte → même résultat ; empreinte différente → refus.
- Le principe a été validé techniquement dans le labo de l'étape 0.3, y compris la réponse coupée après validation.

**Conséquences :**
- les soldes sont dérivés du registre (avec des vues ou des soldes matérialisés vérifiés) ;
- toute fonctionnalité qui écrit passe par le journal.
