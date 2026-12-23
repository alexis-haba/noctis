-- D75 : dossier de suivi des écarts non arbitrés (responsable du traitement nommé, historique conservé).
-- D83 : un impayé distingue le titulaire de la facture, les auteurs réels du crédit (qui ont pris les commandes
-- restées dues) et le responsable du recouvrement. Un impayé client n'est jamais une dette personnelle du serveur.

ALTER TABLE club.unpaid_case
  ADD COLUMN credit_author_ids     uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN recovery_member_id    uuid,
  ADD FOREIGN KEY (club_id, recovery_member_id) REFERENCES club.member (club_id, id);
COMMENT ON COLUMN club.unpaid_case.responsible_member_id IS 'Titulaire de la facture au moment de la qualification';

-- Affectation du traitement d'un écart : chaque affectation est une ligne (la dernière fait foi), jamais modifiée.
CREATE TABLE club.variance_assignment (
  club_id             uuid NOT NULL REFERENCES platform.club(id),
  id                  uuid NOT NULL,
  night_id            uuid NOT NULL,
  variance_kind       text NOT NULL CHECK (variance_kind IN ('cash', 'stock')),
  variance_id         uuid NOT NULL,
  assignee_member_id  uuid NOT NULL,
  assigned_by         uuid NOT NULL,
  assigned_at         timestamptz NOT NULL,
  note                text CHECK (note IS NULL OR length(note) BETWEEN 3 AND 300),
  operation_id        uuid NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, assignee_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, assigned_by) REFERENCES club.member (club_id, id)
);
CREATE INDEX variance_assignment_variance ON club.variance_assignment (club_id, variance_kind, variance_id, created_at);
CREATE INDEX variance_assignment_assignee ON club.variance_assignment (club_id, assignee_member_id);
SELECT club.secure_table('club.variance_assignment');
CREATE TRIGGER variance_assignment_immutable BEFORE UPDATE OR DELETE ON club.variance_assignment
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.variance_assignment TO noctis_app;
GRANT SELECT ON club.variance_assignment TO noctis_readonly;
