-- NOCTIS 0003 — Schéma club : équipe, droits, lieux, catalogue, prix, soirées, postes, audit.
-- Chaque table : club_id NOT NULL, PK (club_id, id), clés étrangères composites (P1).
-- docs/07_Modele_donnees.md §4 et §5.1.

-- ---------- Équipe et droits ----------
CREATE TABLE club.member (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL DEFAULT uuidv7(),
  account_id    uuid NOT NULL REFERENCES platform.account(id),
  display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'left')),
  joined_at     timestamptz NOT NULL DEFAULT now(),
  left_at       timestamptz,
  left_reason   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, account_id),
  CHECK ((status = 'left') = (left_at IS NOT NULL)),
  CHECK (left_at IS NULL OR left_reason IS NOT NULL)
);

-- Fonction permanente datée (S03) : pas de chevauchement ; un seul patron à la fois.
CREATE TABLE club.member_role_period (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  member_id   uuid NOT NULL,
  role        text NOT NULL CHECK (role IN ('owner', 'partner', 'head_manager', 'manager', 'waiter')),
  valid       tstzrange NOT NULL CHECK (NOT isempty(valid) AND lower(valid) IS NOT NULL),
  set_by      uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, set_by) REFERENCES club.member (club_id, id),
  EXCLUDE USING gist (club_id WITH =, member_id WITH =, valid WITH &&),
  EXCLUDE USING gist (club_id WITH =, valid WITH &&) WHERE (role = 'owner')
);

CREATE FUNCTION club.role_at(p_club uuid, p_member uuid, p_at timestamptz DEFAULT now()) RETURNS text
  LANGUAGE sql STABLE AS $$
  SELECT role FROM club.member_role_period
   WHERE club_id = p_club AND member_id = p_member AND valid @> p_at
$$;

CREATE TABLE club.area (
  club_id  uuid NOT NULL REFERENCES platform.club(id),
  id       uuid NOT NULL DEFAULT uuidv7(),
  name     text NOT NULL,
  sort     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, name)
);

CREATE TABLE club.vip_section (
  club_id  uuid NOT NULL REFERENCES platform.club(id),
  id       uuid NOT NULL DEFAULT uuidv7(),
  area_id  uuid NOT NULL,
  name     text NOT NULL,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, name),
  FOREIGN KEY (club_id, area_id) REFERENCES club.area (club_id, id)
);

CREATE TABLE club.venue_table (
  club_id         uuid NOT NULL REFERENCES platform.club(id),
  id              uuid NOT NULL DEFAULT uuidv7(),
  area_id         uuid NOT NULL,
  vip_section_id  uuid,
  label           text NOT NULL,
  capacity        integer CHECK (capacity > 0),
  active          boolean NOT NULL DEFAULT true,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, label),
  FOREIGN KEY (club_id, area_id) REFERENCES club.area (club_id, id),
  FOREIGN KEY (club_id, vip_section_id) REFERENCES club.vip_section (club_id, id)
);

CREATE TABLE club.counter (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL DEFAULT uuidv7(),
  name             text NOT NULL,
  kind             text NOT NULL DEFAULT 'bar' CHECK (kind IN ('bar', 'entry')),
  default_area_id  uuid,
  active           boolean NOT NULL DEFAULT true,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, name),
  FOREIGN KEY (club_id, default_area_id) REFERENCES club.area (club_id, id)
);

CREATE TABLE club.stock_location (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  kind        text NOT NULL CHECK (kind IN ('storeroom', 'fridge', 'counter_shelf', 'quarantine', 'custody')),
  counter_id  uuid,
  name        text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, name),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id),
  CHECK (kind <> 'fridge' OR counter_id IS NOT NULL)
);

CREATE TABLE club.money_account (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL DEFAULT uuidv7(),
  kind             text NOT NULL CHECK (kind IN ('safe', 'mobile_money', 'bank')),
  label            text NOT NULL,
  official_number  text,
  counter_id       uuid,
  active           boolean NOT NULL DEFAULT true,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, label),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id)
);

CREATE TABLE club.money_account_validator (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL DEFAULT uuidv7(),
  money_account_id  uuid NOT NULL,
  member_id         uuid NOT NULL,
  valid             tstzrange NOT NULL,
  designated_by     uuid NOT NULL,
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, money_account_id) REFERENCES club.money_account (club_id, id),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, designated_by) REFERENCES club.member (club_id, id)
);

-- Réglages versionnés (origine du tarif S64, acompte VIP D7, mode d'encaissement D6…).
CREATE TABLE club.club_setting (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  key         text NOT NULL,
  value       jsonb NOT NULL,
  valid_from  timestamptz NOT NULL DEFAULT now(),
  set_by      uuid,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, key, valid_from),
  FOREIGN KEY (club_id, set_by) REFERENCES club.member (club_id, id)
);

-- ---------- Catalogue et prix ----------
CREATE TABLE club.product (
  club_id            uuid NOT NULL REFERENCES platform.club(id),
  id                 uuid NOT NULL DEFAULT uuidv7(),
  name               text NOT NULL,
  category           text NOT NULL,
  stock_unit         text NOT NULL DEFAULT 'bottle' CHECK (stock_unit IN ('bottle', 'can', 'unit')),
  volume_ml          integer CHECK (volume_ml > 0),
  pour_tolerance_ml  integer NOT NULL DEFAULT 0 CHECK (pour_tolerance_ml >= 0),
  active             boolean NOT NULL DEFAULT true,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, name)
);

CREATE TABLE club.sale_format (
  club_id     uuid NOT NULL REFERENCES platform.club(id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  product_id  uuid NOT NULL,
  label       text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('unit', 'glass', 'shot')),
  units_out   integer CHECK (units_out > 0),
  dose_ml     integer CHECK (dose_ml > 0),
  active      boolean NOT NULL DEFAULT true,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, label),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  CHECK ((units_out IS NULL) <> (dose_ml IS NULL)),
  CHECK ((kind = 'unit') = (units_out IS NOT NULL))
);

-- Tarif versionné et append-only : un changement = une nouvelle ligne (S34, CFG-05).
-- Le tarif en vigueur à l'instant t est la ligne de plus grand valid_from ≤ t pour la même portée.
CREATE TABLE club.price (
  club_id         uuid NOT NULL REFERENCES platform.club(id),
  id              uuid NOT NULL DEFAULT uuidv7(),
  sale_format_id  uuid NOT NULL,
  area_id         uuid,
  vip_section_id  uuid,
  price_fg        bigint NOT NULL CHECK (price_fg >= 0),
  zero_reason     text,
  valid_from      timestamptz NOT NULL DEFAULT now(),
  set_by          uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, sale_format_id) REFERENCES club.sale_format (club_id, id),
  FOREIGN KEY (club_id, area_id) REFERENCES club.area (club_id, id),
  FOREIGN KEY (club_id, vip_section_id) REFERENCES club.vip_section (club_id, id),
  FOREIGN KEY (club_id, set_by) REFERENCES club.member (club_id, id),
  CHECK (price_fg > 0 OR zero_reason IS NOT NULL)
);
CREATE UNIQUE INDEX price_scope_version ON club.price (club_id, sale_format_id,
  coalesce(area_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(vip_section_id, '00000000-0000-0000-0000-000000000000'::uuid), valid_from);
CREATE TRIGGER price_immutable BEFORE UPDATE OR DELETE ON club.price
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- ---------- Soirées et postes ----------
CREATE TABLE club.night (
  club_id                  uuid NOT NULL REFERENCES platform.club(id),
  id                       uuid NOT NULL DEFAULT uuidv7(),
  business_date            date NOT NULL,
  label                    text NOT NULL,
  status                   text NOT NULL DEFAULT 'operating'
                           CHECK (status IN ('operating', 'service_ended', 'closed_provisional', 'closed_final')),
  opened_at                timestamptz NOT NULL,
  opened_by                uuid NOT NULL,
  opening_mode             text NOT NULL CHECK (opening_mode IN ('manager', 'designated_waiter', 'exceptional')),
  exceptional_reason       text,
  service_ended_at         timestamptz,
  service_ended_by         uuid,
  closed_provisional_at    timestamptz,
  closed_provisional_by    uuid,
  final_closed_at          timestamptz,
  final_closed_by          uuid,
  entry_regime             text NOT NULL CHECK (entry_regime IN ('free', 'paid')),
  -- D22 : formule et modules figés à l'ouverture.
  entitlements_snapshot    jsonb NOT NULL,
  operation_id             uuid,
  created_at               timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, opened_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, service_ended_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, closed_provisional_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, final_closed_by) REFERENCES club.member (club_id, id),
  CHECK (opening_mode <> 'exceptional' OR exceptional_reason IS NOT NULL),
  CHECK ((status = 'operating') = (service_ended_at IS NULL)),
  CHECK (status NOT IN ('closed_provisional', 'closed_final') OR closed_provisional_at IS NOT NULL),
  CHECK ((status = 'closed_final') = (final_closed_at IS NOT NULL))
);
-- D28 : une seule soirée en exploitation à la fois par établissement.
CREATE UNIQUE INDEX night_one_operating ON club.night (club_id) WHERE status = 'operating';

-- Cycle de vie à sens unique ; identité, date et instantané des droits immuables.
CREATE FUNCTION club.night_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rank_old int := array_position(ARRAY['operating','service_ended','closed_provisional','closed_final'], OLD.status);
  rank_new int := array_position(ARRAY['operating','service_ended','closed_provisional','closed_final'], NEW.status);
BEGIN
  IF rank_new < rank_old THEN
    RAISE EXCEPTION 'NOCTIS_NIGHT_BACKWARDS: % → % interdit', OLD.status, NEW.status USING HINT = 'IMMUTABLE';
  END IF;
  IF (NEW.business_date, NEW.opened_at, NEW.opened_by, NEW.entitlements_snapshot, NEW.entry_regime)
     IS DISTINCT FROM (OLD.business_date, OLD.opened_at, OLD.opened_by, OLD.entitlements_snapshot, OLD.entry_regime) THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: identité de la soirée non modifiable' USING HINT = 'IMMUTABLE';
  END IF;
  IF OLD.status = 'closed_final' THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: soirée clôturée définitivement' USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER night_guard BEFORE UPDATE ON club.night FOR EACH ROW EXECUTE FUNCTION club.night_guard();

CREATE TABLE club.mission (
  club_id             uuid NOT NULL REFERENCES platform.club(id),
  id                  uuid NOT NULL DEFAULT uuidv7(),
  member_id           uuid NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('opening', 'provisional_till', 'replacement', 'ticket_sale',
                                                    'ticket_control', 'storeroom', 'payment_validator')),
  night_id            uuid,
  counter_id          uuid,
  replaces_member_id  uuid,
  valid               tstzrange NOT NULL CHECK (NOT isempty(valid)),
  designated_by       uuid NOT NULL,
  reason              text,
  ended_at            timestamptz,
  ended_by            uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id),
  FOREIGN KEY (club_id, replaces_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, designated_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ended_by) REFERENCES club.member (club_id, id),
  CHECK (kind <> 'replacement' OR replaces_member_id IS NOT NULL)
);

-- D14 : ajustement individuel borné par la matrice (jamais au-delà du plafond du rôle).
CREATE TABLE club.permission_adjustment (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL DEFAULT uuidv7(),
  member_id        uuid NOT NULL,
  permission_key   text NOT NULL,
  effect           text NOT NULL CHECK (effect IN ('grant', 'restrict')),
  scope            jsonb NOT NULL DEFAULT '{}'::jsonb,
  valid            tstzrange NOT NULL CHECK (NOT isempty(valid)),
  author_member_id uuid NOT NULL,
  reason           text NOT NULL CHECK (length(reason) > 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, author_member_id) REFERENCES club.member (club_id, id)
);

CREATE FUNCTION club.permission_adjustment_ceiling() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_role text := club.role_at(NEW.club_id, NEW.member_id, lower(NEW.valid));
  v_cell text;
BEGIN
  IF NEW.effect = 'restrict' THEN RETURN NEW; END IF;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'NOCTIS_RIGHT_CEILING: aucune fonction active pour ce membre' USING HINT = 'RIGHT_CEILING';
  END IF;
  SELECT cell INTO v_cell FROM platform.role_permission_ceiling
   WHERE permission_key = NEW.permission_key
     AND role = CASE WHEN v_role = 'partner' THEN 'owner' ELSE v_role END
   ORDER BY matrix_version DESC LIMIT 1;
  IF v_cell IS NULL THEN
    RAISE EXCEPTION 'NOCTIS_RIGHT_CEILING: permission inconnue %', NEW.permission_key USING HINT = 'RIGHT_CEILING';
  END IF;
  IF (v_role = 'partner' AND v_cell = 'Non') OR (v_role <> 'partner' AND v_cell <> 'Sur accord') THEN
    RAISE EXCEPTION 'NOCTIS_RIGHT_CEILING: % ne peut pas recevoir % (case « % »)', v_role, NEW.permission_key, v_cell
      USING HINT = 'RIGHT_CEILING';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER permission_adjustment_ceiling BEFORE INSERT ON club.permission_adjustment
  FOR EACH ROW EXECUTE FUNCTION club.permission_adjustment_ceiling();

CREATE TABLE club.device_registration (
  club_id       uuid NOT NULL REFERENCES platform.club(id),
  id            uuid NOT NULL DEFAULT uuidv7(),
  device_id     uuid NOT NULL REFERENCES platform.device(id),
  short_code    text NOT NULL CHECK (short_code ~ '^[A-Z0-9]{2}$'),
  member_id     uuid,
  last_sync_at  timestamptz,
  revoked_at    timestamptz,
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, device_id),
  UNIQUE (club_id, short_code),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id)
);

-- Poste : tenue d'un comptoir par une personne, avec sa caisse (postes successifs autorisés).
CREATE TABLE club.shift (
  club_id            uuid NOT NULL REFERENCES platform.club(id),
  id                 uuid NOT NULL DEFAULT uuidv7(),
  night_id           uuid NOT NULL,
  counter_id         uuid NOT NULL,
  holder_member_id   uuid NOT NULL,
  kind               text NOT NULL DEFAULT 'regular' CHECK (kind IN ('regular', 'provisional', 'entry')),
  mission_id         uuid,
  opened_at          timestamptz NOT NULL,
  closed_at          timestamptz,
  previous_shift_id  uuid,
  handover_type      text CHECK (handover_type IN ('normal', 'provisional', 'forced')),
  handover_reason    text,
  operation_id       uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, night_id) REFERENCES club.night (club_id, id),
  FOREIGN KEY (club_id, counter_id) REFERENCES club.counter (club_id, id),
  FOREIGN KEY (club_id, holder_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, mission_id) REFERENCES club.mission (club_id, id),
  FOREIGN KEY (club_id, previous_shift_id) REFERENCES club.shift (club_id, id),
  CHECK (handover_type IS DISTINCT FROM 'forced' OR handover_reason IS NOT NULL),
  CHECK (kind = 'regular' OR mission_id IS NOT NULL OR kind = 'entry')
);
CREATE UNIQUE INDEX shift_one_open_per_counter ON club.shift (club_id, counter_id) WHERE closed_at IS NULL;

-- S32 : le titulaire est gérant (rôle) ou couvert par une mission (caisse provisoire, entrée).
CREATE FUNCTION club.shift_holder_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_role text := club.role_at(NEW.club_id, NEW.holder_member_id, NEW.opened_at);
BEGIN
  IF v_role IN ('owner', 'head_manager', 'manager') THEN RETURN NEW; END IF;
  IF NEW.mission_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM club.mission m
        WHERE m.club_id = NEW.club_id AND m.id = NEW.mission_id AND m.member_id = NEW.holder_member_id
          AND m.kind IN ('provisional_till', 'ticket_sale') AND m.valid @> NEW.opened_at AND m.ended_at IS NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'NOCTIS_SHIFT_HOLDER: ce membre ne peut pas tenir une caisse sans mission' USING HINT = 'RIGHT_DENIED';
END $$;
CREATE TRIGGER shift_holder_guard BEFORE INSERT ON club.shift FOR EACH ROW EXECUTE FUNCTION club.shift_holder_guard();

-- Un poste clos ne se rouvre pas ; ses faits d'origine ne changent pas.
CREATE FUNCTION club.shift_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: poste déjà clos' USING HINT = 'IMMUTABLE';
  END IF;
  IF (NEW.night_id, NEW.counter_id, NEW.holder_member_id, NEW.kind, NEW.opened_at, NEW.previous_shift_id)
     IS DISTINCT FROM (OLD.night_id, OLD.counter_id, OLD.holder_member_id, OLD.kind, OLD.opened_at, OLD.previous_shift_id) THEN
    RAISE EXCEPTION 'NOCTIS_IMMUTABLE: identité du poste non modifiable' USING HINT = 'IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shift_guard BEFORE UPDATE ON club.shift FOR EACH ROW EXECUTE FUNCTION club.shift_guard();

CREATE TABLE club.audit_event (
  club_id          uuid NOT NULL REFERENCES platform.club(id),
  id               uuid NOT NULL DEFAULT uuidv7(),
  actor_member_id  uuid,
  action           text NOT NULL,
  entity           text NOT NULL,
  entity_id        uuid,
  before           jsonb,
  after            jsonb,
  reason           text,
  device_id        uuid,
  operation_id     uuid,
  at               timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, actor_member_id) REFERENCES club.member (club_id, id)
);
CREATE TRIGGER audit_event_immutable BEFORE UPDATE OR DELETE ON club.audit_event
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
