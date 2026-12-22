-- D68 : enrichissement du catalogue (marques, conditionnements, codes-barres, personnalisations locales,
-- propositions au catalogue central, sources externes autorisées, propositions de photos par un gérant).
-- Aucune donnée commerciale (prix, coût, stock, vente) n'entre dans le schéma plateforme.

ALTER TABLE platform.catalog_item
  ADD COLUMN brand      text CHECK (brand IS NULL OR length(brand) BETWEEN 1 AND 60),
  ADD COLUMN packaging  text CHECK (packaging IS NULL OR length(packaging) BETWEEN 1 AND 60),
  ADD COLUMN version    integer NOT NULL DEFAULT 1 CHECK (version >= 1);

-- Codes-barres EAN/UPC d'une fiche centrale (un code ne désigne qu'une fiche).
CREATE TABLE platform.catalog_barcode (
  code        text PRIMARY KEY CHECK (code ~ '^[0-9]{8,14}$'),
  item_id     uuid NOT NULL REFERENCES platform.catalog_item (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX catalog_barcode_item ON platform.catalog_barcode (item_id);
CREATE TRIGGER catalog_barcode_immutable BEFORE UPDATE OR DELETE ON platform.catalog_barcode
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Sources externes autorisées par le Super Admin (désactivées par défaut) : licence et liste blanche d'hôtes.
CREATE TABLE platform.catalog_source (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  provider      text NOT NULL CHECK (provider IN ('openfoodfacts')),
  base_url      text NOT NULL CHECK (base_url ~ '^https?://[^/]+'),
  image_hosts   text[] NOT NULL DEFAULT '{}',
  licence       text NOT NULL CHECK (length(licence) BETWEEN 3 AND 200),
  barcode       boolean NOT NULL DEFAULT false,
  images        boolean NOT NULL DEFAULT false,
  enabled       boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER catalog_source_no_delete BEFORE DELETE ON platform.catalog_source
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_delete();

-- Proposition volontaire d'un établissement : identité du produit seulement, jamais de donnée commerciale.
CREATE TABLE platform.catalog_proposal (
  id                  uuid PRIMARY KEY,
  club_id             uuid NOT NULL REFERENCES platform.club (id),
  proposer_member_id  uuid NOT NULL,
  name                text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  brand               text CHECK (brand IS NULL OR length(brand) BETWEEN 1 AND 60),
  category            text NOT NULL CHECK (length(category) BETWEEN 1 AND 40),
  stock_unit          text NOT NULL CHECK (stock_unit IN ('bottle', 'can', 'unit')),
  volume_ml           integer CHECK (volume_ml BETWEEN 1 AND 20000),
  packaging           text CHECK (packaging IS NULL OR length(packaging) BETWEEN 1 AND 60),
  barcode             text CHECK (barcode IS NULL OR barcode ~ '^[0-9]{8,14}$'),
  image               bytea CHECK (image IS NULL OR octet_length(image) BETWEEN 1 AND 61440),
  note                text CHECK (note IS NULL OR length(note) <= 280),
  operation_id        uuid NOT NULL UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (club_id, proposer_member_id) REFERENCES club.member (club_id, id)
);
CREATE INDEX catalog_proposal_club ON platform.catalog_proposal (club_id, created_at);
CREATE TRIGGER catalog_proposal_immutable BEFORE UPDATE OR DELETE ON platform.catalog_proposal
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

CREATE TABLE platform.catalog_proposal_decision (
  proposal_id        uuid PRIMARY KEY REFERENCES platform.catalog_proposal (id),
  decision           text NOT NULL CHECK (decision IN ('accepted', 'rejected')),
  reason             text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 500),
  item_id            uuid REFERENCES platform.catalog_item (id),
  author_account_id  uuid NOT NULL REFERENCES platform.account (id),
  at                 timestamptz NOT NULL DEFAULT now(),
  CHECK ((decision = 'accepted') = (item_id IS NOT NULL)),
  CHECK (decision = 'accepted' OR reason IS NOT NULL)
);
CREATE TRIGGER catalog_proposal_decision_immutable BEFORE UPDATE OR DELETE ON platform.catalog_proposal_decision
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

GRANT SELECT, INSERT ON platform.catalog_barcode, platform.catalog_proposal, platform.catalog_proposal_decision TO noctis_app;
GRANT SELECT, INSERT, UPDATE ON platform.catalog_source TO noctis_app;
GRANT SELECT ON platform.catalog_barcode, platform.catalog_source, platform.catalog_proposal,
  platform.catalog_proposal_decision TO noctis_readonly;

-- Côté club : code-barres local, champs personnalisés (jamais écrasés), version centrale appliquée.
ALTER TABLE club.product
  ADD COLUMN barcode          text CHECK (barcode IS NULL OR barcode ~ '^[0-9]{8,14}$'),
  ADD COLUMN overrides        text[] NOT NULL DEFAULT '{}',
  ADD COLUMN catalog_version  integer;
CREATE UNIQUE INDEX product_barcode ON club.product (club_id, barcode) WHERE barcode IS NOT NULL;

-- Photo proposée par un gérant : attend la validation (ou le refus motivé) d'un gestionnaire du catalogue.
ALTER TABLE club.product_photo ADD COLUMN proposed boolean NOT NULL DEFAULT false;
CREATE TABLE club.product_photo_decision (
  club_id          uuid NOT NULL REFERENCES platform.club (id),
  photo_id         uuid NOT NULL,
  decision         text NOT NULL CHECK (decision IN ('accepted', 'refused')),
  reason           text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 280),
  by_member_id     uuid NOT NULL,
  operation_id     uuid NOT NULL,
  at               timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, photo_id),
  FOREIGN KEY (club_id, photo_id) REFERENCES club.product_photo (club_id, id),
  FOREIGN KEY (club_id, by_member_id) REFERENCES club.member (club_id, id),
  CHECK (decision = 'accepted' OR reason IS NOT NULL)
);
CREATE TRIGGER product_photo_decision_immutable BEFORE UPDATE ON club.product_photo_decision
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.product_photo_decision');
-- Réveil des appareils : photo proposée, puis décision.
CREATE FUNCTION club.log_photo_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO club.change_log (club_id, entity, entity_id, op) VALUES (NEW.club_id, TG_TABLE_NAME, NEW.photo_id, 'insert');
  RETURN NULL;
END $$;
CREATE TRIGGER product_photo_decision_change_log AFTER INSERT ON club.product_photo_decision
  FOR EACH ROW EXECUTE FUNCTION club.log_photo_decision();
CREATE TRIGGER product_photo_change_log AFTER INSERT ON club.product_photo
  FOR EACH ROW EXECUTE FUNCTION club.log_change();
