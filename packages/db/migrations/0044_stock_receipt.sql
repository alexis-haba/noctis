-- Lot 3 · 3.2 (S30, D17) : réception complète. Un bon de réception conserve, par produit, les quantités livrées,
-- acceptées, abîmées, à retourner et manquantes, au coût figé. Les acceptées entrent au disponible ; les abîmées et
-- les articles à retourner vont au registre des dommages (quarantaine), jamais au vendable. Un retour attendu reste
-- distinct d'une perte définitive : chaque décision (retour au fournisseur, perte) est nommée, motivée, immuable.

CREATE TABLE club.stock_receipt (
  club_id         uuid NOT NULL REFERENCES platform.club(id),
  id              uuid NOT NULL,
  location_id     uuid NOT NULL,
  night_id        uuid,
  supplier_name   text CHECK (supplier_name IS NULL OR length(supplier_name) BETWEEN 1 AND 120),
  reference       text CHECK (reference IS NULL OR length(reference) BETWEEN 1 AND 80),
  note            text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 300),
  received_by     uuid NOT NULL,
  at              timestamptz NOT NULL,
  value_fg        bigint NOT NULL CHECK (value_fg >= 0),
  operation_id    uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, received_by) REFERENCES club.member (club_id, id)
);
CREATE INDEX stock_receipt_at ON club.stock_receipt (club_id, at DESC);
SELECT club.secure_table('club.stock_receipt');
CREATE TRIGGER stock_receipt_immutable BEFORE UPDATE OR DELETE ON club.stock_receipt
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.stock_receipt TO noctis_app;
GRANT SELECT ON club.stock_receipt TO noctis_readonly;

CREATE TABLE club.stock_receipt_line (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  receipt_id       uuid NOT NULL,
  line_no          integer NOT NULL CHECK (line_no >= 1),
  product_id       uuid NOT NULL,
  qty_expected     integer CHECK (qty_expected IS NULL OR qty_expected >= 0),
  qty_delivered    integer NOT NULL CHECK (qty_delivered >= 0),
  qty_accepted     integer NOT NULL CHECK (qty_accepted >= 0),
  qty_damaged      integer NOT NULL DEFAULT 0 CHECK (qty_damaged >= 0),
  qty_to_return    integer NOT NULL DEFAULT 0 CHECK (qty_to_return >= 0),
  unit_cost_fg     bigint NOT NULL CHECK (unit_cost_fg >= 0),
  PRIMARY KEY (club_id, receipt_id, line_no),
  FOREIGN KEY (club_id, receipt_id) REFERENCES club.stock_receipt (club_id, id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  -- Tout ce qui est livré est classé une fois : accepté, abîmé ou à retourner.
  CHECK (qty_delivered = qty_accepted + qty_damaged + qty_to_return)
);
SELECT club.secure_table('club.stock_receipt_line');
CREATE TRIGGER stock_receipt_line_immutable BEFORE UPDATE OR DELETE ON club.stock_receipt_line
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.stock_receipt_line TO noctis_app;
GRANT SELECT ON club.stock_receipt_line TO noctis_readonly;

-- Registre des dommages : une entrée par constat (réception, comptage, service), au coût figé.
CREATE TABLE club.damage_record (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL DEFAULT uuidv7(),
  location_id    uuid NOT NULL,
  product_id     uuid NOT NULL,
  night_id       uuid,
  source         text NOT NULL CHECK (source IN ('receipt', 'count')),
  source_id      uuid NOT NULL,
  cause          text NOT NULL CHECK (cause IN ('damaged', 'to_return')),
  qty            integer NOT NULL CHECK (qty > 0),
  value_fg       bigint NOT NULL CHECK (value_fg >= 0),
  recorded_by    uuid NOT NULL,
  at             timestamptz NOT NULL,
  ledger_tx_id   uuid NOT NULL,
  operation_id   uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, recorded_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
CREATE INDEX damage_record_at ON club.damage_record (club_id, at DESC);
SELECT club.secure_table('club.damage_record');
CREATE TRIGGER damage_record_immutable BEFORE UPDATE OR DELETE ON club.damage_record
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.damage_record TO noctis_app;
GRANT SELECT ON club.damage_record TO noctis_readonly;

-- Décision sur un dommage : retour au fournisseur (sortie vers l'extérieur, avoir attendu) ou perte définitive.
CREATE TABLE club.damage_decision (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL,
  damage_id      uuid NOT NULL,
  decision       text NOT NULL CHECK (decision IN ('returned', 'written_off')),
  qty            integer NOT NULL CHECK (qty > 0),
  value_fg       bigint NOT NULL CHECK (value_fg >= 0),
  reason         text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  reference      text CHECK (reference IS NULL OR length(reference) BETWEEN 1 AND 80),
  decided_by     uuid NOT NULL,
  at             timestamptz NOT NULL,
  ledger_tx_id   uuid NOT NULL,
  operation_id   uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, damage_id) REFERENCES club.damage_record (club_id, id),
  FOREIGN KEY (club_id, decided_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
CREATE INDEX damage_decision_damage ON club.damage_decision (club_id, damage_id);
SELECT club.secure_table('club.damage_decision');
CREATE TRIGGER damage_decision_immutable BEFORE UPDATE OR DELETE ON club.damage_decision
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.damage_decision TO noctis_app;
GRANT SELECT ON club.damage_decision TO noctis_readonly;

-- Une décision ne dépasse jamais le reste du constat (garde en base, en plus du moteur).
CREATE FUNCTION club.damage_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_qty integer; v_done integer;
BEGIN
  SELECT qty INTO v_qty FROM club.damage_record WHERE club_id = NEW.club_id AND id = NEW.damage_id FOR UPDATE;
  SELECT coalesce(sum(qty), 0) INTO v_done FROM club.damage_decision
   WHERE club_id = NEW.club_id AND damage_id = NEW.damage_id;
  IF v_done + NEW.qty > v_qty THEN
    RAISE EXCEPTION 'NOCTIS_DAMAGE_EXCEEDS: décision (%) supérieure au reste (%)', NEW.qty, v_qty - v_done
      USING HINT = 'VALIDATION';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER damage_decision_guard BEFORE INSERT ON club.damage_decision
  FOR EACH ROW EXECUTE FUNCTION club.damage_decision_guard();
