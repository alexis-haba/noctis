-- NOCTIS 0002 — Schéma platform : identité, appareils, sessions, établissements, abonnements, audit.
-- docs/07_Modele_donnees.md §3.

CREATE TABLE platform.account (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  display_name    text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  phone_e164      text UNIQUE CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  email           text UNIQUE,
  password_hash   text,                 -- argon2id (étape 0.9)
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'disabled')),
  failed_logins   integer NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  is_demo         boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.device (
  id             uuid PRIMARY KEY,      -- généré par l'appareil
  platform_hint  text CHECK (platform_hint IN ('android', 'ios', 'desktop', 'other')),
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  app_version    text
);

CREATE TABLE platform.device_binding (
  account_id      uuid NOT NULL REFERENCES platform.account(id),
  device_id       uuid NOT NULL REFERENCES platform.device(id),
  pin_hash        text,
  pin_failures    integer NOT NULL DEFAULT 0 CHECK (pin_failures >= 0),
  local_key_wrap  bytea,
  created_at      timestamptz NOT NULL DEFAULT now(),
  revoked_at      timestamptz,
  revoked_reason  text,
  PRIMARY KEY (account_id, device_id)
);

-- S06 : une seule session active par compte, tous appareils confondus.
CREATE TABLE platform.session (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id     uuid NOT NULL REFERENCES platform.account(id),
  device_id      uuid NOT NULL REFERENCES platform.device(id),
  refresh_hash   text NOT NULL,
  family_id      uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  revoke_reason  text,
  CHECK (revoked_at IS NULL OR revoke_reason IS NOT NULL)
);
CREATE UNIQUE INDEX session_one_active_per_account ON platform.session (account_id) WHERE revoked_at IS NULL;

CREATE TABLE platform.club (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  name                text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  entry_regime        text NOT NULL CHECK (entry_regime IN ('free', 'paid')),
  timezone            text NOT NULL DEFAULT 'Africa/Conakry' CHECK (timezone = 'Africa/Conakry'),
  currency            text NOT NULL DEFAULT 'GNF' CHECK (currency = 'GNF'),
  kind                text NOT NULL DEFAULT 'real' CHECK (kind IN ('real', 'sandbox')),
  sandbox_of_club_id  uuid REFERENCES platform.club(id),
  status              text NOT NULL DEFAULT 'setup' CHECK (status IN ('setup', 'active', 'dormant', 'suspended', 'archived')),
  is_demo             boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid REFERENCES platform.account(id),
  CHECK ((kind = 'sandbox') = (sandbox_of_club_id IS NOT NULL))
);

CREATE TABLE platform.invitation (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  club_id             uuid NOT NULL REFERENCES platform.club(id),
  role                text NOT NULL CHECK (role IN ('owner', 'partner', 'head_manager', 'manager', 'waiter')),
  invitee_phone       text,
  token_hash          text NOT NULL UNIQUE,
  expires_at          timestamptz NOT NULL,
  used_at             timestamptz,
  used_by_account_id  uuid REFERENCES platform.account(id),
  created_by          uuid REFERENCES platform.account(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((used_at IS NULL) = (used_by_account_id IS NULL))
);

-- D19 : comptes nominatifs de l'équipe NOCTIS, 2FA obligatoire.
CREATE TABLE platform.platform_staff (
  account_id       uuid PRIMARY KEY REFERENCES platform.account(id),
  profile          text NOT NULL CHECK (profile IN ('owner', 'support', 'billing')),
  totp_secret_enc  bytea,
  totp_enabled_at  timestamptz,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- D1/D2/D4 : abonnement par club. Une seule ligne par club ; l'historique est dans subscription_event.
CREATE TABLE platform.subscription (
  club_id           uuid PRIMARY KEY REFERENCES platform.club(id),
  plan              text NOT NULL CHECK (plan IN ('standard', 'pro')),
  phase             text NOT NULL CHECK (phase IN ('trial', 'active', 'grace', 'read_only', 'archived')),
  phase_started_at  timestamptz NOT NULL DEFAULT now(),
  phase_ends_at     timestamptz,
  trial_consumed    boolean NOT NULL DEFAULT false,
  suspended         boolean NOT NULL DEFAULT false,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.subscription_event (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  kind              text NOT NULL CHECK (kind IN ('created', 'plan_changed', 'phase_changed', 'suspended', 'unsuspended', 'dormant', 'reactivated')),
  from_value        text,
  to_value          text,
  reason            text,
  actor_account_id  uuid REFERENCES platform.account(id),
  at                timestamptz NOT NULL DEFAULT now(),
  CHECK (kind NOT IN ('suspended') OR reason IS NOT NULL)
);
CREATE TRIGGER subscription_event_immutable BEFORE UPDATE OR DELETE ON platform.subscription_event
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Historique automatique de l'abonnement : toute modification de formule ou de phase est tracée.
CREATE FUNCTION platform.subscription_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO platform.subscription_event (club_id, kind, to_value) VALUES (NEW.club_id, 'created', NEW.plan || '/' || NEW.phase);
  ELSE
    IF NEW.plan IS DISTINCT FROM OLD.plan THEN
      INSERT INTO platform.subscription_event (club_id, kind, from_value, to_value, actor_account_id)
      VALUES (NEW.club_id, 'plan_changed', OLD.plan, NEW.plan, NULLIF(current_setting('app.account_id', true), '')::uuid);
    END IF;
    IF NEW.phase IS DISTINCT FROM OLD.phase THEN
      INSERT INTO platform.subscription_event (club_id, kind, from_value, to_value, actor_account_id)
      VALUES (NEW.club_id, 'phase_changed', OLD.phase, NEW.phase, NULLIF(current_setting('app.account_id', true), '')::uuid);
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER subscription_history BEFORE INSERT OR UPDATE ON platform.subscription
  FOR EACH ROW EXECUTE FUNCTION platform.subscription_history();
CREATE TRIGGER subscription_no_delete BEFORE DELETE ON platform.subscription
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_delete();

-- Matrice Permissions v1 (référence, lecture seule pour les clubs) — chargée depuis packages/domain.
CREATE TABLE platform.role_permission_ceiling (
  matrix_version  text NOT NULL,
  permission_key  text NOT NULL,
  role            text NOT NULL CHECK (role IN ('owner', 'head_manager', 'manager', 'waiter')),
  cell            text NOT NULL CHECK (cell IN ('Oui', 'Non', 'Personnel', 'Affecté', 'Origine', 'Sur accord', 'Mission')),
  plan            text NOT NULL CHECK (plan IN ('Toutes', 'Pro')),
  PRIMARY KEY (matrix_version, permission_key, role)
);

CREATE TABLE platform.platform_audit (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  actor_account_id  uuid REFERENCES platform.account(id),
  action            text NOT NULL,
  target_type       text NOT NULL,
  target_id         text,
  club_id           uuid REFERENCES platform.club(id),
  before            jsonb,
  after             jsonb,
  reason            text,
  at                timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER platform_audit_immutable BEFORE UPDATE OR DELETE ON platform.platform_audit
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
