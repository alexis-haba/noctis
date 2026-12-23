-- Lot 3 · 3.15 (D101) : fournisseurs et approvisionnements (Standard). Trois événements distincts : la réception
-- crée le stock (stock_receipt), la facture crée la dette (supplier_invoice → supplier_payable), le paiement l'éteint
-- (supplier_payment). Une facture tardive se rattache à la réception sans seconde entrée. Rien n'est supprimé : une
-- fiche fournisseur se désactive ; une dette ne bouge que par une écriture nommée et justifiée.

-- Répertoire. Fiche commerciale (aucun compte). name_key : nom normalisé (doublons). merged_into : fiche créée en
-- double (hors ligne, deux appareils) qui renvoie à la première ; son identifiant reste valide (D12).
CREATE TABLE club.supplier (
  club_id         uuid NOT NULL REFERENCES platform.club(id),
  id              uuid NOT NULL,
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  name_key        text NOT NULL,
  contact_name    text CHECK (contact_name IS NULL OR length(contact_name) BETWEEN 1 AND 120),
  phone           text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  address         text CHECK (address IS NULL OR length(address) BETWEEN 1 AND 300),
  email           text CHECK (email IS NULL OR (length(email) <= 160 AND email LIKE '%_@_%')),
  payment_methods text[] NOT NULL DEFAULT '{}'
                  CHECK (payment_methods <@ ARRAY['cash', 'mobile_money', 'bank', 'credit']::text[]),
  payment_terms   text CHECK (payment_terms IS NULL OR length(payment_terms) BETWEEN 1 AND 200),
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 1 AND 500),
  occasional      boolean NOT NULL DEFAULT false,
  active          boolean NOT NULL DEFAULT true,
  merged_into     uuid,
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL,
  operation_id    uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, merged_into) REFERENCES club.supplier (club_id, id),
  FOREIGN KEY (club_id, created_by) REFERENCES club.member (club_id, id)
);
CREATE UNIQUE INDEX supplier_name_unique ON club.supplier (club_id, name_key)
  WHERE merged_into IS NULL AND NOT occasional;
CREATE INDEX supplier_phone ON club.supplier (club_id, phone) WHERE phone IS NOT NULL;
SELECT club.secure_table('club.supplier');
CREATE TRIGGER supplier_guard BEFORE UPDATE ON club.supplier
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('name', 'name_key', 'contact_name', 'phone', 'address', 'email',
    'payment_methods', 'payment_terms', 'notes', 'occasional', 'active', 'updated_at');
GRANT SELECT, INSERT, UPDATE ON club.supplier TO noctis_app;
GRANT SELECT ON club.supplier TO noctis_readonly;

-- Conditionnements configurables par produit (casier de 12, carton de 24…).
CREATE TABLE club.packaging (
  club_id      uuid NOT NULL REFERENCES platform.club(id),
  id           uuid NOT NULL,
  product_id   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('bottle', 'can', 'crate', 'carton', 'pack', 'lot', 'other')),
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  units        integer NOT NULL CHECK (units BETWEEN 1 AND 1000),
  active       boolean NOT NULL DEFAULT true,
  operation_id uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, product_id, label),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id)
);
SELECT club.secure_table('club.packaging');
CREATE TRIGGER packaging_guard BEFORE UPDATE ON club.packaging
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('label', 'active');
GRANT SELECT, INSERT, UPDATE ON club.packaging TO noctis_app;
GRANT SELECT ON club.packaging TO noctis_readonly;

-- Réception : fournisseur, document, coût à compléter ; bon de commande réservé au Pro (7.7).
ALTER TABLE club.stock_receipt
  ADD COLUMN supplier_id uuid,
  ADD COLUMN document_kind text CHECK (document_kind IN ('invoice', 'delivery_note', 'receipt', 'handwritten', 'none')),
  ADD COLUMN purchase_order_id uuid,
  ADD COLUMN checked_by uuid,
  ADD FOREIGN KEY (club_id, supplier_id) REFERENCES club.supplier (club_id, id),
  ADD FOREIGN KEY (club_id, checked_by) REFERENCES club.member (club_id, id);
ALTER TABLE club.stock_receipt_line
  ADD COLUMN packaging_id uuid,
  ADD COLUMN pack_qty integer CHECK (pack_qty >= 0),
  ADD COLUMN pack_units integer CHECK (pack_units >= 1),
  ADD COLUMN qty_refused integer NOT NULL DEFAULT 0 CHECK (qty_refused >= 0),
  ADD COLUMN qty_quarantine integer NOT NULL DEFAULT 0 CHECK (qty_quarantine >= 0),
  ADD COLUMN line_total_fg bigint CHECK (line_total_fg >= 0),
  ADD COLUMN cost_pending boolean NOT NULL DEFAULT false,
  ADD FOREIGN KEY (club_id, packaging_id) REFERENCES club.packaging (club_id, id);
-- Reçues = acceptées + endommagées + à retourner + quarantaine + refusées (D101).
ALTER TABLE club.stock_receipt_line DROP CONSTRAINT stock_receipt_line_check;
ALTER TABLE club.stock_receipt_line ADD CONSTRAINT stock_receipt_line_check
  CHECK (qty_delivered = qty_accepted + qty_damaged + qty_to_return + qty_quarantine + qty_refused);
ALTER TABLE club.damage_record DROP CONSTRAINT IF EXISTS damage_record_cause_check;
ALTER TABLE club.damage_record ADD CONSTRAINT damage_record_cause_check
  CHECK (cause IN ('damaged', 'to_return', 'quarantine'));

-- Facture (ou reçu, facture manuscrite, bon valant facture) : crée la dette. Référence unique par fournisseur.
CREATE TABLE club.supplier_invoice (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL,
  supplier_id   uuid NOT NULL,
  receipt_id    uuid,
  doc_kind      text NOT NULL CHECK (doc_kind IN ('invoice', 'delivery_note', 'receipt', 'handwritten')),
  reference     text CHECK (reference IS NULL OR length(reference) BETWEEN 1 AND 80),
  reference_key text,
  issued_on     date,
  amount_fg     bigint NOT NULL CHECK (amount_fg > 0),
  source        text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ocr')),
  night_id      uuid,
  recorded_by   uuid NOT NULL,
  authorized_by uuid,
  at            timestamptz NOT NULL,
  ledger_tx_id  uuid NOT NULL,
  operation_id  uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, supplier_id) REFERENCES club.supplier (club_id, id),
  FOREIGN KEY (club_id, receipt_id) REFERENCES club.stock_receipt (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, recorded_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, authorized_by) REFERENCES club.member (club_id, id)
);
CREATE UNIQUE INDEX supplier_invoice_reference ON club.supplier_invoice (club_id, supplier_id, reference_key)
  WHERE reference_key IS NOT NULL;
CREATE UNIQUE INDEX supplier_invoice_receipt ON club.supplier_invoice (club_id, receipt_id) WHERE receipt_id IS NOT NULL;
SELECT club.secure_table('club.supplier_invoice');
CREATE TRIGGER supplier_invoice_immutable BEFORE UPDATE OR DELETE ON club.supplier_invoice
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.supplier_invoice TO noctis_app;
GRANT SELECT ON club.supplier_invoice TO noctis_readonly;

-- Vie d'une facture : litige, levée du litige, régularisation (avoir, correction : montant signé), annulation.
CREATE TABLE club.supplier_invoice_event (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL,
  invoice_id    uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('dispute', 'resolve', 'adjust', 'cancel')),
  amount_fg     bigint NOT NULL DEFAULT 0,
  reason        text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  by_member     uuid NOT NULL,
  authorized_by uuid,
  at            timestamptz NOT NULL,
  ledger_tx_id  uuid,
  operation_id  uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, invoice_id) REFERENCES club.supplier_invoice (club_id, id),
  CHECK ((kind IN ('adjust', 'cancel')) = (ledger_tx_id IS NOT NULL))
);
SELECT club.secure_table('club.supplier_invoice_event');
CREATE TRIGGER supplier_invoice_event_immutable BEFORE UPDATE OR DELETE ON club.supplier_invoice_event
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.supplier_invoice_event TO noctis_app;
GRANT SELECT ON club.supplier_invoice_event TO noctis_readonly;

-- Paiement (en soirée ou hors soirée), sur une facture ou en acompte ; plusieurs provenances (paiement mixte).
CREATE TABLE club.supplier_payment (
  club_id      uuid NOT NULL REFERENCES platform.club(id),
  id           uuid NOT NULL,
  supplier_id  uuid NOT NULL,
  invoice_id   uuid,
  amount_fg    bigint NOT NULL CHECK (amount_fg > 0),
  sources      jsonb NOT NULL,
  paid_on      date NOT NULL,
  note         text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 300),
  night_id     uuid,
  paid_by      uuid NOT NULL,
  authorized_by uuid,
  at           timestamptz NOT NULL,
  ledger_tx_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, supplier_id) REFERENCES club.supplier (club_id, id),
  FOREIGN KEY (club_id, invoice_id) REFERENCES club.supplier_invoice (club_id, id),
  FOREIGN KEY (club_id, paid_by) REFERENCES club.member (club_id, id)
);
SELECT club.secure_table('club.supplier_payment');
CREATE TRIGGER supplier_payment_immutable BEFORE UPDATE OR DELETE ON club.supplier_payment
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.supplier_payment TO noctis_app;
GRANT SELECT ON club.supplier_payment TO noctis_readonly;

-- Justificatifs (photo compressée, PDF), synchronisés indépendamment des mouvements. Contenu à part.
CREATE TABLE club.attachment (
  club_id      uuid NOT NULL REFERENCES platform.club(id),
  id           uuid NOT NULL,
  entity_kind  text NOT NULL CHECK (entity_kind IN ('stock_receipt', 'supplier_invoice', 'supplier_payment')),
  entity_id    uuid NOT NULL,
  doc_kind     text NOT NULL CHECK (doc_kind IN ('invoice', 'delivery_note', 'receipt', 'handwritten', 'proof', 'other')),
  mime         text NOT NULL CHECK (mime IN ('image/jpeg', 'image/webp', 'image/png', 'application/pdf')),
  size_bytes   integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 3145728),
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  added_by     uuid NOT NULL,
  at           timestamptz NOT NULL,
  stored_at    timestamptz,
  operation_id uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, added_by) REFERENCES club.member (club_id, id)
);
CREATE INDEX attachment_entity ON club.attachment (club_id, entity_kind, entity_id);
SELECT club.secure_table('club.attachment');
CREATE TRIGGER attachment_guard BEFORE UPDATE ON club.attachment
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('stored_at');
GRANT SELECT, INSERT, UPDATE ON club.attachment TO noctis_app;
GRANT SELECT ON club.attachment TO noctis_readonly;

CREATE TABLE club.attachment_blob (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  attachment_id uuid NOT NULL,
  data          bytea NOT NULL,
  PRIMARY KEY (club_id, attachment_id),
  FOREIGN KEY (club_id, attachment_id) REFERENCES club.attachment (club_id, id)
);
SELECT club.secure_table('club.attachment_blob');
CREATE TRIGGER attachment_blob_immutable BEFORE UPDATE OR DELETE ON club.attachment_blob
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.attachment_blob TO noctis_app;
GRANT SELECT ON club.attachment_blob TO noctis_readonly;

-- Comptes : dette fournisseur (par fournisseur) et achats.
ALTER TABLE club.ledger_account DROP CONSTRAINT IF EXISTS ledger_account_kind_check;
ALTER TABLE club.ledger_account ADD CONSTRAINT ledger_account_kind_check CHECK (kind IN (
  'drawer', 'safe', 'mobile_pending', 'mobile', 'bank_pending', 'bank',
  'waiter_cash', 'transit', 'staff_advance', 'staff_debt', 'staff_payable', 'tips_payable',
  'tab_receivable', 'customer_credit', 'change_due', 'customer_prepaid',
  'inter_counter', 'cash_variance',
  'sales', 'discounts', 'offered', 'expenses', 'owner_drawings', 'external',
  'stock_free', 'stock_reserved', 'stock_transit', 'stock_quarantine', 'open_bottle', 'custody',
  'stock_out', 'stock_loss', 'stock_unexplained', 'stock_external', 'bottle_conversion',
  'supplier_payable', 'purchases', 'owner_funds'));

-- Quarantaine : marchandise saine remise en vente après contrôle (décision nommée), en plus du retour et de la perte.
ALTER TABLE club.damage_decision DROP CONSTRAINT IF EXISTS damage_decision_decision_check;
ALTER TABLE club.damage_decision ADD CONSTRAINT damage_decision_decision_check
  CHECK (decision IN ('returned', 'written_off', 'released'));
