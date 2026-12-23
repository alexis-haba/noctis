# Fournisseurs et approvisionnements (D101)

Décision : [D101](01_Registre_decisions.md#d101--fournisseurs-et-approvisionnements--validée-le-23122026). Standard au Lot 3 (étape 3.15) ; fonctions avancées en Pro au Lot 7 (7.7). Aucune plateforme fournisseur : un fournisseur est une **fiche commerciale** de l'établissement, sans compte utilisateur ni facturation NOCTIS.

## Existant réutilisé

- Réception S30 / D17 (étape 3.2) : `stock.receive`, acceptées → vendable au coût figé ; abîmées et à retourner → registre des dommages ; manquantes = attendues − livrées ; décision nommée `damage.decide` (retour fournisseur ou perte).
- Reprise D99 (mode strict : pas d'approvisionnement avant prise en charge) ; règles D100 ; autorisations nommées (`checkAuthorization`) ; registre append-only.

## Trois événements distincts (pas de double dépense)

| Événement | Opération | Écritures au registre |
|---|---|---|
| Entrée en stock | `stock.receive` (réception, éventuellement sans document) | `stock_external` → `stock_free` / `stock_quarantine`, en unités, au coût |
| Achat (dette) | `supplier.invoice` (facture, reçu, bon valant facture, facture manuscrite) | `purchases` +montant / `supplier_payable` (fournisseur) −montant |
| Paiement | `supplier.pay` (espèces du coffre ou d'une caisse, Mobile Money, banque, fonds du patron, mixte) | `supplier_payable` +montant / source −montant |

Une facture ajoutée après la livraison se rattache à la réception : **aucune seconde entrée en stock**. Une même facture envoyée deux fois est refusée (référence unique par fournisseur) ou rejouée à l'identique (même opération). La dette n'est jamais réduite automatiquement : seule une régularisation nommée et justifiée (avoir, litige tranché, correction autorisée) la modifie.

## Contrôle d'une livraison (par produit)

Facturée · reçue · acceptée · manquante · endommagée · refusée · en quarantaine · retournée. Seules les acceptées deviennent vendables. Recette : 120 facturées, 118 reçues dont 3 cassées → **115 disponibles, 3 endommagées, 2 manquantes, 5 à régulariser** ; la dette reste celle de la facture tant qu'aucune régularisation n'est décidée.

## Conditionnements

Bouteille, canette, casier, carton, pack, lot, autre (libellé libre), avec un nombre d'unités par conditionnement, par produit. Une ligne de livraison combine conditionnements complets et unités isolées. NOCTIS calcule les unités physiques, le montant total exact et le coût unitaire (réparti au franc près, le total est préservé). Recettes : Skol casier de 12 × 10 → 120 ; Guinness casier de 24 × 5 → 120 ; Red Bull carton de 24 × 3 → 72.

## Documents et justificatifs

Facture, bon de livraison, reçu, facture manuscrite, livraison sans document (selon la règle). Plusieurs justificatifs par opération (photo compressée sur l'appareil, PDF), synchronisés indépendamment des mouvements : un justificatif en attente ne bloque ni la réception ni le paiement.

## Règles de gestion (D100, domaine « Approvisionnement »)

| Règle | Valeur recommandée |
|---|---|
| Fournisseur enregistré obligatoire | Non |
| Fournisseurs occasionnels autorisés | Oui |
| Photo du document obligatoire | Non |
| Prix d'achat obligatoire à la réception (sinon « à compléter ») | Oui |
| Réception simple ou double contrôle | Simple |
| Livraison sans document autorisée | Oui |
| Achats à crédit autorisés | Oui |
| Plafond d'achat exigeant une validation du patron (0 = aucun) | 0 |

Les personnes autorisées (créer un fournisseur, réceptionner, consulter les coûts, payer) relèvent de la matrice des permissions et des ajustements individuels (D36), présentés depuis l'espace « Règles de gestion ».

## Matrice des fonctionnalités commerciales — fournisseurs

| Fonctionnalité | Standard | Pro | Lot |
|---|---|---|---|
| Répertoire des fournisseurs (fiche, doublons, recherche, filtres, désactivation) | ✅ | ✅ | 3.15 |
| Fournisseur occasionnel, création rapide pendant la livraison | ✅ | ✅ | 3.15 |
| Réception contrôlée (8 quantités), conditionnements, coût unitaire | ✅ | ✅ | 3.15 |
| Factures et justificatifs (plusieurs, ajout ultérieur) | ✅ | ✅ | 3.15 |
| Paiements et dettes fournisseurs (partiels, mixtes, hors soirée) | ✅ | ✅ | 3.15 |
| Déclaration, retour et régularisation des produits endommagés | ✅ | ✅ | 3.2 / 3.15 |
| Règles de gestion « Approvisionnement » | ✅ | ✅ | 3.15 |
| Achats dans le rapport du matin | ✅ | ✅ | 3.15 / 3.11 |
| Catalogue par fournisseur, derniers prix, historique, préremplissage, duplication | — | ✅ | 7.7 |
| Lecture automatique des factures (OCR) avec confirmation humaine | — | ✅ | 7.7 |
| Bons de commande (PDF, WhatsApp manuel, reliquats, comparaison commandé / facturé / reçu) | — | ✅ | 7.7 |
| Consignes et emballages retournables (soldes par fournisseur) | — | ✅ | 7.7 |
| Retours et avoirs avancés (réclamations, remplacement, compensation, délais) | — | ✅ | 7.7 |
| Analyse des achats et fiabilité des fournisseurs | — | ✅ | 7.7 |
| Réapprovisionnement assisté (brouillon de commande, jamais d'envoi automatique) | — | ✅ | 7.7 |
| Échéanciers, rappels, prévisions de décaissement | — | ✅ | 7.7 |

Passage de Pro à Standard : historique conservé et consultable ; dettes, retours et engagements en cours restent réglables (fonctions Standard) ; seules les **nouvelles** opérations exclusivement Pro sont refusées côté serveur ; aucune donnée supprimée.

## Structures prévues pour le Pro (sans fonctionnalité)

`stock_receipt.supplier_id`, `stock_receipt.purchase_order_id` (nullable, réservé 7.7) ; conditionnements par produit (réutilisables par le catalogue fournisseur) ; `supplier_invoice.source` (`manual`, réservé `ocr`) ; prix d'achat historisés par ligne de réception (base de l'historique tarifaire).
