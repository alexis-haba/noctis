-- NOCTIS 0005 — Service (factures, commandes, lignes), argent (paiements, crédits, transferts, dépenses),
-- stock (transferts, inventaires), écarts, clôtures et régularisations. docs/07_Modele_donnees.md §5 à §11.
-- Règle : les faits validés ne changent pas ; seules les colonnes d'état explicitement listées évoluent,
-- et toujours dans le sens prévu (compteurs croissants, transitions à sens unique).

-- ---------- Factures ----------
CREATE TABLE club.tab (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL,
  night_id          uuid NOT NULL,
  number            integer NOT NULL CHECK (number > 0),   -- attribué par le serveur, par soirée
  holder_member_id  uuid NOT NULL,                         -- titulaire (S19, D9)
  table_id          uuid,
  customer_label    text,
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opened_at         timestamptz NOT NULL,
  closed_at         timestamptz,
  operation_id      uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, night_id, number),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, holder_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, table_id) REFERENCES club.venue_table (club_id, id),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE TRIGGER tab_columns BEFORE UPDATE ON club.tab
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('holder_member_id', 'table_id', 'status', 'closed_at');

-- Historique des changements de titulaire ou de table (le passé reste lisible).
CREATE TABLE club.tab_transfer (
  club_id         uuid NOT NULL REFERENCES platform.club(id),
  id              uuid NOT NULL,
  tab_id          uuid NOT NULL,
  from_member_id  uuid NOT NULL,
  to_member_id    uuid NOT NULL,
  from_table_id   uuid,
  to_table_id     uuid,
  reason          text NOT NULL,
  by_member_id    uuid NOT NULL,
  at              timestamptz NOT NULL,
  operation_id    uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, tab_id) REFERENCES club.tab (club_id, id),
  FOREIGN KEY (club_id, from_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, to_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, by_member_id) REFERENCES club.member (club_id, id)
);
CREATE TRIGGER tab_transfer_immutable BEFORE UPDATE OR DELETE ON club.tab_transfer
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- ---------- Commandes ----------
CREATE TABLE club.service_order (
  club_id            uuid NOT NULL REFERENCES platform.club(id),
  id                 uuid NOT NULL,
  night_id           uuid NOT NULL,
  number             integer NOT NULL CHECK (number > 0),  -- « #N » par soirée (D12)
  kind               text NOT NULL CHECK (kind IN ('table', 'direct')),
  tab_id             uuid,
  counter_id         uuid NOT NULL,
  waiter_member_id   uuid NOT NULL,
  occurred_at        timestamptz NOT NULL,
  captured_offline   boolean NOT NULL DEFAULT false,
  operation_id       uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, night_id, number),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, tab_id) REFERENCES club.tab (club_id, id),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id),
  FOREIGN KEY (club_id, waiter_member_id) REFERENCES club.member (club_id, id),
  CHECK ((kind = 'table') = (tab_id IS NOT NULL))
);
CREATE TRIGGER service_order_immutable BEFORE UPDATE OR DELETE ON club.service_order
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Ligne : prix et remise figés à la commande (D17) ; compteurs croissants, protégés par CHECK.
-- Le verrou de ligne pris par chaque UPDATE sérialise paiements, remises et annulations concurrents.
CREATE TABLE club.order_line (
  club_id            uuid NOT NULL REFERENCES platform.club(id),
  id                 uuid NOT NULL,
  order_id           uuid NOT NULL,
  night_id           uuid NOT NULL,
  tab_id             uuid,
  counter_id         uuid NOT NULL,
  sale_format_id     uuid NOT NULL,
  product_id         uuid NOT NULL,
  qty                integer NOT NULL CHECK (qty > 0),
  unit_price_fg      bigint NOT NULL CHECK (unit_price_fg >= 0),
  unit_discount_fg   bigint NOT NULL DEFAULT 0 CHECK (unit_discount_fg >= 0),
  price_id           uuid NOT NULL,
  status             text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'accepted', 'refused', 'delivered', 'cancelled')),
  decided_by         uuid,
  decided_at         timestamptz,
  refuse_reason      text,
  reserved_qty       integer NOT NULL DEFAULT 0,
  delivered_qty      integer NOT NULL DEFAULT 0,
  cancelled_qty      integer NOT NULL DEFAULT 0,
  cost_fg            bigint NOT NULL DEFAULT 0,          -- coût figé à chaque sortie (D17)
  paid_fg            bigint NOT NULL DEFAULT 0,
  credited_fg        bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, order_id) REFERENCES club.service_order (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, tab_id) REFERENCES club.tab (club_id, id),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id),
  FOREIGN KEY (club_id, sale_format_id) REFERENCES club.sale_format (club_id, id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, price_id) REFERENCES club.price (club_id, id),
  FOREIGN KEY (club_id, decided_by) REFERENCES club.member (club_id, id),
  CHECK (unit_discount_fg <= unit_price_fg),
  CHECK (reserved_qty >= 0 AND delivered_qty >= 0 AND cancelled_qty >= 0),
  CHECK (cancelled_qty <= qty),
  CHECK (delivered_qty <= qty),
  CHECK (reserved_qty + delivered_qty <= qty),
  CHECK (cost_fg >= 0 AND paid_fg >= 0 AND credited_fg >= 0),
  -- Protection contre le double paiement : jamais plus que le dû.
  CONSTRAINT order_line_not_overpaid
    CHECK (paid_fg + credited_fg <= (qty - cancelled_qty) * (unit_price_fg - unit_discount_fg)),
  CHECK (status = 'pending' OR decided_by IS NOT NULL),
  CHECK (status <> 'refused' OR refuse_reason IS NOT NULL)
);
CREATE INDEX order_line_by_tab ON club.order_line (club_id, tab_id);
CREATE INDEX order_line_by_night ON club.order_line (club_id, night_id);
CREATE INDEX order_line_by_order ON club.order_line (club_id, order_id);

CREATE FUNCTION club.order_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.delivered_qty < OLD.delivered_qty OR NEW.cancelled_qty < OLD.cancelled_qty
     OR NEW.paid_fg < OLD.paid_fg OR NEW.credited_fg < OLD.credited_fg OR NEW.cost_fg < OLD.cost_fg THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: un compteur de ligne ne recule pas (contre-passation requise)'
      USING HINT = 'IMMUTABLE';
  END IF;
  IF OLD.status IN ('refused', 'cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: ligne % définitive', OLD.status USING HINT = 'IMMUTABLE';
  END IF;
  IF OLD.status <> 'pending' AND NEW.status = 'pending' THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: une ligne décidée ne redevient pas en attente' USING HINT = 'IMMUTABLE';
  END IF;
  IF OLD.decided_by IS NOT NULL AND (NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at) THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: décision déjà prise' USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_line_guard BEFORE UPDATE ON club.order_line FOR EACH ROW EXECUTE FUNCTION club.order_line_guard();
CREATE TRIGGER order_line_columns BEFORE UPDATE ON club.order_line
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('status', 'decided_by', 'decided_at', 'refuse_reason',
    'reserved_qty', 'delivered_qty', 'cancelled_qty', 'cost_fg', 'paid_fg', 'credited_fg');

-- Remise physique (D16 : la sortie de stock a lieu ici, jamais au paiement).
CREATE TABLE club.line_delivery (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL,
  line_id          uuid NOT NULL,
  qty              integer NOT NULL CHECK (qty > 0),
  location_id      uuid NOT NULL,
  cost_fg          bigint NOT NULL CHECK (cost_fg >= 0),
  delivered_by     uuid NOT NULL,
  delivered_at     timestamptz NOT NULL,
  ledger_tx_id     uuid NOT NULL,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, delivered_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
CREATE TRIGGER line_delivery_immutable BEFORE UPDATE OR DELETE ON club.line_delivery
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

CREATE TABLE club.line_cancellation (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL,
  line_id          uuid NOT NULL,
  qty              integer NOT NULL CHECK (qty > 0),
  after_delivery   boolean NOT NULL,
  reason           text NOT NULL CHECK (length(reason) > 0),
  by_member_id     uuid NOT NULL,
  approved_by      uuid,
  at               timestamptz NOT NULL,
  ledger_tx_id     uuid,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id),
  FOREIGN KEY (club_id, by_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, approved_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK (NOT after_delivery OR approved_by IS NOT NULL)
);
CREATE TRIGGER line_cancellation_immutable BEFORE UPDATE OR DELETE ON club.line_cancellation
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- ---------- Paiements et crédits ----------
CREATE TABLE club.payment (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL,
  night_id          uuid NOT NULL,
  tab_id            uuid,
  order_id          uuid,
  method            text NOT NULL CHECK (method IN ('cash', 'mobile_money', 'card', 'bank')),
  amount_fg         bigint NOT NULL CHECK (amount_fg > 0),
  received_by       uuid NOT NULL,
  shift_id          uuid,
  money_account_id  uuid,
  reference         text,
  status            text NOT NULL CHECK (status IN ('declared', 'confirmed', 'rejected')),
  confirmed_by      uuid,
  confirmed_at      timestamptz,
  reject_reason     text,
  occurred_at       timestamptz NOT NULL,
  ledger_tx_id      uuid,
  operation_id      uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, tab_id) REFERENCES club.tab (club_id, id),
  FOREIGN KEY (club_id, order_id) REFERENCES club.service_order (club_id, id),
  FOREIGN KEY (club_id, received_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, money_account_id) REFERENCES club.money_account (club_id, id),
  FOREIGN KEY (club_id, confirmed_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK (tab_id IS NOT NULL OR order_id IS NOT NULL),
  CHECK (status = 'declared' OR confirmed_by IS NOT NULL),
  CHECK (status <> 'rejected' OR reject_reason IS NOT NULL)
);
CREATE FUNCTION club.payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'declared' THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: paiement déjà %', OLD.status USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_guard BEFORE UPDATE ON club.payment FOR EACH ROW EXECUTE FUNCTION club.payment_guard();
CREATE TRIGGER payment_columns BEFORE UPDATE ON club.payment
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('status', 'confirmed_by', 'confirmed_at', 'reject_reason', 'ledger_tx_id');

-- Imputation d'un paiement sur des lignes : la mise à jour de order_line.paid_fg verrouille la ligne
-- et le CHECK order_line_not_overpaid refuse tout double paiement.
CREATE TABLE club.payment_allocation (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  payment_id  uuid NOT NULL,
  line_id     uuid NOT NULL,
  amount_fg   bigint NOT NULL CHECK (amount_fg > 0),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, payment_id, line_id),
  FOREIGN KEY (club_id, payment_id) REFERENCES club.payment (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id)
);
CREATE FUNCTION club.payment_allocation_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_total bigint; v_amount bigint;
BEGIN
  UPDATE club.order_line SET paid_fg = paid_fg + NEW.amount_fg WHERE club_id = NEW.club_id AND id = NEW.line_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOCTIS_NOT_FOUND: ligne %', NEW.line_id; END IF;
  SELECT amount_fg INTO v_amount FROM club.payment WHERE club_id = NEW.club_id AND id = NEW.payment_id;
  SELECT coalesce(sum(amount_fg), 0) + NEW.amount_fg INTO v_total
    FROM club.payment_allocation WHERE club_id = NEW.club_id AND payment_id = NEW.payment_id;
  IF v_total > v_amount THEN
    RAISE EXCEPTION 'NOCTIS_ALLOCATION_EXCEEDS: imputations (%) > paiement (%)', v_total, v_amount USING HINT = 'ALLOCATION';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_allocation_apply BEFORE INSERT ON club.payment_allocation
  FOR EACH ROW EXECUTE FUNCTION club.payment_allocation_apply();
CREATE TRIGGER payment_allocation_immutable BEFORE UPDATE OR DELETE ON club.payment_allocation
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Crédit client (S25) : la donnée personnelle reste ici, jamais dans les journaux techniques.
CREATE TABLE club.customer_credit (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL,
  night_id         uuid NOT NULL,
  tab_id           uuid NOT NULL,
  customer_name    text NOT NULL,
  customer_phone   text,
  amount_fg        bigint NOT NULL CHECK (amount_fg > 0),
  repaid_fg        bigint NOT NULL DEFAULT 0 CHECK (repaid_fg >= 0),
  due_date         date,
  granted_by       uuid NOT NULL,
  granted_at       timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled')),
  ledger_tx_id     uuid NOT NULL,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, tab_id) REFERENCES club.tab (club_id, id),
  FOREIGN KEY (club_id, granted_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK (repaid_fg <= amount_fg),
  CHECK ((status = 'settled') = (repaid_fg = amount_fg))
);
CREATE FUNCTION club.customer_credit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.repaid_fg < OLD.repaid_fg THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: un remboursement ne recule pas' USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER customer_credit_guard BEFORE UPDATE ON club.customer_credit
  FOR EACH ROW EXECUTE FUNCTION club.customer_credit_guard();
CREATE TRIGGER customer_credit_columns BEFORE UPDATE ON club.customer_credit
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('repaid_fg', 'status');

CREATE TABLE club.credit_allocation (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  credit_id   uuid NOT NULL,
  line_id     uuid NOT NULL,
  amount_fg   bigint NOT NULL CHECK (amount_fg > 0),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, credit_id, line_id),
  FOREIGN KEY (club_id, credit_id) REFERENCES club.customer_credit (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id)
);
CREATE FUNCTION club.credit_allocation_apply() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE club.order_line SET credited_fg = credited_fg + NEW.amount_fg WHERE club_id = NEW.club_id AND id = NEW.line_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOCTIS_NOT_FOUND: ligne %', NEW.line_id; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER credit_allocation_apply BEFORE INSERT ON club.credit_allocation
  FOR EACH ROW EXECUTE FUNCTION club.credit_allocation_apply();
CREATE TRIGGER credit_allocation_immutable BEFORE UPDATE OR DELETE ON club.credit_allocation
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- ---------- Transferts d'argent en deux temps (D6) ----------
CREATE TABLE club.money_transfer (
  club_id              uuid NOT NULL REFERENCES platform.club(id),
  id                   uuid NOT NULL,
  night_id             uuid,
  kind                 text NOT NULL CHECK (kind IN ('cash_handover', 'safe_deposit', 'bank_deposit', 'float')),
  from_account_id      uuid NOT NULL,
  to_account_id        uuid NOT NULL,
  transit_account_id   uuid NOT NULL,
  amount_declared_fg   bigint NOT NULL CHECK (amount_declared_fg > 0),
  amount_received_fg   bigint CHECK (amount_received_fg >= 0),
  variance_fg          bigint,
  status               text NOT NULL DEFAULT 'declared' CHECK (status IN ('declared', 'received', 'to_review')),
  declared_by          uuid NOT NULL,
  declared_at          timestamptz NOT NULL,
  received_by          uuid,
  received_at          timestamptz,
  note                 text,
  declare_tx_id        uuid NOT NULL,
  receive_tx_id        uuid,
  operation_id         uuid NOT NULL,
  receive_operation_id uuid,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, from_account_id) REFERENCES club.ledger_account (club_id, id),
  FOREIGN KEY (club_id, to_account_id) REFERENCES club.ledger_account (club_id, id),
  FOREIGN KEY (club_id, transit_account_id) REFERENCES club.ledger_account (club_id, id),
  FOREIGN KEY (club_id, declared_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, received_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, declare_tx_id) REFERENCES club.ledger_tx (club_id, id),
  FOREIGN KEY (club_id, receive_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK (from_account_id <> to_account_id),
  CHECK ((status = 'declared') = (received_by IS NULL)),
  CHECK (status = 'declared' OR (amount_received_fg IS NOT NULL AND variance_fg = amount_received_fg - amount_declared_fg)),
  CHECK (status <> 'received' OR variance_fg = 0),
  CHECK (status <> 'to_review' OR variance_fg <> 0)
);
CREATE FUNCTION club.money_transfer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'declared' THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: transfert déjà confirmé' USING HINT = 'IMMUTABLE';
  END IF;
  IF NEW.received_by = OLD.declared_by THEN
    RAISE EXCEPTION 'NOCTIS_SAME_PERSON: l''émetteur ne confirme pas sa propre remise' USING HINT = 'RIGHT_DENIED';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER money_transfer_guard BEFORE UPDATE ON club.money_transfer
  FOR EACH ROW EXECUTE FUNCTION club.money_transfer_guard();
CREATE TRIGGER money_transfer_columns BEFORE UPDATE ON club.money_transfer
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('amount_received_fg', 'variance_fg', 'status', 'received_by',
    'received_at', 'note', 'receive_tx_id', 'receive_operation_id');

CREATE TABLE club.expense (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL,
  night_id          uuid,
  category          text NOT NULL,
  description       text NOT NULL,
  amount_fg         bigint NOT NULL CHECK (amount_fg > 0),
  paid_from_account uuid NOT NULL,
  recorded_by       uuid NOT NULL,
  occurred_at       timestamptz NOT NULL,
  receipt_ref       text,
  ledger_tx_id      uuid NOT NULL,
  operation_id      uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, paid_from_account) REFERENCES club.ledger_account (club_id, id),
  FOREIGN KEY (club_id, recorded_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
CREATE TRIGGER expense_immutable BEFORE UPDATE OR DELETE ON club.expense
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- ---------- Stock ----------
CREATE TABLE club.stock_transfer (
  club_id              uuid NOT NULL REFERENCES platform.club(id),
  id                   uuid NOT NULL,
  night_id             uuid,
  product_id           uuid NOT NULL,
  from_location_id     uuid NOT NULL,
  to_location_id       uuid NOT NULL,
  qty_sent             integer NOT NULL CHECK (qty_sent > 0),
  qty_received         integer CHECK (qty_received >= 0),
  status               text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'received', 'to_review')),
  sent_by              uuid NOT NULL,
  sent_at              timestamptz NOT NULL,
  received_by          uuid,
  received_at          timestamptz,
  send_tx_id           uuid NOT NULL,
  receive_tx_id        uuid,
  operation_id         uuid NOT NULL,
  receive_operation_id uuid,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, from_location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, to_location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, sent_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, received_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, send_tx_id) REFERENCES club.ledger_tx (club_id, id),
  FOREIGN KEY (club_id, receive_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK (from_location_id <> to_location_id),
  CHECK ((status = 'sent') = (received_by IS NULL)),
  CHECK (status <> 'received' OR qty_received = qty_sent),
  CHECK (status <> 'to_review' OR qty_received <> qty_sent)
);
CREATE FUNCTION club.stock_transfer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'sent' THEN RAISE EXCEPTION 'NOCTIS_IMMUTABLE: transfert déjà reçu' USING HINT = 'IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_transfer_guard BEFORE UPDATE ON club.stock_transfer
  FOR EACH ROW EXECUTE FUNCTION club.stock_transfer_guard();
CREATE TRIGGER stock_transfer_columns BEFORE UPDATE ON club.stock_transfer
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('qty_received', 'status', 'received_by', 'received_at',
    'receive_tx_id', 'receive_operation_id');

CREATE TABLE club.stock_count (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL,
  night_id      uuid,
  location_id   uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('opening', 'closing', 'spot')),
  counted_by    uuid NOT NULL,
  counted_at    timestamptz NOT NULL,
  operation_id  uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, counted_by) REFERENCES club.member (club_id, id)
);
CREATE TRIGGER stock_count_immutable BEFORE UPDATE OR DELETE ON club.stock_count
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

CREATE TABLE club.stock_count_line (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL DEFAULT uuidv7(),
  count_id      uuid NOT NULL,
  product_id    uuid NOT NULL,
  expected_qty  integer NOT NULL,
  counted_qty   integer NOT NULL CHECK (counted_qty >= 0),
  variance_qty  integer GENERATED ALWAYS AS (counted_qty - expected_qty) STORED,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, count_id, product_id),
  FOREIGN KEY (club_id, count_id) REFERENCES club.stock_count (club_id, id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id)
);
CREATE TRIGGER stock_count_line_immutable BEFORE UPDATE OR DELETE ON club.stock_count_line
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

CREATE TABLE club.cash_count (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL,
  night_id      uuid NOT NULL,
  shift_id      uuid NOT NULL,
  expected_fg   bigint NOT NULL,
  counted_fg    bigint NOT NULL CHECK (counted_fg >= 0),
  variance_fg   bigint GENERATED ALWAYS AS (counted_fg - expected_fg) STORED,
  counted_by    uuid NOT NULL,
  counted_at    timestamptz NOT NULL,
  operation_id  uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, shift_id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, counted_by) REFERENCES club.member (club_id, id)
);
CREATE TRIGGER cash_count_immutable BEFORE UPDATE OR DELETE ON club.cash_count
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- ---------- Écarts : examinés, jamais corrigés en silence (D6) ----------
CREATE TABLE club.stock_variance (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL DEFAULT uuidv7(),
  night_id       uuid,
  location_id    uuid NOT NULL,
  product_id     uuid NOT NULL,
  qty            integer NOT NULL CHECK (qty <> 0),
  value_fg       bigint NOT NULL,
  source         text NOT NULL CHECK (source IN ('count', 'offline_excess', 'transfer')),
  source_id      uuid NOT NULL,
  status         text NOT NULL DEFAULT 'to_review' CHECK (status IN ('to_review', 'explained')),
  explanation    text,
  reviewed_by    uuid,
  reviewed_at    timestamptz,
  ledger_tx_id   uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, reviewed_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK ((status = 'explained') = (reviewed_by IS NOT NULL AND explanation IS NOT NULL))
);

CREATE TABLE club.cash_variance (
  club_id               uuid NOT NULL REFERENCES platform.club(id),
  id                    uuid NOT NULL DEFAULT uuidv7(),
  night_id              uuid,
  account_id            uuid NOT NULL,
  amount_fg             bigint NOT NULL CHECK (amount_fg <> 0),
  source                text NOT NULL CHECK (source IN ('count', 'transfer')),
  source_id             uuid NOT NULL,
  responsible_member_id uuid,
  status                text NOT NULL DEFAULT 'to_review' CHECK (status IN ('to_review', 'explained')),
  explanation           text,
  reviewed_by           uuid,
  reviewed_at           timestamptz,
  ledger_tx_id          uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, account_id) REFERENCES club.ledger_account (club_id, id),
  FOREIGN KEY (club_id, responsible_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, reviewed_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK ((status = 'explained') = (reviewed_by IS NOT NULL AND explanation IS NOT NULL))
);

CREATE FUNCTION club.variance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'explained' THEN RAISE EXCEPTION 'NOCTIS_IMMUTABLE: écart déjà examiné' USING HINT = 'IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_variance_guard BEFORE UPDATE ON club.stock_variance FOR EACH ROW EXECUTE FUNCTION club.variance_guard();
CREATE TRIGGER stock_variance_columns BEFORE UPDATE ON club.stock_variance
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('status', 'explanation', 'reviewed_by', 'reviewed_at');
CREATE TRIGGER cash_variance_guard BEFORE UPDATE ON club.cash_variance FOR EACH ROW EXECUTE FUNCTION club.variance_guard();
CREATE TRIGGER cash_variance_columns BEFORE UPDATE ON club.cash_variance
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('status', 'explanation', 'reviewed_by', 'reviewed_at');

-- ---------- Clôtures (versionnées : une opération tardive produit une nouvelle version) ----------
CREATE TABLE club.closing_report (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL DEFAULT uuidv7(),
  night_id      uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('provisional', 'final')),
  version       integer NOT NULL CHECK (version > 0),
  figures       jsonb NOT NULL,
  figures_hash  text NOT NULL,
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  operation_id  uuid,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, night_id, kind, version),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, created_by) REFERENCES club.member (club_id, id)
);
CREATE TRIGGER closing_report_immutable BEFORE UPDATE OR DELETE ON club.closing_report
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- ---------- Régularisations : contre-passation nommée et motivée ----------
CREATE TABLE club.regularization (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL,
  night_id         uuid,
  original_tx_id   uuid NOT NULL,
  reversal_tx_id   uuid NOT NULL,
  reason           text NOT NULL CHECK (length(reason) >= 3),
  requested_by     uuid NOT NULL,
  approved_by      uuid NOT NULL,
  at               timestamptz NOT NULL,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, original_tx_id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, original_tx_id) REFERENCES club.ledger_tx (club_id, id),
  FOREIGN KEY (club_id, reversal_tx_id) REFERENCES club.ledger_tx (club_id, id),
  FOREIGN KEY (club_id, requested_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, approved_by) REFERENCES club.member (club_id, id)
);
CREATE TRIGGER regularization_immutable BEFORE UPDATE OR DELETE ON club.regularization
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
