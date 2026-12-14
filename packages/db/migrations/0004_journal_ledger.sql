-- NOCTIS 0004 — Journal d'opérations idempotent et registre en partie double (ADR 0006, modèle §7 et §13).

-- Garde générique de colonnes : seules les colonnes listées en arguments peuvent changer.
CREATE FUNCTION platform.guard_columns() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := to_jsonb(OLD);
  n jsonb := to_jsonb(NEW);
  c text;
BEGIN
  FOREACH c IN ARRAY TG_ARGV LOOP
    o := o - c;
    n := n - c;
  END LOOP;
  IF o IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: modification interdite sur %.% (seules % peuvent évoluer)',
      TG_TABLE_SCHEMA, TG_TABLE_NAME, array_to_string(TG_ARGV, ', ') USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;

-- ---------- Journal d'opérations ----------
CREATE TABLE club.operation (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL,                 -- UUIDv7 généré à la saisie (D12)
  device_id         uuid REFERENCES platform.device(id),
  device_seq        bigint CHECK (device_seq > 0),
  account_id        uuid REFERENCES platform.account(id),
  member_id         uuid,
  type              text NOT NULL,
  schema_version    integer NOT NULL DEFAULT 1,
  payload           jsonb NOT NULL,
  payload_hash      text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  night_id          uuid,
  occurred_at       timestamptz NOT NULL,          -- heure de l'appareil
  clock_offset_ms   integer,
  captured_offline  boolean NOT NULL DEFAULT false,
  received_at       timestamptz NOT NULL DEFAULT now(),
  source            text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'qr', 'paper_backup', 'server')),
  status            text NOT NULL CHECK (status IN ('applied', 'rejected', 'quarantined')),
  late              boolean NOT NULL DEFAULT false, -- arrivée après la fin de service de sa soirée (D28)
  result            jsonb NOT NULL,
  error_code        text,
  duration_ms       integer,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, device_id, device_seq),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  CHECK (id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7'),
  CHECK ((status = 'applied') = (error_code IS NULL)),
  CHECK (source = 'server' OR (device_id IS NOT NULL AND device_seq IS NOT NULL))
);
CREATE INDEX operation_by_night ON club.operation (club_id, night_id);
CREATE TRIGGER operation_immutable BEFORE UPDATE OR DELETE ON club.operation
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Quarantaine (D21) : jamais supprimée ; résolue une seule fois par une personne nommée.
CREATE TABLE club.quarantine_item (
  club_id        uuid NOT NULL REFERENCES platform.club(id),
  id             uuid NOT NULL DEFAULT uuidv7(),
  operation_id   uuid NOT NULL,
  reason_code    text NOT NULL,
  detail         jsonb,
  assigned_role  text NOT NULL DEFAULT 'head_manager',
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolution     text CHECK (resolution IN ('applied', 'applied_as_exception', 'rejected_with_reason')),
  resolved_by    uuid,
  resolved_at    timestamptz,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, operation_id),
  FOREIGN KEY (club_id, resolved_by) REFERENCES club.member (club_id, id),
  CHECK ((status = 'resolved') = (resolution IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL))
);
CREATE FUNCTION club.quarantine_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'resolved' THEN RAISE EXCEPTION 'NOCTIS_IMMUTABLE: élément déjà résolu' USING HINT = 'IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quarantine_guard BEFORE UPDATE ON club.quarantine_item FOR EACH ROW EXECUTE FUNCTION club.quarantine_guard();
CREATE TRIGGER quarantine_columns BEFORE UPDATE ON club.quarantine_item
  FOR EACH ROW EXECUTE FUNCTION platform.guard_columns('status', 'resolution', 'resolved_by', 'resolved_at', 'note');

-- Flux de changements (synchronisation descendante, finalisée à l'étape 0.12).
-- xid permet de ne livrer que les transactions validées (curseur sûr malgré l'ordre des commits).
CREATE TABLE club.change_log (
  club_id    uuid NOT NULL REFERENCES platform.club(id),
  seq        bigint GENERATED ALWAYS AS IDENTITY,
  xid        xid8 NOT NULL DEFAULT pg_current_xact_id(),
  entity     text NOT NULL,
  entity_id  uuid NOT NULL,
  op         text NOT NULL CHECK (op IN ('insert', 'update')),
  audience   text NOT NULL DEFAULT 'club',
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, seq)
);
CREATE TRIGGER change_log_immutable BEFORE UPDATE OR DELETE ON club.change_log
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Numérotations lisibles attribuées uniquement par le serveur (D12) : #N par soirée, reçus par année.
CREATE TABLE club.number_sequence (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  scope       text NOT NULL,
  last_value  bigint NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  PRIMARY KEY (club_id, scope)
);
CREATE FUNCTION club.number_sequence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.last_value <> OLD.last_value + 1 THEN
    RAISE EXCEPTION 'NOCTIS_SEQUENCE: une numérotation ne recule ni ne saute' USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER number_sequence_guard BEFORE UPDATE ON club.number_sequence
  FOR EACH ROW EXECUTE FUNCTION club.number_sequence_guard();

-- ---------- Registre ----------
CREATE TABLE club.ledger_account (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL DEFAULT uuidv7(),
  kind              text NOT NULL CHECK (kind IN (
                      'drawer', 'safe', 'mobile_pending', 'mobile', 'bank_pending', 'bank',
                      'waiter_cash', 'transit', 'staff_advance', 'staff_debt', 'staff_payable', 'tips_payable',
                      'tab_receivable', 'customer_credit', 'change_due', 'customer_prepaid',
                      'inter_counter', 'cash_variance',
                      'sales', 'discounts', 'offered', 'expenses', 'owner_drawings', 'external',
                      'stock_free', 'stock_reserved', 'stock_transit', 'stock_quarantine', 'open_bottle', 'custody',
                      'stock_out', 'stock_loss', 'stock_unexplained', 'stock_external')),
  unit              text NOT NULL CHECK (unit IN ('FG', 'unit', 'ml')),
  product_id        uuid,
  dim_key           text NOT NULL,                 -- dimensions canoniques, ex. « shift=… »
  non_negative      boolean NOT NULL,
  shift_id          uuid,
  member_id         uuid,
  location_id       uuid,
  money_account_id  uuid,
  night_id          uuid,
  counter_id        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, kind, dim_key, product_id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, shift_id) REFERENCES club.shift (club_id, id),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, money_account_id) REFERENCES club.money_account (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id),
  CHECK ((unit = 'FG') = (product_id IS NULL))
);
CREATE TRIGGER ledger_account_immutable BEFORE UPDATE OR DELETE ON club.ledger_account
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

CREATE TABLE club.ledger_tx (
  club_id         uuid NOT NULL REFERENCES platform.club(id),
  id              uuid NOT NULL DEFAULT uuidv7(),
  night_id        uuid,
  kind            text NOT NULL,
  occurred_at     timestamptz NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  reverses_tx_id  uuid,
  source_table    text,
  source_id       uuid,
  operation_id    uuid,
  memo            text,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, reverses_tx_id),               -- une transaction n'est contre-passée qu'une fois
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, reverses_tx_id) REFERENCES club.ledger_tx (club_id, id)
);
CREATE TRIGGER ledger_tx_immutable BEFORE UPDATE OR DELETE ON club.ledger_tx
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

CREATE TABLE club.ledger_entry (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  tx_id       uuid NOT NULL,
  account_id  uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount <> 0),
  value_fg    bigint,                               -- valeur au coût (stock), D17
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, tx_id) REFERENCES club.ledger_tx (club_id, id),
  FOREIGN KEY (club_id, account_id) REFERENCES club.ledger_account (club_id, id)
);
CREATE INDEX ledger_entry_by_tx ON club.ledger_entry (club_id, tx_id);
CREATE INDEX ledger_entry_by_account ON club.ledger_entry (club_id, account_id);
CREATE TRIGGER ledger_entry_immutable BEFORE UPDATE OR DELETE ON club.ledger_entry
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Solde matérialisé, mis à jour dans la même transaction que l'écriture.
-- La contrainte de non-négativité est ABSOLUE (stock et caisses) : c'est le dernier rempart.
CREATE TABLE club.ledger_balance (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  account_id    uuid NOT NULL,
  balance       bigint NOT NULL DEFAULT 0,
  value_fg      bigint NOT NULL DEFAULT 0,
  non_negative  boolean NOT NULL,
  last_tx_id    uuid,
  PRIMARY KEY (club_id, account_id),
  FOREIGN KEY (club_id, account_id) REFERENCES club.ledger_account (club_id, id),
  CONSTRAINT ledger_balance_non_negative CHECK (NOT non_negative OR balance >= 0)
);

CREATE FUNCTION club.ledger_entry_apply() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, club AS $$
BEGIN
  INSERT INTO club.ledger_balance (club_id, account_id, non_negative)
  SELECT NEW.club_id, NEW.account_id, a.non_negative FROM club.ledger_account a
   WHERE a.club_id = NEW.club_id AND a.id = NEW.account_id
  ON CONFLICT DO NOTHING;
  UPDATE club.ledger_balance
     SET balance = balance + NEW.amount,
         value_fg = value_fg + coalesce(NEW.value_fg, 0),
         last_tx_id = NEW.tx_id
   WHERE club_id = NEW.club_id AND account_id = NEW.account_id;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_entry_apply BEFORE INSERT ON club.ledger_entry
  FOR EACH ROW EXECUTE FUNCTION club.ledger_entry_apply();

-- Équilibre : pour chaque transaction et chaque couple (unité, produit), Σ montants = 0 (contrôle au COMMIT).
CREATE FUNCTION club.ledger_tx_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bad record;
BEGIN
  SELECT a.unit, a.product_id, sum(e.amount) AS s INTO bad
    FROM club.ledger_entry e
    JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
   WHERE e.club_id = NEW.club_id AND e.tx_id = NEW.tx_id
   GROUP BY a.unit, a.product_id
  HAVING sum(e.amount) <> 0
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'NOCTIS_LEDGER_UNBALANCED: transaction % déséquilibrée (% %, écart %)',
      NEW.tx_id, bad.unit, coalesce(bad.product_id::text, ''), bad.s USING HINT = 'UNBALANCED';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_tx_balanced AFTER INSERT ON club.ledger_entry
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION club.ledger_tx_balanced();
