-- D74 (validée avec ajustements) : examen des écarts (contestation, recomptage journalisé, arbitrage),
-- stock transmis à la relève (physique, endommagé, justification) et approvisionnement configurable.

-- Examen d'un écart : chaque geste est une ligne, jamais modifiée. Aucun geste ne crée de dette personnelle.
CREATE TABLE club.variance_review (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL,
  variance_kind  text NOT NULL CHECK (variance_kind IN ('cash', 'stock')),
  variance_id    uuid NOT NULL,
  action         text NOT NULL CHECK (action IN ('contest', 'recount', 'arbitrate')),
  note           text NOT NULL CHECK (length(note) BETWEEN 3 AND 500),
  -- Recomptage d'une caisse reçue : nouveau montant compté et correction portée au registre.
  recount_fg     bigint CHECK (recount_fg IS NULL OR recount_fg >= 0),
  delta_fg       bigint,
  -- Arbitrage : décision nommée (jamais une retenue automatique, D8).
  decision       text CHECK (decision IS NULL OR decision IN ('counting_error', 'accepted_loss', 'staff_follow_up')),
  ledger_tx_id   uuid,
  reviewed_by    uuid NOT NULL,
  reviewed_at    timestamptz NOT NULL,
  operation_id   uuid,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, reviewed_by) REFERENCES club.member (club_id, id),
  CHECK (action <> 'recount' OR (recount_fg IS NOT NULL AND variance_kind = 'cash')),
  CHECK (action <> 'arbitrate' OR decision IS NOT NULL)
);
CREATE INDEX variance_review_target ON club.variance_review (club_id, variance_kind, variance_id, reviewed_at);
SELECT club.secure_table('club.variance_review');
CREATE TRIGGER variance_review_immutable BEFORE UPDATE OR DELETE ON club.variance_review
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Stock transmis à la relève : comptage rattaché à la relève, unités endommagées et justification par produit.
ALTER TABLE club.stock_count ADD COLUMN handover_id uuid;
ALTER TABLE club.stock_count_line
  ADD COLUMN damaged_qty integer NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  ADD COLUMN note text CHECK (note IS NULL OR length(note) <= 200),
  ADD CONSTRAINT stock_count_line_damaged_le_counted CHECK (damaged_qty <= counted_qty);

GRANT SELECT, INSERT ON club.variance_review TO noctis_app;
GRANT SELECT ON club.variance_review TO noctis_readonly;
