-- D100 : règles de gestion versionnées (établissement → espace → comptoir → emplacement).
-- D99 : reprise du stock à la prise en charge (modes A/B/C), incidents, contrôles demandés par le patron,
-- procédure exceptionnelle du mode strict. Tout est append-only ; seules les marques de traitement évoluent.
CREATE TABLE club.business_rule (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL,
  key            text NOT NULL,
  scope          text NOT NULL CHECK (scope IN ('club', 'area', 'counter', 'location')),
  scope_id       uuid,
  value          jsonb,
  previous_value jsonb,
  reason         text,
  set_by         uuid NOT NULL,
  valid_from     timestamptz NOT NULL,
  operation_id   uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, set_by) REFERENCES club.member (club_id, id),
  CHECK ((scope = 'club') = (scope_id IS NULL))
);
SELECT club.secure_table('club.business_rule');
CREATE INDEX business_rule_lookup ON club.business_rule (club_id, key, scope, scope_id, valid_from DESC);
CREATE TRIGGER business_rule_immutable BEFORE UPDATE OR DELETE ON club.business_rule
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.business_rule TO noctis_app;
GRANT SELECT ON club.business_rule TO noctis_readonly;

-- Incident signalé sur un emplacement (ex. frigo resté ouvert pendant la fermeture), traité à la reprise suivante.
CREATE TABLE club.stock_incident (
  club_id      uuid NOT NULL REFERENCES platform.club(id),
  id           uuid NOT NULL,
  location_id  uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('left_open', 'other')),
  note         text NOT NULL CHECK (length(note) BETWEEN 3 AND 300),
  reported_by  uuid NOT NULL,
  at           timestamptz NOT NULL,
  takeover_id  uuid,
  operation_id uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, reported_by) REFERENCES club.member (club_id, id)
);
SELECT club.secure_table('club.stock_incident');
CREATE TRIGGER stock_incident_guard BEFORE UPDATE ON club.stock_incident
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('takeover_id');
GRANT SELECT, INSERT, UPDATE ON club.stock_incident TO noctis_app;
GRANT SELECT ON club.stock_incident TO noctis_readonly;

-- Contrôle demandé par le patron (éventuellement surprise : invisible des employés avant la reprise).
CREATE TABLE club.stock_check_request (
  club_id      uuid NOT NULL REFERENCES platform.club(id),
  id           uuid NOT NULL,
  location_id  uuid NOT NULL,
  surprise     boolean NOT NULL,
  note         text,
  requested_by uuid NOT NULL,
  at           timestamptz NOT NULL,
  takeover_id  uuid,
  operation_id uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, requested_by) REFERENCES club.member (club_id, id)
);
SELECT club.secure_table('club.stock_check_request');
CREATE TRIGGER stock_check_request_guard BEFORE UPDATE ON club.stock_check_request
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('takeover_id');
GRANT SELECT, INSERT, UPDATE ON club.stock_check_request TO noctis_app;
GRANT SELECT ON club.stock_check_request TO noctis_readonly;

-- Prise en charge du stock d'un emplacement par un responsable, avec les règles appliquées et sa traçabilité.
CREATE TABLE club.stock_takeover (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL,
  night_id         uuid NOT NULL,
  location_id      uuid NOT NULL,
  taken_by         uuid NOT NULL,
  previous_holder  uuid,
  mode             text NOT NULL CHECK (mode IN ('auto', 'smart', 'strict')),
  rules            jsonb NOT NULL,
  last_count_id    uuid,
  last_count_at    timestamptz,
  required         text NOT NULL CHECK (required IN ('none', 'targeted', 'full')),
  reasons          jsonb NOT NULL,
  counted          jsonb NOT NULL,
  unverified       jsonb NOT NULL,
  movements        jsonb NOT NULL,
  anomaly          text,
  count_id         uuid,
  status           text NOT NULL CHECK (status IN ('confirmed', 'counted', 'to_verify')),
  at               timestamptz NOT NULL,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, night_id, location_id, taken_by),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, taken_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, previous_holder) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, count_id) REFERENCES club.stock_count (club_id, id)
);
SELECT club.secure_table('club.stock_takeover');
CREATE TRIGGER stock_takeover_immutable BEFORE UPDATE OR DELETE ON club.stock_takeover
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.stock_takeover TO noctis_app;
GRANT SELECT ON club.stock_takeover TO noctis_readonly;
ALTER TABLE club.stock_incident ADD CONSTRAINT stock_incident_takeover
  FOREIGN KEY (club_id, takeover_id) REFERENCES club.stock_takeover (club_id, id);
ALTER TABLE club.stock_check_request ADD CONSTRAINT stock_check_request_takeover
  FOREIGN KEY (club_id, takeover_id) REFERENCES club.stock_takeover (club_id, id);

-- Mode strict : procédure exceptionnelle (vente ou approvisionnement avant la reprise), autorisée et journalisée.
CREATE TABLE club.stock_takeover_bypass (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL,
  night_id      uuid NOT NULL,
  location_id   uuid NOT NULL,
  reason        text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  requested_by  uuid NOT NULL,
  authorized_by uuid NOT NULL,
  at            timestamptz NOT NULL,
  operation_id  uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, requested_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, authorized_by) REFERENCES club.member (club_id, id)
);
SELECT club.secure_table('club.stock_takeover_bypass');
CREATE TRIGGER stock_takeover_bypass_immutable BEFORE UPDATE OR DELETE ON club.stock_takeover_bypass
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.stock_takeover_bypass TO noctis_app;
GRANT SELECT ON club.stock_takeover_bypass TO noctis_readonly;

-- Harmonisation (D99) : l'ancien réglage « contrôle des restes » strict/flexible devient la règle du contrôle
-- tardif exceptionnel ; l'ancien mode d'approvisionnement devient une règle de gestion (historique conservé).
INSERT INTO club.business_rule (club_id, id, key, scope, scope_id, value, reason, set_by, valid_from, operation_id)
SELECT s.club_id, uuidv7(), 'stock.takeover.late_check', 'club', NULL,
       to_jsonb((s.value->>'mode') = 'flexible'), 'Reprise de l’ancien réglage strict/flexible (D99)',
       s.set_by, s.valid_from, s.id
  FROM club.club_setting s WHERE s.key = 'remainder_check_mode' AND s.set_by IS NOT NULL;
INSERT INTO club.business_rule (club_id, id, key, scope, scope_id, value, reason, set_by, valid_from, operation_id)
SELECT s.club_id, uuidv7(), 'stock.supply_mode', 'club', NULL, to_jsonb(s.value->>'mode'),
       'Reprise de l’ancien mode d’approvisionnement (D74, D100)', s.set_by, s.valid_from, s.id
  FROM club.club_setting s WHERE s.key = 'storeroom_mode' AND s.set_by IS NOT NULL;
