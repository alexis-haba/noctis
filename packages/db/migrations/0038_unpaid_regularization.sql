-- D83 et D76 : qualification nommée des impayés avant la clôture définitive, et régularisation d'une saisie
-- reçue après la clôture définitive par un rapport complémentaire (le rapport définitif initial reste intact).

-- Impayé constaté : le reste dû d'une facture servie reste une créance au registre (jamais effacée) ; il est
-- qualifié, motivé et suivi, au nom du serveur titulaire. Aucune retenue ni dette personnelle automatique (D8).
CREATE TABLE club.unpaid_case (
  club_id                uuid NOT NULL REFERENCES platform.club(id),
  id                     uuid NOT NULL,
  night_id               uuid NOT NULL,
  tab_id                 uuid NOT NULL,
  amount_fg              bigint NOT NULL CHECK (amount_fg > 0),
  responsible_member_id  uuid NOT NULL,
  reason                 text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  status                 text NOT NULL DEFAULT 'to_follow' CHECK (status IN ('to_follow')),
  declared_by            uuid NOT NULL,
  declared_at            timestamptz NOT NULL,
  operation_id           uuid NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, tab_id) REFERENCES club.tab (club_id, id),
  FOREIGN KEY (club_id, responsible_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, declared_by) REFERENCES club.member (club_id, id)
);
CREATE INDEX unpaid_case_tab ON club.unpaid_case (club_id, tab_id);
SELECT club.secure_table('club.unpaid_case');
CREATE TRIGGER unpaid_case_immutable BEFORE UPDATE OR DELETE ON club.unpaid_case
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.unpaid_case TO noctis_app;
GRANT SELECT ON club.unpaid_case TO noctis_readonly;

-- Rapport complémentaire : une version par régularisation, à côté du rapport définitif qui n'est jamais réécrit.
ALTER TABLE club.closing_report DROP CONSTRAINT closing_report_kind_check;
ALTER TABLE club.closing_report
  ADD CONSTRAINT closing_report_kind_check CHECK (kind IN ('provisional', 'final', 'supplementary'));
