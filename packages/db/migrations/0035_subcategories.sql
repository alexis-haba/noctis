-- D73 : sous-catégories facultatives, administrées par le Super Admin sous les neuf catégories officielles
-- (D70). Une fiche centrale et un produit d'établissement portent au plus une sous-catégorie ; elle sert
-- aux recherches, filtres et rapports, jamais à la prise de commande (aucun contrôle sur ce chemin).

CREATE TABLE platform.catalog_subcategory (
  category    text NOT NULL REFERENCES platform.catalog_category (name),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  sort        integer NOT NULL CHECK (sort >= 0),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (category, name)
);
-- Jamais supprimée : mise en sommeil seulement (l'historique des fiches et des rapports la garde).
CREATE TRIGGER catalog_subcategory_no_delete BEFORE DELETE ON platform.catalog_subcategory
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_delete();

INSERT INTO platform.catalog_subcategory (category, name, sort) VALUES
  ('Liqueurs', 'Crème', 10),
  ('Vins', 'Vermouth', 10),
  ('Vins', 'Mousseux', 20);

ALTER TABLE platform.catalog_item
  ADD COLUMN subcategory text CHECK (subcategory IS NULL OR length(subcategory) BETWEEN 1 AND 40);
ALTER TABLE club.product
  ADD COLUMN subcategory text CHECK (subcategory IS NULL OR length(subcategory) BETWEEN 1 AND 40);

-- Classement validé par le fondateur (22/12/2026) : version augmentée pour la mise à jour centrale.
UPDATE platform.catalog_item SET subcategory = 'Crème', version = version + 1, updated_at = now()
 WHERE brand = 'Baileys' AND category = 'Liqueurs';
UPDATE platform.catalog_item SET subcategory = 'Vermouth', version = version + 1, updated_at = now()
 WHERE brand = 'Martini' AND name ILIKE 'Martini Bianco%';

GRANT SELECT, INSERT, UPDATE ON platform.catalog_subcategory TO noctis_app;
GRANT SELECT ON platform.catalog_subcategory TO noctis_readonly;
