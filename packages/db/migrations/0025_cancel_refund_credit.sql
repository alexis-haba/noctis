-- 0025 — D58 (précisions) : remboursement par moyen de paiement, annulation autorisée d'une créance,
-- bouteille entamée exploitable. Tout reste append-only : on ajoute des écritures, on ne recule rien.

-- 1. Devenir « ouvert » : perte totale (opened) ou bouteille entamée exploitable (opened_kept, volume restant en ml).
ALTER TABLE club.line_cancellation DROP CONSTRAINT line_cancellation_outcome_check;
ALTER TABLE club.line_cancellation
  ADD CONSTRAINT line_cancellation_outcome_check CHECK (outcome IN
    ('returned', 'opened', 'opened_kept', 'broken', 'consumed', 'offered', 'not_recovered')),
  ADD COLUMN remaining_ml integer CHECK (remaining_ml > 0),
  ADD COLUMN credit_released_fg bigint NOT NULL DEFAULT 0 CHECK (credit_released_fg >= 0),
  ADD COLUMN authorized_by uuid,
  ADD CONSTRAINT line_cancellation_remaining_ml CHECK ((outcome = 'opened_kept') = (remaining_ml IS NOT NULL)),
  ADD CONSTRAINT line_cancellation_authorized_by_fk FOREIGN KEY (club_id, authorized_by) REFERENCES club.member (club_id, id);

-- 2. Remboursement : une ligne par paiement d'origine, même moyen, jamais au-delà de l'imputation de ce paiement.
CREATE TABLE club.refund (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL DEFAULT uuidv7(),
  night_id          uuid NOT NULL,
  cancellation_id   uuid NOT NULL,
  line_id           uuid NOT NULL,
  payment_id        uuid NOT NULL,
  method            text NOT NULL CHECK (method IN ('cash', 'mobile_money', 'card', 'bank')),
  amount_fg         bigint NOT NULL CHECK (amount_fg > 0),
  shift_id          uuid,
  money_account_id  uuid,
  by_member_id      uuid NOT NULL,
  at                timestamptz NOT NULL,
  ledger_tx_id      uuid NOT NULL,
  operation_id      uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, cancellation_id, payment_id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, cancellation_id) REFERENCES club.line_cancellation (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id),
  FOREIGN KEY (club_id, payment_id) REFERENCES club.payment (club_id, id),
  FOREIGN KEY (club_id, shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, by_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id),
  CHECK ((method = 'cash') = (shift_id IS NOT NULL))
);
CREATE FUNCTION club.refund_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_alloc bigint; v_done bigint;
BEGIN
  SELECT amount_fg INTO v_alloc FROM club.payment_allocation
   WHERE club_id = NEW.club_id AND payment_id = NEW.payment_id AND line_id = NEW.line_id;
  IF v_alloc IS NULL THEN
    RAISE EXCEPTION 'NOCTIS_REFUND_EXCEEDS: paiement non imputé sur cette ligne' USING HINT = 'REFUND';
  END IF;
  SELECT coalesce(sum(amount_fg), 0) INTO v_done FROM club.refund
   WHERE club_id = NEW.club_id AND payment_id = NEW.payment_id AND line_id = NEW.line_id;
  IF v_done + NEW.amount_fg > v_alloc THEN
    RAISE EXCEPTION 'NOCTIS_REFUND_EXCEEDS: remboursement (%) supérieur à l''encaissé (%)', v_done + NEW.amount_fg, v_alloc
      USING HINT = 'REFUND';
  END IF;
  UPDATE club.order_line SET refunded_fg = refunded_fg + NEW.amount_fg WHERE club_id = NEW.club_id AND id = NEW.line_id;
  RETURN NEW;
END $$;
CREATE TRIGGER refund_apply BEFORE INSERT ON club.refund FOR EACH ROW EXECUTE FUNCTION club.refund_apply();
CREATE TRIGGER refund_no_update BEFORE UPDATE ON club.refund FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.refund');

-- 3. Annulation autorisée d'une créance (crédit client) : écriture inverse, sans paiement fictif.
ALTER TABLE club.customer_credit ADD COLUMN cancelled_fg bigint NOT NULL DEFAULT 0 CHECK (cancelled_fg >= 0);
ALTER TABLE club.customer_credit DROP CONSTRAINT customer_credit_check, DROP CONSTRAINT customer_credit_check1;
ALTER TABLE club.customer_credit
  ADD CONSTRAINT customer_credit_not_exceeded CHECK (repaid_fg + cancelled_fg <= amount_fg),
  ADD CONSTRAINT customer_credit_settled CHECK ((status = 'settled') = (repaid_fg + cancelled_fg = amount_fg));
CREATE OR REPLACE FUNCTION club.customer_credit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.repaid_fg < OLD.repaid_fg OR NEW.cancelled_fg < OLD.cancelled_fg THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: un remboursement ou une annulation de créance ne recule pas' USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER customer_credit_columns ON club.customer_credit;
CREATE TRIGGER customer_credit_columns BEFORE UPDATE ON club.customer_credit
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('repaid_fg', 'cancelled_fg', 'status');

CREATE TABLE club.credit_cancellation (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL DEFAULT uuidv7(),
  credit_id        uuid NOT NULL,
  line_id          uuid NOT NULL,
  cancellation_id  uuid NOT NULL,
  amount_fg        bigint NOT NULL CHECK (amount_fg > 0),
  authorized_by    uuid NOT NULL,
  at               timestamptz NOT NULL,
  ledger_tx_id     uuid NOT NULL,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, cancellation_id, credit_id),
  FOREIGN KEY (club_id, credit_id) REFERENCES club.customer_credit (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id),
  FOREIGN KEY (club_id, cancellation_id) REFERENCES club.line_cancellation (club_id, id),
  FOREIGN KEY (club_id, authorized_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
ALTER TABLE club.order_line ADD COLUMN credit_released_fg bigint NOT NULL DEFAULT 0 CHECK (credit_released_fg >= 0);
CREATE FUNCTION club.credit_cancellation_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_alloc bigint; v_done bigint;
BEGIN
  SELECT sum(amount_fg) INTO v_alloc FROM club.credit_allocation
   WHERE club_id = NEW.club_id AND credit_id = NEW.credit_id AND line_id = NEW.line_id;
  SELECT coalesce(sum(amount_fg), 0) INTO v_done FROM club.credit_cancellation
   WHERE club_id = NEW.club_id AND credit_id = NEW.credit_id AND line_id = NEW.line_id;
  IF v_alloc IS NULL OR v_done + NEW.amount_fg > v_alloc THEN
    RAISE EXCEPTION 'NOCTIS_CREDIT_EXCEEDS: annulation supérieure au crédit imputé sur la ligne' USING HINT = 'CREDIT';
  END IF;
  UPDATE club.customer_credit SET cancelled_fg = cancelled_fg + NEW.amount_fg,
         status = CASE WHEN repaid_fg + cancelled_fg + NEW.amount_fg = amount_fg THEN 'settled' ELSE status END
   WHERE club_id = NEW.club_id AND id = NEW.credit_id;
  UPDATE club.order_line SET credit_released_fg = credit_released_fg + NEW.amount_fg
   WHERE club_id = NEW.club_id AND id = NEW.line_id;
  RETURN NEW;
END $$;
CREATE TRIGGER credit_cancellation_apply BEFORE INSERT ON club.credit_cancellation
  FOR EACH ROW EXECUTE FUNCTION club.credit_cancellation_apply();
CREATE TRIGGER credit_cancellation_no_update BEFORE UPDATE ON club.credit_cancellation
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.credit_cancellation');

-- 4. Ligne : le crédit libéré compte comme le remboursé (dû = net − (payé − remboursé) − (crédit − libéré)).
ALTER TABLE club.order_line DROP CONSTRAINT order_line_not_overpaid;
ALTER TABLE club.order_line
  ADD CONSTRAINT order_line_not_overpaid CHECK (paid_fg - refunded_fg + credited_fg - credit_released_fg
    <= (qty - cancelled_qty - refused_qty) * (unit_price_fg - unit_discount_fg)),
  ADD CONSTRAINT order_line_release_le_credit CHECK (credit_released_fg <= credited_fg);
CREATE OR REPLACE FUNCTION club.order_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.delivered_qty < OLD.delivered_qty OR NEW.cancelled_qty < OLD.cancelled_qty
     OR NEW.refused_qty < OLD.refused_qty OR NEW.refunded_fg < OLD.refunded_fg
     OR NEW.credit_released_fg < OLD.credit_released_fg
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
  IF OLD.refuse_reason IS NOT NULL AND NEW.refuse_reason IS DISTINCT FROM OLD.refuse_reason THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: motif de refus déjà donné' USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER order_line_columns ON club.order_line;
CREATE TRIGGER order_line_columns BEFORE UPDATE ON club.order_line
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('status', 'decided_by', 'decided_at', 'refuse_reason',
    'reserved_qty', 'delivered_qty', 'cancelled_qty', 'refused_qty', 'cost_fg', 'paid_fg', 'credited_fg',
    'refunded_fg', 'credit_released_fg');
