-- D70 : catégories officielles du catalogue central, personnalisables par le Super Admin.
-- D71 : configuration par pays (devise, fuseau par défaut, formats monétaires, tarifs), versionnée.
-- Un établissement garde sa propre configuration (devise et fuseau portés par platform.club) et son
-- historique ; une nouvelle version d'un pays ne modifie jamais un établissement existant.

-- ---------------------------------------------------------------- catégories (D70)
CREATE TABLE platform.catalog_category (
  name        text PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 40),
  sort        integer NOT NULL CHECK (sort >= 0),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform.catalog_category (name, sort) VALUES
  ('Eaux', 10), ('Softs', 20), ('Jus', 30), ('Énergisants', 40), ('Bières', 50),
  ('Vins', 60), ('Champagnes', 70), ('Spiritueux', 80), ('Liqueurs', 90);

-- Fiches de départ (0031) reclassées dans les catégories officielles ; la version augmente pour que
-- les établissements reçoivent la mise à jour centrale (catalog.refresh), sans écraser leurs choix locaux.
UPDATE platform.catalog_item SET
  category = CASE
    WHEN category = 'Bière' THEN 'Bières'
    WHEN category = 'Soft' AND name ILIKE 'Eau %' THEN 'Eaux'
    WHEN category = 'Soft' THEN 'Softs'
    WHEN category = 'Énergisant' THEN 'Énergisants'
    WHEN category = 'Vin' THEN 'Vins'
    WHEN category = 'Champagne' THEN 'Champagnes'
    WHEN category = 'Spiritueux' AND brand = 'Baileys' THEN 'Liqueurs'
    WHEN category = 'Spiritueux' AND brand = 'Martini' THEN 'Vins'
    ELSE category
  END,
  version = version + 1,
  updated_at = now()
WHERE category IN ('Bière', 'Soft', 'Énergisant', 'Vin', 'Champagne')
   OR (category = 'Spiritueux' AND brand IN ('Baileys', 'Martini'));

-- ---------------------------------------------------------------- pays (D71)
CREATE TABLE platform.market (
  country     text PRIMARY KEY CHECK (country ~ '^[A-Z]{2}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  -- Ouverture d'un pays : décision du fondateur ; aucune route ne l'active aujourd'hui.
  active      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.market_version (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  country         text NOT NULL REFERENCES platform.market(country),
  version         integer NOT NULL CHECK (version >= 1),
  currency        text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  currency_label  text NOT NULL CHECK (length(currency_label) BETWEEN 1 AND 8),
  minor_digits    smallint NOT NULL DEFAULT 0 CHECK (minor_digits BETWEEN 0 AND 3),
  locale          text NOT NULL CHECK (locale ~ '^[a-z]{2}-[A-Z]{2}$'),
  timezone        text NOT NULL CHECK (length(timezone) BETWEEN 3 AND 60),
  effective_from  timestamptz NOT NULL DEFAULT now(),
  reason          text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  created_by      uuid REFERENCES platform.account(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country, version)
);

-- Grille par rôle et par formule (D1), en unités entières de la devise du pays ; NULL = indisponible.
-- Une version sans ligne de tarif = grille à définir.
CREATE TABLE platform.market_tariff (
  market_version_id  uuid NOT NULL REFERENCES platform.market_version(id),
  plan               text NOT NULL CHECK (plan IN ('standard', 'pro')),
  item               text NOT NULL CHECK (item IN ('owner', 'partner', 'head_manager', 'manager', 'waiter', 'dormant')),
  amount             bigint CHECK (amount IS NULL OR amount >= 0),
  PRIMARY KEY (market_version_id, plan, item)
);

CREATE TRIGGER market_version_immutable BEFORE UPDATE OR DELETE ON platform.market_version
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
CREATE TRIGGER market_tariff_immutable BEFORE UPDATE OR DELETE ON platform.market_tariff
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

INSERT INTO platform.market (country, name, active) VALUES
  ('GN', 'Guinée', true),
  ('SN', 'Sénégal', false),
  ('CI', 'Côte d’Ivoire', false),
  ('ML', 'Mali', false);

INSERT INTO platform.market_version (country, version, currency, currency_label, minor_digits, locale, timezone, reason)
VALUES
  ('GN', 1, 'GNF', 'FG', 0, 'fr-GN', 'Africa/Conakry', 'Configuration initiale (D1, D71)'),
  ('SN', 1, 'XOF', 'F CFA', 0, 'fr-SN', 'Africa/Dakar', 'Préparation, pays inactif (D71)'),
  ('CI', 1, 'XOF', 'F CFA', 0, 'fr-CI', 'Africa/Abidjan', 'Préparation, pays inactif (D71)'),
  ('ML', 1, 'XOF', 'F CFA', 0, 'fr-ML', 'Africa/Bamako', 'Préparation, pays inactif (D71)');

-- Grille de travail initiale de la Guinée (D1).
INSERT INTO platform.market_tariff (market_version_id, plan, item, amount)
SELECT v.id, t.plan, t.item, t.amount
  FROM platform.market_version v
  CROSS JOIN (VALUES
    ('standard', 'owner', 0::bigint), ('pro', 'owner', 500000),
    ('standard', 'partner', NULL), ('pro', 'partner', 200000),
    ('standard', 'head_manager', 250000), ('pro', 'head_manager', 350000),
    ('standard', 'manager', 150000), ('pro', 'manager', 250000),
    ('standard', 'waiter', 50000), ('pro', 'waiter', 100000),
    ('standard', 'dormant', 50000), ('pro', 'dormant', 100000)
  ) AS t(plan, item, amount)
 WHERE v.country = 'GN' AND v.version = 1;

-- Le pays d'un établissement est un pays connu, ouvert au moment de la création ou du changement.
ALTER TABLE platform.club
  ADD CONSTRAINT club_country_market FOREIGN KEY (country) REFERENCES platform.market(country);

CREATE FUNCTION platform.require_active_market() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM platform.market m WHERE m.country = NEW.country AND m.active) THEN
    RAISE EXCEPTION 'MARKET_INACTIVE' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER club_market_active BEFORE INSERT OR UPDATE OF country ON platform.club
  FOR EACH ROW EXECUTE FUNCTION platform.require_active_market();

GRANT SELECT, INSERT, UPDATE ON platform.catalog_category TO noctis_app;
GRANT SELECT ON platform.market TO noctis_app;
GRANT SELECT, INSERT ON platform.market_version, platform.market_tariff TO noctis_app;
GRANT SELECT ON platform.catalog_category, platform.market, platform.market_version,
  platform.market_tariff TO noctis_readonly;
