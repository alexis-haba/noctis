-- NOCTIS 0010 — Performance : seuls les comptes soumis à la règle « jamais négatif » (caisses, espèces,
-- transit, stocks physiques) ont un solde matérialisé, verrouillé à chaque écriture (dernier rempart).
-- Les comptes de résultat et de créance (ventes, sorties, dépenses, factures…) n'en ont plus besoin :
-- leur solde est la somme de leurs écritures. Cela supprime la contention sur ces lignes très sollicitées.
CREATE OR REPLACE FUNCTION club.ledger_entry_apply() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, club AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM club.ledger_account a WHERE a.club_id = NEW.club_id AND a.id = NEW.account_id AND a.non_negative) THEN
    RETURN NEW;
  END IF;
  INSERT INTO club.ledger_balance (club_id, account_id, non_negative)
  VALUES (NEW.club_id, NEW.account_id, true)
  ON CONFLICT DO NOTHING;
  UPDATE club.ledger_balance
     SET balance = balance + NEW.amount,
         value_fg = value_fg + coalesce(NEW.value_fg, 0),
         last_tx_id = NEW.tx_id
   WHERE club_id = NEW.club_id AND account_id = NEW.account_id;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION club.ledger_entry_apply() FROM PUBLIC, noctis_app;

-- Les soldes déjà matérialisés de comptes non contraints sont retirés (ils restent calculables).
ALTER TABLE club.ledger_balance DISABLE TRIGGER ledger_balance_no_delete;
DELETE FROM club.ledger_balance WHERE NOT non_negative;
ALTER TABLE club.ledger_balance ENABLE TRIGGER ledger_balance_no_delete;

-- Solde d'un compte quel qu'il soit : matérialisé s'il est contraint, sinon somme des écritures.
CREATE VIEW club.account_balance WITH (security_invoker = true) AS
SELECT a.club_id, a.id AS account_id, a.kind, a.unit, a.product_id, a.non_negative,
       coalesce(b.balance, (SELECT coalesce(sum(e.amount), 0) FROM club.ledger_entry e WHERE e.club_id = a.club_id AND e.account_id = a.id))::bigint AS balance,
       coalesce(b.value_fg, (SELECT coalesce(sum(e.value_fg), 0) FROM club.ledger_entry e WHERE e.club_id = a.club_id AND e.account_id = a.id))::bigint AS value_fg
  FROM club.ledger_account a
  LEFT JOIN club.ledger_balance b ON b.club_id = a.club_id AND b.account_id = a.id;
GRANT SELECT ON club.account_balance TO noctis_app, noctis_readonly;
