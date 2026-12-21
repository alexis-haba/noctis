-- 0022 — Lot 2, étape 2.0 « Comptoir rapide » (D56, D59, D60).
-- D56 : « Accepter et remettre » en une opération. Si le stock ne couvre pas la quantité demandée, seule la
-- quantité disponible est acceptée ; le reste est REFUSÉ explicitement, avec un motif renvoyé au serveur
-- (jamais réservé fictivement). La ligne porte donc une quantité refusée, qui ne recule jamais.
ALTER TABLE club.order_line
  ADD COLUMN refused_qty integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT order_line_refused_qty CHECK (refused_qty >= 0 AND cancelled_qty + refused_qty <= qty),
  ADD CONSTRAINT order_line_refused_reason CHECK (refused_qty = 0 OR refuse_reason IS NOT NULL),
  ADD CONSTRAINT order_line_open_qty CHECK (reserved_qty + delivered_qty + refused_qty <= qty);
ALTER TABLE club.order_line DROP CONSTRAINT order_line_not_overpaid;
ALTER TABLE club.order_line ADD CONSTRAINT order_line_not_overpaid
  CHECK (paid_fg + credited_fg <= (qty - cancelled_qty - refused_qty) * (unit_price_fg - unit_discount_fg));

CREATE OR REPLACE FUNCTION club.order_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.delivered_qty < OLD.delivered_qty OR NEW.cancelled_qty < OLD.cancelled_qty
     OR NEW.refused_qty < OLD.refused_qty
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
    'reserved_qty', 'delivered_qty', 'cancelled_qty', 'refused_qty', 'cost_fg', 'paid_fg', 'credited_fg');
-- Une ligne refusée en entier porte désormais sa quantité refusée : « reste ouvert » = qty − annulé − refusé partout.
UPDATE club.order_line SET refused_qty = qty - cancelled_qty WHERE status = 'refused' AND refused_qty = 0;

-- D59 : comptoir par défaut d'un espace (le serveur peut en choisir un autre, autorisé, avant l'envoi).
ALTER TABLE club.area
  ADD COLUMN default_counter_id uuid,
  ADD CONSTRAINT area_default_counter FOREIGN KEY (club_id, default_counter_id)
    REFERENCES club.counter (club_id, id);

-- D60 : listes de favoris versionnées (append-only). La dernière version d'une portée fait foi ; réorganiser
-- ou retirer un favori écrit une nouvelle version, l'historique reste lisible (auteur, heure, opération).
CREATE TABLE club.favorite_list (
  club_id      uuid NOT NULL REFERENCES platform.club(id),
  id           uuid NOT NULL,
  scope        text NOT NULL CHECK (scope IN ('counter', 'member')),
  counter_id   uuid,
  member_id    uuid,
  format_ids   uuid[] NOT NULL CHECK (cardinality(format_ids) <= 24),
  set_by       uuid NOT NULL,
  set_at       timestamptz NOT NULL,
  operation_id uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, set_by) REFERENCES club.member (club_id, id),
  CHECK ((scope = 'counter') = (counter_id IS NOT NULL)),
  CHECK ((scope = 'member') = (member_id IS NOT NULL))
);
CREATE INDEX favorite_list_latest ON club.favorite_list (club_id, scope, counter_id, member_id, set_at DESC);
CREATE TRIGGER favorite_list_no_update BEFORE UPDATE ON club.favorite_list
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.favorite_list');
