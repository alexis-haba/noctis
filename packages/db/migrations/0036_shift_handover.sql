-- S12 (planche Indigo 09) : relève d'un gérant au comptoir, normale, provisoire ou forcée.
-- Une seule opération : comptage du sortant (écart à son nom), clôture de son poste, ouverture du poste de
-- l'entrant, et remise de la caisse en deux temps (D6) : l'argent compté est « en transit » au nom du
-- sortant jusqu'au comptage de l'entrant ; un écart entre les deux comptages est examiné, jamais effacé.
-- Les opérations passées gardent leur auteur et leur poste.

ALTER TABLE club.money_transfer DROP CONSTRAINT money_transfer_kind_check;
ALTER TABLE club.money_transfer ADD CONSTRAINT money_transfer_kind_check
  CHECK (kind IN ('cash_handover', 'safe_deposit', 'bank_deposit', 'float', 'shift_handover'));

CREATE TABLE club.shift_handover (
  club_id              uuid NOT NULL REFERENCES platform.club (id),
  id                   uuid NOT NULL,
  night_id             uuid NOT NULL,
  counter_id           uuid NOT NULL,
  from_shift_id        uuid NOT NULL,
  to_shift_id          uuid NOT NULL,
  outgoing_member_id   uuid NOT NULL,
  incoming_member_id   uuid NOT NULL,
  kind                 text NOT NULL CHECK (kind IN ('normal', 'provisional', 'forced')),
  reason               text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 500),
  expected_cash_fg     bigint NOT NULL,
  counted_cash_fg      bigint NOT NULL CHECK (counted_cash_fg >= 0),
  transfer_id          uuid,
  declared_by          uuid NOT NULL,
  declared_at          timestamptz NOT NULL,
  operation_id         uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, from_shift_id),
  UNIQUE (club_id, to_shift_id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, from_shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, to_shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, outgoing_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, incoming_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, declared_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, transfer_id) REFERENCES club.money_transfer (club_id, id),
  -- Relève sans le titulaire (forcée) : motif obligatoire.
  CHECK (kind <> 'forced' OR reason IS NOT NULL),
  CHECK (outgoing_member_id <> incoming_member_id)
);
CREATE INDEX shift_handover_night ON club.shift_handover (club_id, night_id, declared_at);
SELECT club.secure_table('club.shift_handover');
CREATE TRIGGER shift_handover_immutable BEFORE UPDATE OR DELETE ON club.shift_handover
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
