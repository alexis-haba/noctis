# NOCTIS — Modèle de données conceptuel v0.2

Version 1.0 · 14/12/2026 · Étape 0.4 (à valider avant tout SQL). Références : [registre](01_Registre_decisions.md), [harmonisation](03_Harmonisation.md), [ADR 0005](adr/0005-isolation-rls.md), [ADR 0006](adr/0006-registre-journal.md).

Ce document décrit **toutes** les structures de données de NOCTIS, y compris celles des modules réalisés plus tard (D24). Le SQL de l'étape 0.5 n'en créera que le noyau. Les autres tables seront créées au lot de leur module, sans remettre en cause le modèle.

---

## 1. Principes structurants

| # | Principe | Traduction dans le modèle |
|---|---|---|
| P1 | **Isolation** | Deux schémas PostgreSQL. `platform` contient ce qui est global à NOCTIS. `club` contient tout ce qui appartient à un établissement. Chaque table de `club` porte `club_id`, une clé primaire `(club_id, id)` et des clés étrangères composites `(club_id, x_id)`. Une ligne ne peut donc jamais pointer vers un autre club. La RLS est forcée partout. |
| P2 | **Identité permanente** | `id` = UUIDv7 généré **à la saisie** sur l'appareil pour tout ce qui naît sur le terrain (D12). Généré par le serveur pour le reste. Jamais réattribué. |
| P3 | **Journal d'opérations** | Toute écriture métier provient d'une `operation` : client, appareil, séquence, empreinte, résultat. L'opération est idempotente. Les tables métier référencent l'`operation_id` qui les a créées. |
| P4 | **Registre en partie double** | L'argent (FG) et le stock (unités, ml) bougent **uniquement** par des écritures équilibrées entre comptes de registre. Les soldes en découlent. Aucun solde n'est saisi directement. |
| P5 | **Append-only** | Les opérations, écritures, paiements confirmés, prix figés et audits ne sont jamais modifiés ni supprimés. On corrige par contre-passation ou par une nouvelle version liée. |
| P6 | **Deux temps** | Ce qui engage la responsabilité d'une autre personne est **déclaré**, puis **confirmé** par elle : transfert d'argent (D6), paiement électronique (S70/S71), remise de boisson (B2), accord entre serveurs (S66). |
| P7 | **Traçabilité C4** | Chaque mouvement porte au minimum : club, soirée, auteur (membre), appareil, heure de l'appareil, heure du serveur et opération d'origine. Selon le cas, il porte aussi le valideur, le motif et la pièce justificative. |
| P8 | **Montants** | `bigint` en FG ; quantités en `integer` (unités) ; volumes en `integer` (ml). Aucun type flottant ni `numeric` pour l'argent. Le coût moyen est conservé sous forme de **valeur totale et quantité totale**, jamais comme un prix unitaire arrondi. |
| P9 | **Temps** | `timestamptz` (UTC). La date métier est `night.business_date`, exprimée en `Africa/Conakry`. |
| P10 | **États explicites** | Pas de suppression physique. Chaque objet a un état et un historique. |

**Conventions SQL** ([04_Conventions.md](04_Conventions.md) §2) :
- les noms réservés sont évités : `service_order` pour la commande, `venue_table` pour la table physique ;
- les colonnes communes, notées **[T]** dans la suite, sont : `club_id`, `id`, `created_at`, `created_by_member_id`, `operation_id`, `device_id`.

---

## 2. Vue d'ensemble des domaines

```mermaid
flowchart LR
  subgraph platform[Schéma platform — NOCTIS]
    A[Identité & appareils] --- B[Offres, abonnements, facturation]
    B --- C[Assistance & accès exceptionnels]
  end
  subgraph club[Schéma club — par établissement]
    D[Équipe & droits] --> E[Lieux & catalogue & prix]
    E --> F[Soirée, postes, service]
    F --> G[Argent]
    F --> H[Stock]
    G --> I[(Registre)]
    H --> I
    F --> J[Billetterie]
    F --> K[VIP & clients]
    D --> L[Présence & paie]
    F --> M[Clôture & écarts]
    N[Journal d'opérations & synchronisation] --> F
    N --> G
    N --> H
  end
  A --> D
  B --> D
```

| Domaine | Schéma | Lot de réalisation |
|---|---|---|
| Identité, comptes, appareils, sessions | platform | 0.5 / 0.9 |
| Établissements, abonnements (structure) | platform | 0.5 |
| Offres, grilles, facturation, paiements d'abonnement | platform | 5 |
| Assistance, accès exceptionnels (E09), passation | platform | 5 |
| Équipe, rôles, missions, ajustements de droits | club | 0.5 / 0.10 |
| Lieux : espaces, sections VIP, tables, comptoirs, emplacements | club | 0.5 / 1 |
| Catalogue, formats, prix | club | 1 / 2 |
| Soirées, postes, relèves | club | 0.5 (soirée) / 1 / 2 |
| Groupes, factures, commandes, lignes, remises | club | 1 / 2 |
| Argent : paiements, affectations, transferts, monnaie, crédits, dépenses | club | 1 / 3 |
| **Registre** (argent et stock) | club | 0.6 |
| **Journal d'opérations**, quarantaine, flux de changements | club | 0.6 / 0.12 |
| Stock : réceptions, transferts, comptages, bouteilles ouvertes, lots, coûts | club | 3 |
| Clôture, écarts, rapprochements, régularisations, reçus | club | 3 |
| Billetterie | club | 7.5 (bases en Standard : Lot 3) |
| Réservations VIP, formules, clients, fidélité | club | 7.4 / 7.12 |
| Présence, paie, dettes du personnel | club | 6 |
| Compétitions, messagerie, fournisseurs, consignes, garde de bouteilles | club | 7.x |
| Audit | les deux | 0.5 |

---

## 3. Schéma `platform`

### 3.1 Identité, appareils, sessions (S04, S06, S40, D11, D19)

```mermaid
erDiagram
  account ||--o{ session : ouvre
  account ||--o{ device_binding : utilise
  device ||--o{ device_binding : "porte"
  account ||--o| platform_staff : "peut être"
  account ||--o{ invitation : "reçoit / émet"
  club ||--o{ invitation : concerne
```

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `account` | **Une identité par personne**, tous clubs confondus (S04) | `id`, `display_name`, `phone_e164` (unique, chiffré au repos), `email` (facultatif), `password_hash` (argon2id), `status` (`active`, `locked`, `disabled`), `failed_logins`, `created_at` |
| `device` | Appareil physique (installation de la PWA) | `id`, `platform_hint` (android/ios/desktop), `first_seen_at`, `last_seen_at`, `app_version` |
| `device_binding` | Lien entre un compte et un appareil : PIN, clé de chiffrement locale | `account_id`, `device_id`, `pin_hash`, `pin_failures`, `local_key_wrap` (secret serveur pour dériver la clé locale), `revoked_at`, `revoked_reason` · unique (`account_id`, `device_id`) |
| `session` | **Session unique** par compte (S06) | `account_id`, `device_id`, `refresh_hash`, `family_id` (détection de réutilisation), `created_at`, `expires_at`, `revoked_at`, `revoke_reason` · **index unique partiel** (`account_id`) WHERE `revoked_at IS NULL` |
| `invitation` | Activation par lien ou code (D11) | `club_id`, `role`, `invitee_phone`, `token_hash`, `expires_at`, `used_at`, `used_by_account_id`, `created_by` · usage unique |
| `platform_staff` | Comptes **nominatifs** de l'équipe NOCTIS (D19) | `account_id` (unique), `profile` (`owner`, `support`, `billing`), `totp_secret_enc`, `totp_enabled_at`, `active` · 2FA obligatoire |
| `platform_audit` | Audit **non modifiable** des actions de la plateforme | `actor_account_id`, `action`, `target_type`, `target_id`, `club_id`?, `before`, `after` (jsonb), `reason`, `at` · triggers anti-UPDATE/DELETE |

### 3.2 Établissements et cycle de vie (S01, S07, S08, S09, S80, D2, D4, D22)

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `club` | Registre des établissements | `id` (= `club_id` partout), `name`, `entry_regime` (`free`, `paid`), `timezone` (= `Africa/Conakry`), `currency` (= `GNF`), `kind` (`real`, `sandbox`) (S80 : la répétition se fait dans un **club bac à sable** lié, donc isolé de fait), `sandbox_of_club_id`, `status` (`setup`, `active`, `dormant`, `suspended`, `archived`), `created_by` |
| `subscription` | Abonnement **par club** (D1) | `club_id` (unique actif), `plan` (`standard`, `pro`), `phase` (`trial`, `active`, `grace`, `read_only`, `archived`), `phase_started_at`, `phase_ends_at`, `trial_consumed` (une fois par club, D2), `grid_version_id` |
| `subscription_event` | Historique : changement de formule, de phase, suspension administrative (motif obligatoire), mise en sommeil, réactivation | `club_id`, `kind`, `from`, `to`, `reason`, `actor_account_id`, `at` |
| `ownership_transfer` | Passation (S08) | `club_id`, `from_account_id`, `to_account_id`, `effective_at`, `open_items` (jsonb, inventaire des dossiers ouverts), `archive_scope`, `revocations`, `supervised_by` |

Les droits et modules d'une soirée sont **figés à son ouverture** (`night.entitlements_snapshot`, D22). Une expiration n'interrompt donc jamais une soirée ouverte.

### 3.3 Offres, tarifs, facturation (D1, D3, D15, D23, S03, S04, S07, E1–E4) — Lot 5

| Table | Rôle |
|---|---|
| `price_grid` | Grille **versionnée** : `version`, `effective_from`, `status` (`draft`, `published`), `published_by`, `published_at`. Une grille publiée n'est jamais modifiée |
| `price_grid_item` | (`grid_id`, `plan`, `billable_role`) → `monthly_fg` ; plus la ligne `dormancy_fee` par formule |
| `plan_entitlement` | (`grid_id`, `plan`, `module_key`) → `enabled`, `limit_value` (nombre de comptoirs, de comptes…) |
| `commercial_setting` | Paramètres versionnés : durée d'essai, formule d'essai, grâce, consultation, relances, durée hors ligne par défaut (D10), règle de prorata, plafond de retenue par défaut (D29) |
| `billable_seat` | Période facturable d'un membre : `club_id`, `member_id`, `billable_role` (la fonction permanente la plus chère, S03), `from`, `to` |
| `invoice` | Facture NOCTIS d'un club : `number` (séquence légale par année), `period`, `status`, `total_fg`, `grid_version_id` |
| `invoice_line` | `kind` (`seat`, `dormancy`, `prorata`, `adjustment`), `member_id`?, `days`, `amount_fg` ; pour un ajustement : `reason`, `author`, `promotion_id`? (D15) |
| `subscription_payment` | Paiement **déclaré puis vérifié** : moyen, référence, montant, justificatif, `declared_by`, `verified_by`, `status` |
| `subscription_payment_allocation` | Paiement → facture. Somme ≤ montant vérifié. Un paiement confirmé deux fois ne prolonge l'abonnement qu'une fois |
| `promotion`, `promotion_redemption` | Module 7.13 : code, éligibilité, période, plafond, règles de cumul ; une seule utilisation par facture et par promotion |

### 3.4 Assistance et accès exceptionnels (S77, S79, D19) — Lot 5

| Table | Rôle |
|---|---|
| `support_ticket` | `club_id`, `reporter_account_id`, `severity`, `status`, `client_ref` (UUIDv7 créé hors ligne), `group_id` (regroupement d'incidents), `tech_context` (filtré, **sans donnée métier**) |
| `support_message`, `file_object` | Échanges et pièces jointes (capture, voix). `file_object` : `club_id`?, `sha256`, `mime`, `size`, `storage_key`, `uploaded_by` |
| `data_access_request` | Demande d'accès aux **données métier** (D19) : `club_id`, `requester_staff_id`, `reason`, `scope` (modules, période, `read`/`write`), `duration`, `owner_decision` (par le **patron** : `approved`/`refused`, date), `platform_owner_approval`, `starts_at`, `ends_at`, `revoked_at` |
| `data_access_log` | Chaque lecture ou action faite sous cet accès. Visible par le patron |
| `notification`, `push_subscription` | Notifications intégrées à l'application et notifications push |

---

### 3.5 Ajouts de l'étape 0.9–0.10 (migration 0011)
- `session` : jeton d'accès et jeton de rafraîchissement hachés, portée (`full`, `mfa_setup`), club actif. `session_refresh_used` : jetons déjà tournés (détection de réutilisation).
- `device_binding` : PIN (argon2id), blocage après 5 erreurs, clé d'accord D34 chiffrée.
- `invitation` : nom affiché, annulation. `platform_staff.totp_last_step` : un code TOTP ne sert qu'une fois.
- `auth_throttle` : limitation des tentatives, avec des clés hachées.
- Fonctions `invitation_find` et `account_memberships` (`SECURITY DEFINER`, étroites).
- Club : `stock_assignment` (affectation d'emplacement), `approval` (accord nominatif lié à une opération, usage unique), mission `head_manager_replacement`, clôture exceptionnelle sur `night`, mode d'accord sur `customer_credit`, motif de révocation sur `device_registration`.

## 4. Schéma `club` — équipe, lieux, catalogue

### 4.1 Équipe et droits (S02, S03, S05, D14, matrice Permissions v1)

```mermaid
erDiagram
  member ||--o{ member_role_period : "a eu"
  member ||--o{ mission : "reçoit"
  member ||--o{ permission_adjustment : "bénéficie"
  member ||--o{ device_registration : "utilise"
```

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `member` | Affectation d'un compte à un club | [T], `account_id` (unique par club), `display_name_in_club`, `status` (`invited`, `active`, `left`), `joined_at`, `left_at`, `left_reason` |
| `member_role_period` | Fonction **permanente** datée | `member_id`, `role` (`owner`, `partner`, `head_manager`, `manager`, `waiter`), `from`, `to`, `set_by` · pas de chevauchement (exclusion GiST). Un seul `owner` actif par club |
| `mission` | Mission **temporaire** (A4, S03, S31, S32, D8) | `member_id`, `kind` (`opening`, `provisional_till`, `replacement`, `ticket_sale`, `ticket_control`, `storeroom`, `payment_validator`), `night_id`?, `counter_id`?, `replaces_member_id`?, `valid_from`, `valid_to`, `designated_by`, `ended_at`, `ended_by` |
| `permission_adjustment` | Ajustement individuel **borné** (D14) | `member_id`, `permission_key`, `effect` (`grant`, `restrict`), `scope` (jsonb : comptoir, montant plafond…), `valid_from`, `valid_to`, `author`, `reason` · refusé en base si `grant` dépasse le plafond du rôle (table de référence `role_permission_ceiling` issue de la matrice) |
| `role_permission_ceiling` | Copie versionnée de la matrice Permissions v1 : (`role`, `permission_key`) → `Oui`, `Non`, `Personnel`, `Affecté`, `Origine`, `Sur accord`, `Mission` | Table de référence, en lecture seule pour les clubs |
| `device_registration` | Code court de l'appareil dans le club (D12, ex. `K7`) | `device_id`, `short_code` (unique par club), `member_id` (dernier utilisateur), `last_sync_at`, `revoked_at` |

### 4.2 Lieux (S10, S11, S34, S64)

| Table | Rôle | Colonnes clés |
|---|---|---|
| `area` | Espace : salle, terrasse, plein air, salon | `name`, `sort` |
| `vip_section` | Section VIP d'un espace | `area_id`, `name` |
| `venue_table` | Table physique (numéro + espace) | `area_id`, `vip_section_id`?, `label`, `capacity`, `active` |
| `counter` | Comptoir ou caisse d'entrée | `name`, `kind` (`bar`, `entry`), `default_area_id`, `active` |
| `stock_location` | Emplacement de stock | `kind` (`storeroom`, `fridge`, `counter_shelf`, `quarantine`, `custody`), `counter_id`?, `name` |
| `money_account` | Compte d'argent hors poste | `kind` (`safe`, `mobile_money`, `bank`), `label`, `official_number` (affiché au client, S70), `counter_id`? (compte propre à un comptoir, S71) |
| `money_account_validator` | Personnes autorisées à **confirmer** les paiements électroniques (S71) | `money_account_id`, `member_id`, `from`, `to`, `designated_by` |

### 4.3 Catalogue et prix (S21, S34, S35, S64, D16, D17)

| Table | Rôle | Colonnes clés |
|---|---|---|
| `product` | Produit physique | `name`, `category`, `stock_unit` (`bottle`, `can`, `unit`), `volume_ml`? (pour le service au verre), `pour_tolerance_ml`, `cooling_minutes`? (S61), `packaging_type_id`? (S29), `active` |
| `sale_format` | Format vendu | `product_id`, `kind` (`unit`, `glass`, `shot`), `units_out` (unités sorties à la remise) **ou** `dose_ml` (au verre) · CHECK : exactement l'un des deux |
| `pack` / `pack_component` | Formule de plusieurs articles (S35, Pro) | `pack.name` ; `pack_component(pack_id, sale_format_id, qty)` |
| `price` | Tarif **versionné** | `sale_format_id` **ou** `pack_id`, `area_id`? (null = tout le club), `vip_section_id`?, `venue_table_id`? et `event_id`? (Pro), `time_window`? (Pro : prix horaire), `price_fg` (> 0, ou 0 avec motif), `valid_from`, `valid_to`, `set_by` · une modification crée une **nouvelle version** |
| `club_setting` | Réglages du club versionnés : origine du tarif (S64 : `single`, `client_area`, `serving_counter`), acompte VIP obligatoire (D7), mode d'encaissement (D6), mode de contrôle des billets par défaut (D8), etc. | `key`, `value`, `valid_from`, `set_by` |

---

## 5. Schéma `club` — soirée et service

### 5.1 Soirée et postes (S12, S13, S31, S32, S43, D22, D28)

```mermaid
erDiagram
  night ||--o{ shift : "comprend"
  counter ||--o{ shift : "tenu par"
  shift ||--o| shift : "relève de"
  night ||--o{ party : accueille
  party ||--o{ tab : "a"
  tab ||--o{ service_order : contient
  service_order ||--o{ order_line : contient
  order_line ||--o{ line_delivery : "remise en"
  order_line ||--o{ line_cancellation : "annulée par"
  counter ||--o{ service_order : "destinataire"
```

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `night` | **Soirée** (D28) | [T], `business_date`, `label`, `ordinal`, `status` (`operating`, `service_ended`, `closed_provisional`, `closed_final`), `opened_at`, `opened_by`, `opening_mode` (`manager`, `designated_waiter`, `exceptional`), `exceptional_reason`? (S43), `service_ended_at`, `service_ended_by`, `final_closed_at`, `final_closed_by`, `entry_regime` (régime de la soirée, S09), `event_id`?, `entitlements_snapshot` (D22) · **index unique partiel** (`club_id`) WHERE `status = 'operating'` |
| `shift` | **Poste** : tenue d'un comptoir par une personne, avec sa caisse | [T], `night_id`, `counter_id`, `holder_member_id`, `kind` (`regular`, `provisional`, `entry`), `opened_at`, `closed_at`, `previous_shift_id`?, `handover_type` (`normal`, `provisional`, `forced`), `handover_reason` (obligatoire si `forced`), `mission_id`? (titulaire en mission : caisse provisoire S32, caisse d'entrée D8) · **index unique partiel** (`club_id`, `counter_id`) WHERE `closed_at IS NULL`. Les postes successifs sont autorisés (correction v0.1) |
| `cash_count` | Comptage d'une caisse (ouverture, relève, clôture) | `shift_id`, `moment` (`open`, `handover`, `close`), `counted_fg`, `blind` (S41), `counted_by`, `expected_fg_snapshot` (calculé après coup si comptage à l'aveugle) |
| `stock_count` / `stock_count_line` | Comptage du stock d'un emplacement (S31, S33, S59) | `location_id`, `night_id`?, `moment` (`open`, `handover`, `close`, `inventory`, `surprise`), `counted_by`, `blind` ; ligne : `product_id`, `counted_qty`, `counted_ml`? (bouteille ouverte), `expected_snapshot` |

### 5.2 Groupes, factures, commandes, lignes (S13–S19, S36, S38, S63–S67, S75, B1, B2, D12, D16)

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `party` | **Groupe** (S18) | [T], `night_id`, `venue_table_id`? (null = client debout), `label` (nom, surnom ou repère anonyme), `customer_id`? |
| `party_move` | Déplacement d'un groupe (S18) | `party_id`, `from_table_id`, `to_table_id`, `at`, `by` · les lignes gardent leur prix |
| `tab` | **Facture** du client | [T], `party_id`, `holder_member_id` (serveur responsable actuel), `opened_by`, `status` (`open`, `settled`, `credit`, `disputed`, `closed`), `kind` (`table`, `direct_sale`) |
| `tab_transfer` | Reprise d'une facture (S13, S05) | `tab_id`, `from_member_id`, `to_member_id`, `requested_by`, `accepted_at`, `snapshot` (dû, encaissé, solde) |
| `tab_join_consent` | Ajout sur la facture d'un collègue (S66) | `tab_id`, `requester_member_id`, `holder_member_id`, `decision`, `decided_at`, `recorded_by_manager`? (accord consigné hors ligne) |
| `service_order` | **Commande** envoyée à un comptoir | [T], `tab_id`, `counter_id`, `night_id`, `author_member_id` (preneur), `seller_member_id` (vendeur, S38), `operator_member_id`? (saisie pour un autre, S38), `display_number`? (#N attribué par le serveur), `provisional_code` (`K7-03`), `source` (`app`, `qr`, `paper_backup`), `received_at`?, `status` (`sent`, `received`, `partly_decided`, `decided`) · unique (`club_id`, `night_id`, `display_number`) |
| `order_line` | **Ligne** | [T], `order_id`, `sale_format_id` **ou** `pack_id`, `qty`, `unit_price_fg` (**figé**), `price_id` (tarif d'origine), `price_origin` (`single`, `client_area`, `serving_counter`, `exception`), `discount_fg`, `discount_by`?, `discount_reason`?, `kind` (`sale`, `offered`, `internal`) avec `beneficiary`, `authorized_by` et `reason` si ce n'est pas une vente (S22), `state` (`pending`, `accepted`, `refused`, `withdrawn`), `decided_by` (**gérant d'origine**, A3), `decided_at`, `refusal_reason`?, `qty_delivered` et `qty_cancelled` (dérivées et vérifiées) · CHECK `qty_delivered + qty_cancelled ≤ qty` ; prix et quantité **immuables** après la décision |
| `line_delivery` | **Remise progressive** (B2, S65, D16) | [T], `line_id`, `qty`, `from_location_id`, `delivered_by` (gérant), `received_by` (serveur), `served_at`? (service au client, indication distincte), `ledger_tx_id` (sortie de stock) |
| `line_cancellation` | Demande puis décision d'annulation (S19, B4) | [T], `line_id`, `qty`, `requested_by`, `reason`, `decided_by` (gérant d'origine ou remplaçant officiel, vérifié), `decision`, `product_state` (`not_delivered`, `returned_intact`, `consumed`, `lost`), `refund_id`?, `ledger_tx_id`? |
| `dispute` / `dispute_line` | Contestation (S74) | `tab_id`, `reason`, `evidence_file_id`?, `status`, `decided_by` ; lignes litigieuses isolées, le reste reste encaissable |
| `performance_share` | Partage de performance (S67, Pro) | `line_id`, `member_id`, `share_bp` (points de base, total = 10 000) |
| `possible_duplicate` | Doublon probable soumis au gérant (S75, doc 03) | `order_a_id`, `order_b_id`, `detected_at`, `decision`, `decided_by` |

---

## 6. Schéma `club` — argent

### 6.1 Paiements, affectations, monnaie, crédits (S14–S17, S25, S26, S68–S72, B3, D6)

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `payment` | **Versement** d'un client | [T], `night_id`, `tab_id`?, `payer_label`, `channel` (`cash`, `mobile_money`, `bank`, `customer_balance`, `prepaid`), `amount_fg` (> 0), `received_by_member_id` (encaisseur : serveur ou gérant), `shift_id`? (caisse qui reçoit), `money_account_id`? (électronique), `external_ref`?, `proof_file_id`?, `status` (`declared`, `confirmed`, `rejected`), `confirmed_by`, `confirmed_at` · un paiement électronique n'est confirmé que par un valideur désigné (S71) ; une capture du client ne vaut pas confirmation ; immuable une fois confirmé |
| `payment_allocation` | Affectation d'un versement à des lignes (S15, S16) | `payment_id`, `line_id`, `amount_fg` · **total affecté ≤ montant confirmé** (trigger avec verrouillage du paiement : correction de la faille v0.1) ; affectation sur une ligne ≤ son reste dû |
| `change_due` | Monnaie à rendre (S17, S69) | `payment_id`, `amount_fg`, `status` (`pending`, `returned`, `applied`, `tipped`, `refunded_mobile`), `resolved_by`, `client_instruction` (obligatoire pour `tipped` et `applied`) |
| `tip` | Pourboire (S68) | `payment_id`?, `amount_fg`, `beneficiary_member_id`, `instructed_by_client` (true obligatoire), `handed_over_transfer_id`? · exclu des ventes, du classement et des salaires |
| `customer_credit` | Crédit accordé (S25) | [T], `tab_id`, `line_ids`, `customer_id`? ou repère, `amount_fg`, `due_date`?, **`authorized_by`** (assume le suivi), `recorded_by`, `status` · plusieurs crédits par facture (correction v0.1) |
| `unpaid_departure` | Départ sans paiement (S26) | `tab_id`, `amount_fg`, `responsible_member_id`, `status`, `staff_debt_id`? (après vérification et contestation) |
| `refund` | Remboursement lié au paiement initial (S19) | `payment_id`, `amount_fg`, `reason`, `decided_by` |
| `overpayment_check` | Contrôle de trop-perçu (S72, D3 annexe) | `tab_id`, `payment_ids`, `amount_fg`, `status`, `resolution` |

### 6.2 Mouvements de fonds (S14, S23, S24, S63, D6)

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `money_transfer` | **Transfert d'argent en deux temps** (D6) | [T], `night_id`, `kind` (`waiter_to_counter`, `counter_to_counter`, `counter_to_safe`, `safe_to_counter` (fonds de caisse), `reversal` (reversement Pro, S63), `tip_handover`, `advance_return`), `from_holder` (poste, membre ou compte), `to_holder`, `declared_fg`, `declared_by`, `declared_at`, `counted_fg`?, `confirmed_by`?, `confirmed_at`?, `status` (`declared`, `confirmed`, `refused`, `disputed`), `reason` · à la déclaration, l'argent passe en compte **transit** nominatif ; à la confirmation, `counted_fg` va au destinataire et tout écart va à un compte d'écart au nom des deux personnes |
| `inter_counter_due` | Somme à reverser entre comptoirs (S63, Pro) | `payer_shift_id`, `payee_shift_id`, `amount_fg`, `origin_payment_id`, `settled_by_transfer_id`? |
| `expense` | Dépense (S24) | [T], `category`, `amount_fg`, `source` (poste ou coffre), `beneficiary`, `proof_file_id`?, `status` (`requested`, `validated`, `rejected`), `validated_by` |
| `expense_advance` | Avance de frais (S24) | `advanced_fg`, `justified_fg`, `returned_fg`, `extra_due_fg`, `beneficiary_member_id`, `status` · CHECK de cohérence |
| `withdrawal` | Retrait ou collecte (S23, S02) | `kind` (`collection_to_safe`, `owner_drawing`, `partner_drawing`), `source_shift_id`, `amount_fg`, `confirmed_by`, `reason` |

### 6.3 Reçus (S73, D12)

| Table | Rôle |
|---|---|
| `receipt` | `tab_id`, `kind` (`provisional`, `receipt`, `paid`, `advance`, `credit`, `credit_note`), `legal_number`? (attribué **uniquement** par le serveur, séquence continue par club et par année), `provisional_code`?, `content_snapshot` (vue client **sans coûts**), `version` |
| `receipt_print` | Chaque impression ou partage : `receipt_id`, `is_duplicate`, `by`, `at`, `channel` (`pdf`, `thermal`, `whatsapp`) |
| `number_sequence` | Séquences par club : `scope` (`order:<night>`, `receipt:<année>`), `last_value` · incrémentée en transaction (verrou de ligne) ; jamais hors ligne |

---

## 7. Le registre (argent et stock) — cœur comptable

### 7.1 Structure

```mermaid
erDiagram
  ledger_account ||--o{ ledger_entry : mouvemente
  ledger_tx ||--|{ ledger_entry : "se compose de"
  operation ||--o{ ledger_tx : produit
  ledger_tx |o--o| ledger_tx : "contre-passe"
  ledger_account ||--|| ledger_balance : "solde"
```

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `ledger_account` | Compte du registre | [T], `kind` (voir 7.2), `unit` (`FG`, `unit`, `ml`), `product_id`? (comptes de stock), dimensions facultatives : `shift_id`, `member_id`, `stock_location_id`, `money_account_id`, `customer_id`, `transfer_id`, `open_bottle_id` · `non_negative` (true pour tiroirs, coffre, emplacements, réservé) · unique sur (kind + dimensions) |
| `ledger_tx` | Transaction équilibrée | [T], `night_id`?, `kind` (`sale_delivery`, `payment`, `transfer`, `reception`, `count_adjustment`…), `occurred_at` (appareil), `recorded_at` (serveur), `reverses_tx_id`?, `source_table`, `source_id` (lien vers l'objet métier) |
| `ledger_entry` | Écriture | `tx_id`, `account_id`, `amount` (bigint signé, ≠ 0), `value_fg`? (valeur au coût, pour le stock) · **pour chaque transaction et chaque couple (unité, produit), Σ amount = 0** (trigger de contrainte différé) |
| `ledger_balance` | Solde matérialisé | `account_id`, `balance`, `value_fg`, `last_tx_id` · mis à jour par trigger dans la même transaction ; **CHECK balance ≥ 0 si `non_negative`** (correction du stock négatif v0.1) |

`ledger_tx`, `ledger_entry` et l'historique sont **append-only** (triggers). Une erreur se corrige par une transaction de contre-passation (`reverses_tx_id`) suivie de la bonne écriture.

### 7.2 Types de comptes

| Famille | `kind` | Unité | Dimension | Rôle |
|---|---|---|---|---|
| Caisses | `drawer` | FG | `shift_id` | Tiroir d'un poste (caisse provisoire et caisse d'entrée comprises) |
| | `safe` | FG | `money_account_id` | Coffre |
| | `mobile_pending`, `mobile` | FG | `money_account_id` | Électronique déclaré non vérifié, puis vérifié (S70) |
| | `bank_pending`, `bank` | FG | `money_account_id` | Idem pour la banque |
| Personnes | `waiter_cash` | FG | `member_id`, `night_id` | Espèces détenues par un serveur (S14) |
| | `transit` | FG | `transfer_id` | Argent déclaré remis, en attente de confirmation (D6) |
| | `staff_advance`, `staff_debt`, `staff_payable` | FG | `member_id` | Avance de frais, dette et salaire dû (D18) |
| | `tips_payable` | FG | `member_id` | Pourboire reçu par la caisse, à remettre (S68) |
| Clients | `tab_receivable` | FG | `tab_id` | Montant dû sur une facture |
| | `customer_credit` | FG | `credit_id` | Créance accordée (S25) |
| | `change_due` | FG | `payment_id` | Monnaie à rendre (S69) |
| | `customer_prepaid` | FG | `customer_id` ou `booking_id` | Avance, acompte VIP (S50) |
| Interne | `inter_counter` | FG | (payeur, bénéficiaire) | Somme à reverser (S63) |
| | `cash_variance` | FG | `shift_id` ou `transfer_id` | Écart de caisse à examiner (jamais imputé automatiquement) |
| Résultat | `sales` | FG | `counter_id`, `night_id` | Ventes (affectées au comptoir qui a servi) |
| | `discounts`, `offered`, `expenses`, `owner_drawings` | FG | catégorie | Réductions, offerts au prix de vente, dépenses, retraits |
| | `external` | FG | — | Contrepartie des fonds apportés, des reprises d'ouverture (F2) et des fournisseurs |
| Stock | `stock_free` | unit | `location_id`, `product_id` | Stock physique libre |
| | `stock_reserved` | unit | `location_id`, `product_id` | Stock physique réservé (D16) |
| | `stock_transit` | unit | `transfer_id` | Stock en route (S62) |
| | `stock_quarantine` | unit | `location_id`, `product_id` | Abîmé, à retourner, périmé (S30, D17) |
| | `open_bottle` | ml | `open_bottle_id` | Bouteille ouverte pour le service au verre (S21) |
| | `custody` | unit ou ml | `custody_id` | Bouteille en garde, appartenant au client (S20) : **hors stock vendable** |
| | `stock_out` | unit ou ml | motif (`sale`, `offered`, `internal`, `drink_right`) et `night_id` | Sorties à la remise |
| | `stock_loss` | unit ou ml | motif (`breakage`, `count_variance`, `expired`) | Pertes constatées |
| | `stock_unexplained` | unit | `location_id`, `product_id` | Manque révélé par une sortie hors ligne excédentaire (§8), à examiner |
| | `stock_external` | unit | — | Contrepartie des réceptions et des reprises initiales |

**Stock physique** d'un emplacement = `stock_free` + `stock_reserved`. **Libre** = `stock_free`.

La **valeur au coût** (CMP, D17) suit chaque mouvement de stock (`value_fg`). Le coût de sortie est calculé par répartition entière de (valeur totale × quantité / quantité totale). Le reste d'arrondi est conservé : la somme des coûts de sortie égale toujours la valeur entrée.

### 7.3 Exemples de recette exprimés en écritures

**C1, stock du frigo F** (ouverture 18, transfert reçu 24, 18 réservées, remise 12, casse 1) :

| Transaction | Écritures (produit P) |
|---|---|
| Reprise d'ouverture | `stock_external` −18 / `stock_free(F)` +18 |
| Transfert magasin M → F reçu | `stock_free(M)` −24 / `stock_free(F)` +24 (via `stock_transit`, en deux temps) |
| Acceptation de 18 unités | `stock_free(F)` −18 / `stock_reserved(F)` +18 |
| Remise de 12 | `stock_reserved(F)` −12 / `stock_out(sale)` +12 |
| Casse de 1 | `stock_free(F)` −1 / `stock_loss(breakage)` +1 |
| **Soldes** | libre 23, réservé 6, **physique 29** ✓ |

**C2, tiroir du poste T** (fonds 200 000, remise du serveur 500 000, monnaie rendue 20 000, coffre 300 000) :

| Transaction | Écritures |
|---|---|
| Fonds de caisse (transfert confirmé) | `safe` −200 000 / `drawer(T)` +200 000 |
| Remise du serveur déclarée | `waiter_cash(S)` −500 000 / `transit(X)` +500 000 |
| Remise confirmée, comptée 500 000 | `transit(X)` −500 000 / `drawer(T)` +500 000 |
| Monnaie rendue | `drawer(T)` −20 000 / `change_due(p)` +20 000 (puis soldée) |
| Collecte vers le coffre (confirmée) | `drawer(T)` −300 000 / `safe` +300 000 |
| **Solde du tiroir** | **380 000 FG attendus** ✓ |

**S70, paiement mixte de 14 M** : 8,5 M en `drawer`, 3 M en `mobile_pending` puis `mobile`, 2,5 M en `bank_pending` puis `bank`. **Seuls les 8,5 M** comptent dans la caisse physique ✓.

**S65** (100 bouteilles, 24 réservées, 12 remises) : libre 76, réservé 12, physique 88 ✓.

---

## 8. Schéma `club` — stock

| Table | Rôle | Fiches |
|---|---|---|
| `stock_reception` / `stock_reception_line` | Réception : `qty_received`, `qty_accepted`, `qty_damaged`, `qty_missing`, `qty_to_return`, `unit_cost_fg` ou `total_cost_fg` (« coût à compléter » si absent), `supplier_id`?, `purchase_order_id`? | S30, S56, S57 |
| `stock_transfer` | Transfert entre emplacements, en deux temps : `kind` (`definitive`, `loan`, `exchange`), `qty_sent`, `qty_received`, `status` (`in_transit`, `received`, `disputed`), `return_due_qty` (prêt) | S10, S60, S62 |
| `open_bottle` | Bouteille ouverte : `product_id`, `location_id`, `opened_at`, `initial_ml`, `closing_measure_ml`?, `verified_next_day_ml`? | S21 |
| `cooling_batch` | Mise au frais : `qty`, `started_at`, `ready_at`, `checked_by` | S61 |
| `product_cost_state` | CMP par produit et par club : `total_qty`, `total_value_fg`, `method` (`wac`, `fifo`, `fefo`), `method_since` | S56, D17 |
| `stock_lot` | Lot (Pro) : `product_id`, `reception_line_id`, `qty`, `unit_cost_fg`, `expires_on`? · table présente **dès le départ** | D17 |
| `expiry_alert_rule` | Seuils de péremption (Pro, J−30, J−7…) | D17 |
| `stock_variance` | Écart constaté : périmètre (`location_id`, `shift_id`), `product_id`, `expected`, `counted`, `diff`, `estimated_sales_fg` (S44, distinct d'une recette), `status` (`to_examine`, `explained`, `reconciled`, `imputed`), `explanation`, `decided_by`, `paired_variance_id`? (S28) | S27, S28, S33, S43, S44 |
| `inventory` / `inventory_line` | Inventaire planifié ou surprise, comptages indépendants, mouvements survenus pendant le comptage rapprochés à l'heure, ajustement approuvé | S59 |
| `packaging_type`, `packaging_balance` | Emballages consignés (casiers, bouteilles) séparés du contenu, solde par fournisseur | S29, S58 |
| `supplier`, `purchase_order`, `purchase_order_line`, `supplier_payment` | Commandes fournisseurs (Pro) : bon PDF ou WhatsApp, livraisons partielles, avoirs, acomptes | S57 |
| `custody` / `custody_withdrawal` | Bouteille en garde (Pro) : déposant, produit, reste, lieu, conditions, retraits partiels | S20 |
| `replenishment_rule` | Seuils et doubles confirmations de réapprovisionnement (Pro) | S60 |

Deux prélèvements concurrents hors ligne (S60 : 15 + 10 sur 20) sont **tous deux conservés** (D21) :
- la contrainte « solde ≥ 0 » reste **absolue** ;
- le second prélèvement sort d'abord ce qui est disponible (5) ;
- le manque (5) est tiré d'un compte `stock_unexplained` (unité, par emplacement), qui alimente un `stock_variance` « à vérifier » ;
- aucune écriture ne disparaît, aucun solde ne devient négatif, et l'écart est visible jusqu'à ce qu'il soit examiné.

En ligne, une saisie qui dépasse le disponible est simplement **refusée**.

---

## 9. Clôture, écarts, régularisations (S41–S44, C3)

| Table | Rôle | Colonnes clés |
|---|---|---|
| `closing_report` | Rapport de clôture **versionné** : `night_id`, `scope` (`waiter`, `shift`, `counter`, `night`), `version`, `status` (`provisional`, `final`), `figures` (jsonb figé : attendu, compté, écarts, dossiers ouverts), `validated_by`, `validated_at` · une version finale est verrouillée |
| `cash_variance` | Écart de caisse : `shift_id`, `expected_fg`, `counted_fg`, `diff_fg`, `status`, `explanation`, `decision`, `decided_by` · **aucune imputation automatique** (S27) |
| `regularization` | Correction après clôture (S42) : `report_id`, `kind`, `before`, `after`, `justification_file_id`, `submitted_by`, `decided_by`, `decision`, `effect_tx_ids` · les deux versions restent consultables |
| `late_operation` | Opération arrivée après la fin de service ou la clôture : elle reste rattachée à **sa** soirée (D28) et est signalée au rapport |

---

## 10. Billetterie (D8, S09, S53, S54) — Standard : Lot 3 · Pro : 7.5

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `ticket_type` | Type de billet | `name`, `price_fg`, `admissions` (couple = 2), `event_id`?, `time_window`? (Pro) |
| `ticket_drink_right` | Boisson incluse | `ticket_type_id`, `sale_format_id`, `qty` |
| `ticket_series` | Série : carnet numéroté (`from_no`, `to_no`) ou série QR | `ticket_type_id`, `kind` (`booklet`, `qr`), `status` |
| `control_assignment` | Mode de contrôle de la soirée et répartition des séries entre appareils (D8) | `night_id`, `mode` (`single_device`, `split_series`), `device_id`, `series_ids`, `from`, `to`, `transferred_from_device_id`?, `transfer_mode` (`after_sync`, `override`) |
| `ticket` | Billet | `series_id`, `number` ou `qr_token_hash`, `sold_shift_id`, `payment_id`?, `status` (`sold`, `invitation`, `damaged`, `void`, `returned`), `authorized_by` (invitation) |
| `admission` | Passage | `ticket_id`, `admission_index` (1..admissions), `device_id`, `controller_member_id`, `at`, `operation_id` · **unique (`ticket_id`, `admission_index`)** : un billet ne passe pas deux fois |
| `admission_override` | Dérogation (D8) | `ticket_id`, `reason`, `authorized_by`, `device_id`, `at` · obligatoire pour toute admission au-delà de la règle ; signalée à la synchronisation |
| `drink_right_use` | Consommation d'une boisson incluse | `ticket_id`, `line_delivery_id` · sortie de stock vers `stock_out(drink_right)` |
| `event`, `promoter`, `promoter_agreement`, `sponsor_contribution` | Soirées spéciales (S54, Pro) | Base et taux par accord, contributions, stocks sponsorisés |

---

## 11. VIP et clients (S50–S52, D7) — Lot 7.4 / 7.12

| Table | Rôle |
|---|---|
| `vip_package` | Formule VIP par espace : `kind` (`rental`, `consumable`, `mixed`, `pack`, `minimum`, `invitation`), `price_fg`, `rental_part_fg`, `consumable_part_fg` · CHECK : les parts égalent le prix |
| `booking` | Réservation : contact, `venue_table_id` ou `vip_section_id`, date, heure, `package_id`, `status` (`provisional`, `confirmed`, `seated`, `cancelled`, `no_show`), `deposit_required` (D7), conditions de retard et d'annulation, `client_ref` (créé hors ligne → provisoire) |
| `customer` | Fiche client **facultative**, avec consentement (S52) : `label`, `phone`?, `consent_at`, `consent_scope` · limitée au club |
| `loyalty_account`, `loyalty_event` | Fidélité (Pro) · unique (`operation_id`, `reward_id`) : une récompense n'est jamais attribuée deux fois à la même opération |

S51 : sur 1 000 000 FG prépayés dont 300 000 de location, `customer_prepaid` reçoit 700 000 consommables. Des boissons à 900 000 imputent ces 700 000 ; il reste 200 000 à payer.

---

## 12. Équipe : présence, paie, dettes (S45–S49, D18, D29) — Lot 6 et 7.x

| Table | Rôle | Colonnes clés |
|---|---|---|
| `attendance` | Pointage (S47) | `member_id`, `night_id`?, `check_in_at`, `check_out_at`?, `method` (`manual`, `qr`), `exception_reason`?, `offline` · la déconnexion n'est **pas** un départ |
| `schedule_slot`, `leave` | Planning et congés (Pro) | — |
| `payroll_month` | Dossier mensuel (S48) | `member_id`, `month`, `base_fg`, `status` (`open`, `proposed`, `validated`, `paid`) |
| `payroll_item` | Élément du dossier | `kind` (`base`, `bonus`, `advance`, `payment`, `deduction`), `amount_fg`, `ledger_tx_id`? (décaissement relié à sa caisse), `received_confirmed_at`? (confirmation par l'employé) |
| `staff_debt` | Dette du personnel | `member_id`, `origin` (`cash_variance`, `unpaid_departure`, `advance`, `other`), `origin_ref`, `confirmed_fg`, `status` (`to_examine`, `confirmed`, `contested`, `settled`, `waived`) |
| `staff_debt_event` | **Historique complet, append-only** (D18) | `debt_id`, `kind` (`repayment`, `deduction`, `contestation`, `decision`, `waiver`, `schedule`), `amount_fg`, `channel`, `ledger_tx_id`?, `by`, `reason`, `at` |
| `deduction_proposal` | Retenue **proposée** en fin de mois (D18) | `payroll_month_id`, `debt_id`, `proposed_fg`, `cap_fg` (plafond D29 appliqué), `decision` (`accepted`, `modified`, `refused`), `decided_fg`, `decided_by`, `reason`, `employee_seen_at`, `contested_at`? · **aucune retenue sans décision** |
| `competition`, `competition_result` | Compétitions (S45) : validées après synchronisation, hors annulations, ventes directes et offerts | — |
| `conversation`, `conversation_member`, `message`, `message_receipt` | Messagerie (S46, Pro) : `client_ref` hors ligne ; l'accès est retiré à la sortie de l'employé | — |

---

## 13. Synchronisation, journal, audit

```mermaid
erDiagram
  operation ||--o| quarantine_item : "peut aller en"
  operation ||--o{ ledger_tx : produit
  operation ||--o{ change_log : publie
  device_registration ||--o{ operation : envoie
```

| Table | Rôle | Colonnes clés et contraintes |
|---|---|---|
| `operation` | **Journal d'opérations** | `club_id`, `id` (UUIDv7 client), `device_id`, `account_id`, `member_id`, `device_seq`, `type`, `schema_version`, `payload` (jsonb), `payload_hash`, `night_id`?, `occurred_at` (heure de l'appareil), `clock_offset_ms`, `received_at`, `source` (`app`, `qr`, `paper_backup`, `server`), `status` (`applied`, `rejected`, `quarantined`), `result` (jsonb renvoyé tel quel lors d'un rejeu), `error_code`? · **PK (`club_id`, `id`)** ; même `id` + autre `payload_hash` → refus ; **unique (`club_id`, `device_id`, `device_seq`)** ; append-only |
| `quarantine_item` | Opération non applicable : droit révoqué, période close, conflit, doublon probable, stock insuffisant | `operation_id`, `reason_code`, `assigned_role`, `status`, `resolution` (`applied`, `applied_as_exception`, `rejected_with_reason`), `resolved_by`, `resolved_at` · **jamais supprimée** (D21) |
| `change_log` | Flux de changements pour la synchronisation descendante | `club_id`, `seq` (bigint croissant par club), `entity`, `entity_id`, `op`, `audience` (rôle ou membre, pour ne pas envoyer les salaires à tout le monde) |
| `audit_event` | Audit métier des actions hors opérations synchronisées (réglages, droits, accès) | `actor_member_id`?, `actor_staff_id`?, `action`, `entity`, `entity_id`, `before`, `after`, `reason`, `at`, `device_id` · append-only ; consultable par le patron (S77) |

---

## 14. Isolation : règles et exceptions

1. **Toutes** les tables du schéma `club` ont `club_id NOT NULL`, la clé primaire `(club_id, id)`, la RLS `ENABLE` + `FORCE`, et une politique `club_id = current_setting('app.club_id')::uuid`.
2. Les tables du schéma `platform` qui concernent un club (`subscription`, `invoice`, `support_ticket`, `data_access_request`…) portent `club_id`. Le rôle applicatif les lit **via la RLS** (le patron voit ses factures). L'écriture passe par les services de la plateforme.
3. **Exemptées de `club_id`**, car globales par nature :
   - `account`, `device`, `device_binding`, `session` : une identité unique, tous clubs confondus (S04) ;
   - `platform_staff` ;
   - `price_grid`, `price_grid_item`, `plan_entitlement`, `commercial_setting`, `promotion` ;
   - `role_permission_ceiling` (référence) ;
   - `platform_audit` ;
   - le rôle applicatif n'y accède qu'à travers des fonctions dédiées.
4. **Vues multi-clubs** (patron de plusieurs clubs, Pro) : une fonction `SECURITY DEFINER` vérifie l'affectation du compte dans chaque club demandé, puis renvoie uniquement des agrégats. Elle est auditée.
5. **Rôles PostgreSQL** :
   - `noctis_app` : DML sur `club`, sans BYPASSRLS ni DDL ;
   - `noctis_platform` : services de la plateforme ;
   - `noctis_migrator` : DDL ;
   - `noctis_readonly` : exports et supervision, avec RLS.

---

## 15. Corrections des failles v0.1 (harmonisation §4)

| Faille v0.1 | Correction dans ce modèle |
|---|---|
| Serveur refusé comme titulaire d'une caisse provisoire | `shift.holder_member_id` contrôlé par le rôle **ou** par une `mission` (`provisional_till`, `ticket_sale`) |
| Une seule tenue par comptoir et par soirée | `shift` successifs, avec `previous_shift_id` et `handover_type` ; un seul poste ouvert à la fois par comptoir |
| Affectation supérieure au paiement | Trigger sur `payment_allocation` : Σ ≤ montant confirmé, et ≤ reste dû de la ligne, sous verrou |
| Stock négatif | `ledger_balance` CHECK ≥ 0 pour les comptes `non_negative` ; exception hors ligne **tracée** (§8) |
| Prix figé et paiement confirmé modifiables | Triggers d'immuabilité sur `order_line` (prix, quantité, après décision) et `payment` (après confirmation) |
| RLS absente | §14 |
| Pas d'état ni de quantités par ligne | `order_line.state`, `line_delivery`, `line_cancellation`, réservations au registre |
| Paiement incomplet | `payment` (payeur, encaisseur, canal, statut, valideur), `change_due`, `customer_prepaid`, `overpayment_check` |
| Un seul crédit par vente | `customer_credit` multiples, rattachés aux lignes |
| Super Admin non journalisable | `platform_audit` au nom d'un compte `platform_staff` |
| `tarif.inclus` typé en montant | `price_grid_item` et `plan_entitlement.limit_value` |
| Idempotence limitée aux transferts | `operation` pour toutes les écritures |
| Pas de marquage des données de démonstration | `club.kind = 'sandbox'` (club bac à sable isolé) |
| Une seule soirée par jour | `night` sans contrainte de date ; une seule en exploitation (D28) |
| Pas d'associés | `member_role_period.role = 'partner'` |
| Un seul prix par format | `price` par espace, section, table, événement et période, versionné |

---

## 16. Matrice de traçabilité S01–S80

« Hors données » = règle d'interface ou de processus, sans structure propre.

| Fiche | Structures |
|---|---|
| S01 Séparation des boîtes | `platform.club`, `club_id` partout, RLS (§14) |
| S02 Patron et associés | `member_role_period(partner)`, `permission_adjustment`, `withdrawal(partner_drawing)` |
| S03 Cumul de fonctions | `member_role_period`, `mission(replacement)`, `billable_seat` |
| S04 Plusieurs boîtes | `account` unique, `member` par club, base locale par (compte, club) |
| S05 Départ | `member.left_at`, `tab_transfer`, `quarantine_item`, `billable_seat.to` |
| S06 Session unique | `session` (index unique partiel), `device_binding` |
| S07 Mise en sommeil | `subscription_event`, `club.status = dormant`, `invoice_line(dormancy)` |
| S08 Changement de propriétaire | `ownership_transfer` |
| S09 Régime d'entrée | `club.entry_regime`, `night.entry_regime`, `event` |
| S10 Magasins et frigos | `stock_location`, `stock_transfer`, registre stock |
| S11 Caisse et stock par comptoir | `shift` (caisse) et `stock_location` (stock), dissociés |
| S12 Relève d'un gérant | `shift.previous_shift_id`, `handover_type`, `cash_count`, `stock_count` |
| S13 Relève d'un serveur | `tab_transfer` (instantané dû, encaissé, solde) |
| S14 Vente directe, remise d'espèces | `tab.kind = direct_sale`, `waiter_cash`, `money_transfer` |
| S15 Règlement de commandes précises | `payment_allocation` par ligne |
| S16 Partage de l'addition | `payment_allocation`, répartition entière (`domain`) |
| S17 Monnaie et crédit client | `change_due`, `customer_prepaid`, `customer_credit`, `tip` |
| S18 Groupes à une table | `party`, `party_move` |
| S19 Annulation, retour | `line_cancellation`, `refund`, `stock_quarantine` |
| S20 Garde de bouteilles | `custody`, `custody_withdrawal`, compte `custody` |
| S21 Verre et shot | `sale_format.dose_ml`, `open_bottle`, compte `open_bottle` (ml) |
| S22 Offerts, consommations internes | `order_line.kind`, `stock_out(offered/internal)` |
| S23 Retraits et collecte | `withdrawal`, `money_transfer(counter_to_safe)` |
| S24 Dépenses et avances | `expense`, `expense_advance` |
| S25 Crédit client | `customer_credit.authorized_by` |
| S26 Départ sans paiement | `unpaid_departure`, `staff_debt`, `overpayment_check` |
| S27 Manquants | `stock_variance`, `cash_variance` (sans imputation) |
| S28 Excédents | `stock_variance.paired_variance_id` |
| S29 Emballages consignés | `packaging_type`, `packaging_balance` |
| S30 Livraisons et dommages | `stock_reception_line`, `stock_quarantine` |
| S31 Ouverture de la soirée | `night`, `mission(opening)`, `stock_count(open)` |
| S32 Vente avant le gérant | `shift.kind = provisional`, `mission(provisional_till)` |
| S33 Contrôle des restes | `stock_count` (clôture / reprise), `stock_variance` |
| S34 Tarifs des espaces | `price` (espace, période), prix figé sur la ligne |
| S35 Réductions et formules | `order_line.discount_*`, `pack`, `pack_component` |
| S36 QR hors ligne | `operation.source = qr` (même `id`) |
| S37 Téléphones personnels | Hors données (interface) ; base locale |
| S38 Saisie pour un autre | `service_order.seller_member_id` / `operator_member_id` |
| S39 Synchronisation | `operation`, `change_log`, `quarantine_item` |
| S40 Prêt du téléphone | Base locale par (compte, club) ; `device_binding` |
| S41 Clôture progressive | `closing_report` (portées, versions), `cash_count.blind` |
| S42 Régularisation | `regularization` |
| S43 Ouverture avant clôture | `night.opening_mode = exceptional`, `stock_variance` sur l'ancienne soirée |
| S44 Ventes non saisies | `stock_variance.estimated_sales_fg`, `inventory(surprise)` |
| S45 Compétitions | `competition`, `competition_result` |
| S46 Messagerie | `conversation`, `message`, `message_receipt` |
| S47 Présence et planning | `attendance`, `schedule_slot`, `leave` |
| S48 Salaires et avances | `payroll_month`, `payroll_item` |
| S49 Remboursement d'un manquant | `staff_debt`, `staff_debt_event`, `deduction_proposal` |
| S50 Réservation et acompte | `booking`, `customer_prepaid` |
| S51 Formules VIP | `vip_package` |
| S52 Clients et fidélité | `customer`, `loyalty_account`, `loyalty_event` |
| S53 Entrées payantes | `ticket_*`, `admission`, `shift.kind = entry`, `mission(ticket_*)` |
| S54 Soirées spéciales | `event`, `promoter_agreement`, `sponsor_contribution` |
| S55 Rentabilité | Registre (`sales`, `stock_out.value_fg`, `expenses`), sans table propre |
| S56 Prix d'achat | `product_cost_state`, `stock_lot` |
| S57 Commandes fournisseurs | `supplier`, `purchase_order*`, `supplier_payment` |
| S58 Consignes fournisseur | `packaging_balance` par fournisseur |
| S59 Inventaire | `inventory`, `inventory_line` |
| S60 Réapprovisionnement | `stock_transfer`, `replenishment_rule`, exception hors ligne (§8) |
| S61 Boissons fraîches | `cooling_batch`, `product.cooling_minutes` |
| S62 Transferts et prêts | `stock_transfer.kind`, `stock_transit` |
| S63 Multicomptoir | `inter_counter_due`, `inter_counter`, `money_transfer(reversal)` |
| S64 Origine du tarif | `club_setting(price_origin)`, `order_line.price_origin` |
| S65 Remise progressive | `stock_reserved`, `line_delivery` |
| S66 Collaboration | `tab_join_consent` |
| S67 Partage de performance | `performance_share` |
| S68 Pourboire | `tip`, `tips_payable` |
| S69 Monnaie en attente | `change_due` |
| S70 Mobile et banque | `payment.channel`, `mobile_pending` / `bank_pending` |
| S71 Confirmation électronique | `money_account_validator`, `payment_allocation` |
| S72 Règlement mixte | `payment` (statuts), `overpayment_check` |
| S73 Factures et reçus | `receipt`, `receipt_print`, `number_sequence` |
| S74 Contestation | `dispute`, `dispute_line` |
| S75 Doublons | `operation` (idempotence), `possible_duplicate` |
| S76 Panne ou perte d'appareil | `device_registration.revoked_at`, `operation.source = paper_backup` |
| S77 Accès et journal | `audit_event`, `platform_audit`, `data_access_request`, `data_access_log` |
| S78 Sauvegarde et portabilité | Hors données (processus) ; export logique par `club_id` |
| S79 Assistance | `support_ticket`, `support_message`, `file_object` |
| S80 Création et lancement | `platform.club` (`setup`, `sandbox`), `invitation` |

Les annexes sont également couvertes :
- **A1–A4** : `member_role_period`, `mission`, `role_permission_ceiling` ;
- **B1–B4** : `order_line`, `line_delivery`, `payment`, `line_cancellation` / `dispute` ;
- **C1–C4** : registre (§7) ;
- **D1–D4** : `operation`, `quarantine_item`, `control_assignment` ;
- **E1–E4** : §3.3 ;
- **F2** : reprise d'ouverture par `external` / `stock_external` ;
- **G1** : D18 et D29.

---

## 17. Ce que l'étape 0.5 créera (noyau)

| Bloc | Tables |
|---|---|
| Plateforme | `account`, `device`, `device_binding`, `session`, `invitation`, `platform_staff`, `platform_audit`, `club`, `subscription`, `subscription_event`, `role_permission_ceiling` |
| Club | `member`, `member_role_period`, `mission`, `permission_adjustment`, `device_registration`, `area`, `vip_section`, `venue_table`, `counter`, `stock_location`, `money_account`, `club_setting`, `night`, `audit_event` |
| Étape 0.6 | `operation`, `quarantine_item`, `change_log`, `ledger_account`, `ledger_tx`, `ledger_entry`, `ledger_balance`, `money_transfer` (D6), `number_sequence`, `product` (minimal, pour les écritures de stock d'essai) |

Le reste est créé au lot de chaque module, conformément à ce modèle.
