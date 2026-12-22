-- 0027 : D34 — demandes d'accord à distance (parcours complet du responsable).
-- Le demandeur prépare l'opération EXACTE (enveloppe), l'envoie avec la demande au responsable choisi ;
-- le responsable l'accepte (accord « confirmation » lié à l'identifiant et à l'empreinte de l'opération)
-- ou la refuse avec un motif. Rien n'est appliqué tant que l'opération elle-même n'arrive pas avec cet
-- accord : aucune autorisation implicite. Demandes et décisions sont append-only (historique complet).

CREATE TABLE club.approval_request (
  club_id               uuid NOT NULL REFERENCES platform.club(id),
  id                    uuid NOT NULL,
  night_id              uuid,
  permission_key        text NOT NULL,
  requester_member_id   uuid NOT NULL,
  requester_device_id   uuid,
  approver_member_id    uuid NOT NULL,
  target_operation_id   uuid NOT NULL,
  target_type           text NOT NULL,
  target_envelope       jsonb NOT NULL,
  target_hash           text NOT NULL CHECK (target_hash ~ '^[0-9a-f]{64}$'),
  amount_fg             bigint CHECK (amount_fg >= 0),
  note                  text CHECK (length(note) <= 280),
  expires_at            timestamptz NOT NULL,
  operation_id          uuid NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, target_operation_id),
  FOREIGN KEY (club_id, requester_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, approver_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (approver_member_id <> requester_member_id)
);
CREATE INDEX approval_request_approver ON club.approval_request (club_id, approver_member_id, created_at DESC);
CREATE INDEX approval_request_requester ON club.approval_request (club_id, requester_member_id, created_at DESC);
CREATE TRIGGER approval_request_immutable BEFORE UPDATE ON club.approval_request
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.approval_request');

-- Une seule décision par demande : accordée, refusée (motif obligatoire) ou annulée par le demandeur.
CREATE TABLE club.approval_decision (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  request_id       uuid NOT NULL,
  decision         text NOT NULL CHECK (decision IN ('granted', 'refused', 'cancelled')),
  reason           text CHECK (length(reason) <= 500),
  by_member_id     uuid NOT NULL,
  approval_id      uuid,
  at               timestamptz NOT NULL,
  operation_id     uuid NOT NULL,
  PRIMARY KEY (club_id, request_id),
  FOREIGN KEY (club_id, request_id) REFERENCES club.approval_request (club_id, id),
  FOREIGN KEY (club_id, approval_id) REFERENCES club.approval (club_id, id),
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (decision <> 'refused' OR length(trim(reason)) >= 3),
  CHECK ((decision = 'granted') = (approval_id IS NOT NULL))
);
CREATE TRIGGER approval_decision_immutable BEFORE UPDATE ON club.approval_decision
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.approval_decision');
