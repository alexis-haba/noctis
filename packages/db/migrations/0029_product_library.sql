-- D66 : bibliothèque centrale de produits (Super Admin), adoptée et personnalisée par chaque établissement.
-- Prix, coûts et stocks restent propres à l'établissement (club.price, registre) : la bibliothèque n'en porte aucun.

-- Illustrations par défaut : WebP compressé (60 Ko au plus), jamais modifiées ni supprimées.
CREATE TABLE platform.catalog_image (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  mime               text NOT NULL CHECK (mime = 'image/webp'),
  bytes              bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 61440),
  sha256             text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  author_account_id  uuid NOT NULL REFERENCES platform.account (id),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER catalog_image_immutable BEFORE UPDATE OR DELETE ON platform.catalog_image
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

-- Fiche centrale : nom, catégorie, unité de stock et contenance (figées après création), format de vente proposé.
CREATE TABLE platform.catalog_item (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  category      text NOT NULL CHECK (length(category) BETWEEN 1 AND 40),
  stock_unit    text NOT NULL CHECK (stock_unit IN ('bottle', 'can', 'unit')),
  volume_ml     integer CHECK (volume_ml BETWEEN 1 AND 20000),
  format_label  text NOT NULL CHECK (length(format_label) BETWEEN 1 AND 80),
  units_out     integer NOT NULL DEFAULT 1 CHECK (units_out BETWEEN 1 AND 48),
  image_id      uuid REFERENCES platform.catalog_image (id),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX catalog_item_name ON platform.catalog_item (lower(name), coalesce(volume_ml, 0));
CREATE TRIGGER catalog_item_no_delete BEFORE DELETE ON platform.catalog_item
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_delete();
-- Unité de stock et contenance figées (D52) : on crée une nouvelle fiche.
CREATE FUNCTION platform.catalog_item_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stock_unit IS DISTINCT FROM OLD.stock_unit OR NEW.volume_ml IS DISTINCT FROM OLD.volume_ml
     OR NEW.units_out IS DISTINCT FROM OLD.units_out THEN
    RAISE EXCEPTION 'catalog_item: unité, contenance et unités sorties sont figées' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER catalog_item_frozen BEFORE UPDATE ON platform.catalog_item
  FOR EACH ROW EXECUTE FUNCTION platform.catalog_item_frozen();

GRANT SELECT, INSERT ON platform.catalog_image TO noctis_app;
GRANT SELECT, INSERT, UPDATE ON platform.catalog_item TO noctis_app;
GRANT SELECT ON platform.catalog_image, platform.catalog_item TO noctis_readonly;

-- Photos propres à l'établissement : append-only ; la photo courante est désignée sur le produit.
CREATE TABLE club.product_photo (
  club_id           uuid NOT NULL REFERENCES platform.club (id),
  id                uuid NOT NULL,
  product_id        uuid NOT NULL,
  mime              text NOT NULL CHECK (mime = 'image/webp'),
  bytes             bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 61440),
  sha256            text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  author_member_id  uuid NOT NULL,
  operation_id      uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, product_id) REFERENCES club.product (club_id, id),
  FOREIGN KEY (club_id, author_member_id) REFERENCES club.member (club_id, id)
);
CREATE TRIGGER product_photo_immutable BEFORE UPDATE ON club.product_photo
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
SELECT club.secure_table('club.product_photo');

ALTER TABLE club.product
  ADD COLUMN catalog_item_id uuid REFERENCES platform.catalog_item (id),
  ADD COLUMN photo_id uuid,
  ADD CONSTRAINT product_photo_fk FOREIGN KEY (club_id, photo_id) REFERENCES club.product_photo (club_id, id);
-- Une fiche centrale n'est adoptée qu'une fois par établissement.
CREATE UNIQUE INDEX product_catalog_item ON club.product (club_id, catalog_item_id)
  WHERE catalog_item_id IS NOT NULL;
