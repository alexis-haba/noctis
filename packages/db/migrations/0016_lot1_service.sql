-- 0016 — Lot 1 : première démonstration de service.
-- 1. D46 : espaces activables (un espace se désactive, il ne se supprime pas : des factures y renvoient).
-- 2. S19 : demande d'annulation d'une ligne déjà acceptée. Le serveur demande avec un motif ; seul le gérant
--    qui a accepté la ligne (ou son remplaçant officiel) la valide ou la refuse. La validation est une
--    annulation ordinaire (line.cancel) rattachée à la demande : stock et argent passent par le registre.

ALTER TABLE club.area ADD COLUMN active boolean NOT NULL DEFAULT true;

CREATE TABLE club.cancel_request (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL,
  night_id         uuid NOT NULL,
  line_id          uuid NOT NULL,
  qty              integer NOT NULL CHECK (qty > 0),
  reason           text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  requested_by     uuid NOT NULL,
  requested_at     timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  decided_by       uuid,
  decided_at       timestamptz,
  decline_reason   text,
  cancellation_id  uuid,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, line_id) REFERENCES club.order_line (club_id, id),
  FOREIGN KEY (club_id, requested_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, decided_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, cancellation_id) REFERENCES club.line_cancellation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK ((status = 'pending') = (decided_by IS NULL)),
  CHECK (status <> 'approved' OR cancellation_id IS NOT NULL),
  CHECK (status <> 'declined' OR decline_reason IS NOT NULL)
);
-- Une seule demande en attente par ligne.
CREATE UNIQUE INDEX cancel_request_one_pending ON club.cancel_request (club_id, line_id) WHERE status = 'pending';
SELECT club.secure_table('club.cancel_request');
CREATE TRIGGER cancel_request_change_log AFTER INSERT OR UPDATE ON club.cancel_request
  FOR EACH ROW EXECUTE FUNCTION club.log_change();
