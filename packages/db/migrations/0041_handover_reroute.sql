-- D79 : relève à l'aveugle dont l'entrant ne se présente pas. Un responsable confie, motif à l'appui, la caisse
-- à un autre gérant : le poste inutilisé de l'absent est clos à zéro, l'argent compté par le sortant reste en
-- transit à son nom et attend le recomptage à l'aveugle du nouvel entrant. Rien n'est effacé : le transfert
-- initial passe « rerouted » et un nouveau transfert le remplace.

ALTER TABLE club.money_transfer DROP CONSTRAINT money_transfer_status_check;
ALTER TABLE club.money_transfer ADD CONSTRAINT money_transfer_status_check
  CHECK (status IN ('declared', 'received', 'to_review', 'rerouted'));

CREATE TABLE club.handover_reroute (
  club_id             uuid NOT NULL REFERENCES platform.club(id),
  id                  uuid NOT NULL,
  night_id            uuid NOT NULL,
  handover_id         uuid NOT NULL,
  absent_member_id    uuid NOT NULL,
  absent_shift_id     uuid NOT NULL,
  incoming_member_id  uuid NOT NULL,
  new_shift_id        uuid NOT NULL,
  old_transfer_id     uuid,
  new_transfer_id     uuid,
  reason              text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  decided_by          uuid NOT NULL,
  decided_at          timestamptz NOT NULL,
  operation_id        uuid NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, absent_shift_id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, handover_id) REFERENCES club.shift_handover (club_id, id),
  FOREIGN KEY (club_id, absent_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, incoming_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, absent_shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, new_shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, old_transfer_id) REFERENCES club.money_transfer (club_id, id),
  FOREIGN KEY (club_id, new_transfer_id) REFERENCES club.money_transfer (club_id, id),
  FOREIGN KEY (club_id, decided_by) REFERENCES club.member (club_id, id)
);
CREATE INDEX handover_reroute_handover ON club.handover_reroute (club_id, handover_id, created_at);
SELECT club.secure_table('club.handover_reroute');
CREATE TRIGGER handover_reroute_immutable BEFORE UPDATE OR DELETE ON club.handover_reroute
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.handover_reroute TO noctis_app;
GRANT SELECT ON club.handover_reroute TO noctis_readonly;
