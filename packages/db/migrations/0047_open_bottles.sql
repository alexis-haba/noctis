-- Lot 3 · 3.4 (S21, D88) : bouteilles entamées suivies une à une, en ml entiers. Une bouteille ouverte quitte le
-- stock vendable (1 unité) et devient un compte en ml (open_bottle, réf. = la bouteille) qui garde son coût figé ;
-- chaque dose en sort au coût proportionnel au volume réellement sorti. Les restes mesurés passent avant toute
-- nouvelle bouteille. Rien n'est modifié après coup : chaque fait est un événement.
CREATE TABLE club.open_bottle (
  club_id      uuid NOT NULL REFERENCES platform.club(id),
  id           uuid NOT NULL,
  number       integer NOT NULL CHECK (number > 0),
  product_id   uuid NOT NULL,
  location_id  uuid NOT NULL,
  initial_ml   integer NOT NULL CHECK (initial_ml > 0),
  cost_fg      bigint NOT NULL CHECK (cost_fg >= 0),
  source       text NOT NULL CHECK (source IN ('opened', 'cancel_kept')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished')),
  night_id     uuid,
  line_id      uuid,
  opened_by    uuid NOT NULL,
  opened_at    timestamptz NOT NULL,
  closed_by    uuid,
  closed_at    timestamptz,
  operation_id uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, number),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id),
  FOREIGN KEY (club_id, opened_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, closed_by) REFERENCES club.member (club_id, id),
  CHECK ((status = 'finished') = (closed_at IS NOT NULL))
);
SELECT club.secure_table('club.open_bottle');
CREATE INDEX open_bottle_place ON club.open_bottle (club_id, location_id, product_id, status, opened_at);
CREATE TRIGGER open_bottle_guard BEFORE UPDATE ON club.open_bottle
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('location_id', 'status', 'closed_by', 'closed_at');
GRANT SELECT, INSERT, UPDATE ON club.open_bottle TO noctis_app;
GRANT SELECT ON club.open_bottle TO noctis_readonly;

-- Événements d'une bouteille. ml = variation du contenu de la bouteille ; qty_ml = volume concerné (réservé,
-- libéré, versé) ; measured_ml = volume mesuré (contrôle) ; cause d'une sortie hors vente.
CREATE TABLE club.bottle_event (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL DEFAULT uuidv7(),
  bottle_id     uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('open', 'reserve', 'release', 'pour', 'transfer', 'measure', 'loss', 'finish')),
  ml            integer NOT NULL,
  qty_ml        integer CHECK (qty_ml >= 0),
  measured_ml   integer CHECK (measured_ml >= 0),
  cause         text CHECK (cause IN ('spilled', 'broken', 'internal', 'offered', 'evaporation')),
  line_id       uuid,
  from_location uuid,
  to_location   uuid,
  night_id      uuid,
  reason        text,
  by_member     uuid NOT NULL,
  at            timestamptz NOT NULL,
  ledger_tx_id  uuid,
  operation_id  uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, bottle_id) REFERENCES club.open_bottle (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id),
  FOREIGN KEY (club_id, from_location) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, to_location) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, by_member) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
SELECT club.secure_table('club.bottle_event');
CREATE INDEX bottle_event_line ON club.bottle_event (club_id, line_id) WHERE line_id IS NOT NULL;
CREATE INDEX bottle_event_bottle ON club.bottle_event (club_id, bottle_id, at);
CREATE TRIGGER bottle_event_immutable BEFORE UPDATE OR DELETE ON club.bottle_event
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.bottle_event TO noctis_app;
GRANT SELECT ON club.bottle_event TO noctis_readonly;

-- Écarts en ml (mesure d'une bouteille) : unité explicite et bouteille concernée.
ALTER TABLE club.stock_variance ADD COLUMN unit text NOT NULL DEFAULT 'unit' CHECK (unit IN ('unit', 'ml'));
ALTER TABLE club.stock_variance ADD COLUMN bottle_id uuid;
ALTER TABLE club.stock_variance ADD CONSTRAINT stock_variance_bottle
  FOREIGN KEY (club_id, bottle_id) REFERENCES club.open_bottle (club_id, id);
ALTER TABLE club.stock_variance DROP CONSTRAINT IF EXISTS stock_variance_source_check;
ALTER TABLE club.stock_variance ADD CONSTRAINT stock_variance_source_check
  CHECK (source IN ('count', 'offline_excess', 'transfer', 'cancel_outcome', 'recount', 'bottle_measure'));

-- Formats à la dose : verre, shot, double, format libre (S21) ; le libellé reste libre, la dose en ml fait foi.
ALTER TABLE club.sale_format DROP CONSTRAINT IF EXISTS sale_format_kind_check;
ALTER TABLE club.sale_format ADD CONSTRAINT sale_format_kind_check
  CHECK (kind IN ('unit', 'glass', 'shot', 'double', 'custom'));

-- Conversion d'une bouteille entière (1 unité) en contenu mesurable (ml) : compte de passage, sans valeur, qui
-- garde la trace de chaque ouverture dans les deux unités (équilibre du registre par unité).
ALTER TABLE club.ledger_account DROP CONSTRAINT IF EXISTS ledger_account_kind_check;
ALTER TABLE club.ledger_account ADD CONSTRAINT ledger_account_kind_check CHECK (kind IN (
  'drawer', 'safe', 'mobile_pending', 'mobile', 'bank_pending', 'bank',
  'waiter_cash', 'transit', 'staff_advance', 'staff_debt', 'staff_payable', 'tips_payable',
  'tab_receivable', 'customer_credit', 'change_due', 'customer_prepaid',
  'inter_counter', 'cash_variance',
  'sales', 'discounts', 'offered', 'expenses', 'owner_drawings', 'external',
  'stock_free', 'stock_reserved', 'stock_transit', 'stock_quarantine', 'open_bottle', 'custody',
  'stock_out', 'stock_loss', 'stock_unexplained', 'stock_external', 'bottle_conversion'));
