-- 0024 — D58 : annulation après remise. Le gérant déclare le devenir physique du produit ; le remboursement
-- d'une ligne déjà payée est une sortie de caisse distincte, tracée sur la ligne (jamais de recul de « payé »).
ALTER TABLE club.line_cancellation
  ADD COLUMN outcome text CHECK (outcome IN ('returned', 'opened', 'broken', 'consumed', 'offered', 'not_recovered')),
  ADD COLUMN refund_fg bigint NOT NULL DEFAULT 0 CHECK (refund_fg >= 0),
  ADD COLUMN refund_shift_id uuid,
  -- Les annulations antérieures n'avaient pas de devenir déclaré : la règle vaut pour les nouvelles (NOT VALID).
  ADD CONSTRAINT line_cancellation_outcome CHECK (NOT after_delivery OR outcome IS NOT NULL) NOT VALID;

ALTER TABLE club.order_line ADD COLUMN refunded_fg bigint NOT NULL DEFAULT 0 CHECK (refunded_fg >= 0);
ALTER TABLE club.order_line DROP CONSTRAINT order_line_not_overpaid;
ALTER TABLE club.order_line ADD CONSTRAINT order_line_not_overpaid
  CHECK (paid_fg - refunded_fg + credited_fg <= (qty - cancelled_qty - refused_qty) * (unit_price_fg - unit_discount_fg)),
  ADD CONSTRAINT order_line_refund_le_paid CHECK (refunded_fg <= paid_fg);

CREATE OR REPLACE FUNCTION club.order_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.delivered_qty < OLD.delivered_qty OR NEW.cancelled_qty < OLD.cancelled_qty
     OR NEW.refused_qty < OLD.refused_qty OR NEW.refunded_fg < OLD.refunded_fg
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
    'reserved_qty', 'delivered_qty', 'cancelled_qty', 'refused_qty', 'cost_fg', 'paid_fg', 'credited_fg', 'refunded_fg');

-- Consommation à justifier, produit non récupéré : écart de stock à examiner (jamais imputé à une personne).
ALTER TABLE club.stock_variance DROP CONSTRAINT IF EXISTS stock_variance_source_check;
ALTER TABLE club.stock_variance ADD CONSTRAINT stock_variance_source_check
  CHECK (source IN ('count', 'offline_excess', 'transfer', 'cancel_outcome'));
