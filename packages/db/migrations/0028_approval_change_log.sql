-- D34 : une demande d'accord ou sa décision réveille les appareils du club (attente longue /club/service/wait).
CREATE TRIGGER approval_request_change_log AFTER INSERT ON club.approval_request
  FOR EACH ROW EXECUTE FUNCTION club.log_change();

CREATE FUNCTION club.log_approval_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO club.change_log (club_id, entity, entity_id, op) VALUES (NEW.club_id, TG_TABLE_NAME, NEW.request_id, 'insert');
  RETURN NULL;
END $$;
CREATE TRIGGER approval_decision_change_log AFTER INSERT ON club.approval_decision
  FOR EACH ROW EXECUTE FUNCTION club.log_approval_decision();
