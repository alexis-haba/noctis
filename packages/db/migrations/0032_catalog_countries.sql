-- D69 : catalogues par pays. Chaque établissement porte son pays (ISO 3166-1 alpha-2, Guinée par défaut) ;
-- chaque fiche centrale, la liste des pays où elle est proposée. Un établissement ne voit et n'adopte que les
-- fiches de son pays. (Devise et fuseau restent ceux de la Guinée tant que l'expansion n'est pas décidée.)
ALTER TABLE platform.club
  ADD COLUMN country text NOT NULL DEFAULT 'GN' CHECK (country ~ '^[A-Z]{2}$');

ALTER TABLE platform.catalog_item
  ADD COLUMN countries text[] NOT NULL DEFAULT ARRAY['GN']
    CHECK (cardinality(countries) BETWEEN 1 AND 30 AND array_to_string(countries, ',') ~ '^[A-Z]{2}(,[A-Z]{2})*$');

CREATE INDEX catalog_item_countries ON platform.catalog_item USING gin (countries);
