-- 0017 — Lot 1 : factures partagées (D50) et déclaration par code de secours (D45, précisé par D51).
--
-- 1. D50 (anticipation de S66) : un deuxième serveur DEMANDE au titulaire d'ajouter des consommations sur sa
--    facture. Seul le titulaire répond, explicitement (« le silence ne suffit pas »). Accordé : le demandeur
--    peut commander sur cette facture ; chaque commande garde son serveur (service_order.waiter_member_id).
--    Refusé : il ouvre une facture distincte. Une demande refusée ou accordée n'est jamais effacée.
-- 2. D51 : code de secours d'une saisie, calculé par le serveur à l'enregistrement (identité de la saisie).
--    Une déclaration par code n'a AUCUN effet financier ni de stock : elle est rapprochée de la saisie signée
--    d'origine (« Rapprochée ») ou passe « À vérifier » (écart, ou saisie jamais arrivée).

CREATE TABLE club.tab_share (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL,
  night_id       uuid NOT NULL,
  tab_id         uuid NOT NULL,
  requested_by   uuid NOT NULL,
  requested_at   timestamptz NOT NULL,
  note           text CHECK (note IS NULL OR length(note) <= 200),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  decided_by     uuid,
  decided_at     timestamptz,
  decline_reason text,
  operation_id   uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, tab_id) REFERENCES club.tab (club_id, id),
  FOREIGN KEY (club_id, requested_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, decided_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK ((status = 'pending') = (decided_by IS NULL)),
  CHECK (status <> 'declined' OR decline_reason IS NOT NULL),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);
-- Une seule demande ouverte ou accordée par serveur et par facture.
CREATE UNIQUE INDEX tab_share_one_live ON club.tab_share (club_id, tab_id, requested_by)
  WHERE status IN ('pending', 'accepted');
SELECT club.secure_table('club.tab_share');
CREATE TRIGGER tab_share_change_log AFTER INSERT OR UPDATE ON club.tab_share
  FOR EACH ROW EXECUTE FUNCTION club.log_change();

-- Code de secours de chaque saisie enregistrée (calculé par le moteur ; les saisies antérieures n'en ont pas).
ALTER TABLE club.operation ADD COLUMN rescue_code text CHECK (rescue_code ~ '^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$');
CREATE INDEX operation_by_rescue_code ON club.operation (club_id, rescue_code) WHERE rescue_code IS NOT NULL;

CREATE TABLE club.rescue_declaration (
  club_id              uuid NOT NULL REFERENCES platform.club(id),
  id                   uuid NOT NULL,
  night_id             uuid NOT NULL,
  code                 text NOT NULL CHECK (code ~ '^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
  kind                 text NOT NULL CHECK (kind IN ('order', 'payment', 'cash_handover', 'other')),
  amount_fg            bigint CHECK (amount_fg IS NULL OR amount_fg > 0),
  note                 text CHECK (note IS NULL OR length(note) <= 200),
  declared_by          uuid NOT NULL,
  declared_at          timestamptz NOT NULL,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'matched', 'to_review')),
  matched_operation_id uuid,
  review_reason        text CHECK (review_reason IN ('kind_mismatch', 'amount_mismatch', 'night_mismatch', 'missing')),
  resolved_at          timestamptz,
  operation_id         uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, declared_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, matched_operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK ((status = 'pending') = (resolved_at IS NULL)),
  CHECK (status <> 'to_review' OR review_reason IS NOT NULL),
  CHECK (status <> 'matched' OR matched_operation_id IS NOT NULL)
);
CREATE INDEX rescue_declaration_pending ON club.rescue_declaration (club_id, code) WHERE status = 'pending';
SELECT club.secure_table('club.rescue_declaration');
CREATE TRIGGER rescue_declaration_change_log AFTER INSERT OR UPDATE ON club.rescue_declaration
  FOR EACH ROW EXECUTE FUNCTION club.log_change();
