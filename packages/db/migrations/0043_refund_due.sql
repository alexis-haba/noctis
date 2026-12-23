-- Complément D86–D97 (remboursement entre comptoirs, Pro) : la caisse qui a réellement encaissé rembourse
-- directement une consommation servie par un autre comptoir, sans attendre sa fermeture. Trois gestes distincts :
-- l'annulation (décidée par le gérant d'origine), le retour physique (son devenir) et le remboursement (versé par
-- le titulaire de la caisse qui a encaissé). Entre les deux, la somme est due au client (compte change_due) :
-- elle n'est ni perdue, ni comptée deux fois. Lignes immuables ; le versement est une ligne distincte.

CREATE TABLE club.refund_due (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL,
  night_id         uuid NOT NULL,
  refund_id        uuid NOT NULL,
  cancellation_id  uuid NOT NULL,
  payment_id       uuid NOT NULL,
  shift_id         uuid NOT NULL,                 -- caisse qui a encaissé, seule à pouvoir verser
  amount_fg        bigint NOT NULL CHECK (amount_fg > 0),
  ordered_by       uuid NOT NULL,
  at               timestamptz NOT NULL,
  ledger_tx_id     uuid NOT NULL,
  operation_id     uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, refund_id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, refund_id) REFERENCES club.refund (club_id, id),
  FOREIGN KEY (club_id, cancellation_id) REFERENCES club.line_cancellation (club_id, id),
  FOREIGN KEY (club_id, payment_id) REFERENCES club.payment (club_id, id),
  FOREIGN KEY (club_id, shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, ordered_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
CREATE INDEX refund_due_shift ON club.refund_due (club_id, shift_id);
SELECT club.secure_table('club.refund_due');
CREATE TRIGGER refund_due_immutable BEFORE UPDATE OR DELETE ON club.refund_due
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.refund_due TO noctis_app;
GRANT SELECT ON club.refund_due TO noctis_readonly;

CREATE TABLE club.refund_payout (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL,
  refund_due_id  uuid NOT NULL,
  shift_id       uuid NOT NULL,
  paid_by        uuid NOT NULL,
  at             timestamptz NOT NULL,
  ledger_tx_id   uuid NOT NULL,
  operation_id   uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, refund_due_id),               -- une somme due n'est versée qu'une fois
  FOREIGN KEY (club_id, refund_due_id) REFERENCES club.refund_due (club_id, id),
  FOREIGN KEY (club_id, shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, paid_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
SELECT club.secure_table('club.refund_payout');
CREATE TRIGGER refund_payout_immutable BEFORE UPDATE OR DELETE ON club.refund_payout
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.refund_payout TO noctis_app;
GRANT SELECT ON club.refund_payout TO noctis_readonly;
