-- NOCTIS 0007 — Correctif : l'unicité des comptes du registre doit traiter « aucun produit » (NULL)
-- comme une valeur, sinon deux comptes FG identiques pourraient coexister.
ALTER TABLE club.ledger_account DROP CONSTRAINT ledger_account_club_id_kind_dim_key_product_id_key;
ALTER TABLE club.ledger_account
  ADD CONSTRAINT ledger_account_dim_unique UNIQUE NULLS NOT DISTINCT (club_id, kind, dim_key, product_id);
