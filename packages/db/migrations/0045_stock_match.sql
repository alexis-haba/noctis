-- Lot 3 · 3.3 (S28) : un excédent (+2 au comptoir A) et un manquant (−2 au comptoir B) restent visibles chacun de
-- leur côté jusqu'à la validation motivée d'un rapprochement (transfert oublié). Aucune compensation automatique.
-- Le rapprochement est une ligne immuable ; il solde les deux écarts par une écriture de stock entre leurs comptes.

CREATE TABLE club.stock_match (
  club_id            uuid NOT NULL REFERENCES platform.club(id),
  id                 uuid NOT NULL,
  product_id         uuid NOT NULL,
  plus_variance_id   uuid NOT NULL,
  minus_variance_id  uuid NOT NULL,
  qty                integer NOT NULL CHECK (qty > 0),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  validated_by       uuid NOT NULL,
  authorized_by      uuid,
  at                 timestamptz NOT NULL,
  ledger_tx_id       uuid NOT NULL,
  operation_id       uuid NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, plus_variance_id),
  UNIQUE (club_id, minus_variance_id),
  CHECK (plus_variance_id <> minus_variance_id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, plus_variance_id) REFERENCES club.stock_variance (club_id, id),
  FOREIGN KEY (club_id, minus_variance_id) REFERENCES club.stock_variance (club_id, id),
  FOREIGN KEY (club_id, validated_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, authorized_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ledger_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
SELECT club.secure_table('club.stock_match');
CREATE TRIGGER stock_match_immutable BEFORE UPDATE OR DELETE ON club.stock_match
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON club.stock_match TO noctis_app;
GRANT SELECT ON club.stock_match TO noctis_readonly;
