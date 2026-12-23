-- S66 (D85) : accord consigné hors ligne par un gérant (les deux serveurs présents) et retrait d'un accord.
-- L'accord vaut pour les saisies capturées entre son heure et celle de son retrait (hors ligne compris).
ALTER TABLE club.tab_share
  ADD COLUMN recorded_by     uuid,
  ADD COLUMN withdrawn_by    uuid,
  ADD COLUMN withdrawn_at    timestamptz,
  ADD COLUMN withdraw_reason text CHECK (withdraw_reason IS NULL OR length(withdraw_reason) BETWEEN 3 AND 300),
  ADD FOREIGN KEY (club_id, recorded_by) REFERENCES club.member (club_id, id),
  ADD FOREIGN KEY (club_id, withdrawn_by) REFERENCES club.member (club_id, id);
ALTER TABLE club.tab_share DROP CONSTRAINT tab_share_status_check;
ALTER TABLE club.tab_share ADD CONSTRAINT tab_share_status_check
  CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn'));
ALTER TABLE club.tab_share ADD CONSTRAINT tab_share_withdrawn
  CHECK ((status = 'withdrawn') = (withdrawn_at IS NOT NULL)
         AND (withdrawn_at IS NULL OR (withdrawn_by IS NOT NULL AND withdraw_reason IS NOT NULL)));
-- Consigné par un gérant : jamais par l'un des deux serveurs concernés.
ALTER TABLE club.tab_share ADD CONSTRAINT tab_share_recorded_by_third
  CHECK (recorded_by IS NULL OR (recorded_by <> requested_by AND recorded_by <> decided_by));
