-- 0015 — Étape 0.12 : synchronisation hors ligne et QR signés.
-- 1. Clé publique de signature de chaque appareil (ECDSA P-256), enregistrée une fois : une opération
--    transmise par QR (ou portée par un autre appareil) prouve ainsi qu'elle a été saisie sur son appareil
--    d'origine, sans modification.
-- 2. Mémo de soirée : opération de démonstration qui prouve la chaîne complète (feuille de route 0.12).
-- 3. Numéro de réception côté serveur : curseur du flux de changements (un mémo saisi hors ligne arrive
--    tard, avec un identifiant ancien : on ne peut pas paginer sur l'identifiant).

ALTER TABLE platform.device
  ADD COLUMN public_key       text CHECK (public_key IS NULL OR length(public_key) BETWEEN 40 AND 400),
  ADD COLUMN key_registered_at timestamptz;

CREATE TABLE club.memo (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL,
  night_id       uuid,
  author_id      uuid NOT NULL,
  body           text NOT NULL CHECK (length(body) BETWEEN 1 AND 280),
  written_at     timestamptz NOT NULL,
  -- appareil d'origine et voie d'arrivée (application, QR relayé par un autre appareil)
  device_id      uuid,
  source         text NOT NULL CHECK (source IN ('app', 'qr', 'paper_backup', 'server')),
  relayed_by     uuid,
  received_seq   bigint GENERATED ALWAYS AS IDENTITY,
  operation_id   uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, author_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, relayed_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX memo_received_seq ON club.memo (club_id, received_seq);
CREATE TRIGGER memo_immutable BEFORE UPDATE ON club.memo
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.memo');
CREATE TRIGGER memo_change_log AFTER INSERT ON club.memo
  FOR EACH ROW EXECUTE FUNCTION club.log_change();
