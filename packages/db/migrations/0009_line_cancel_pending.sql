-- NOCTIS 0009 — Correctif : une ligne annulée avant toute décision du comptoir n'a pas de décideur.
-- Seules les lignes acceptées, refusées ou servies exigent un décideur nommé.
DO $$
DECLARE v_name text;
BEGIN
  SELECT conname INTO v_name FROM pg_constraint
   WHERE conrelid = 'club.order_line'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%pending%decided_by IS NOT NULL%';
  IF v_name IS NULL THEN RAISE EXCEPTION 'Contrainte décideur introuvable'; END IF;
  EXECUTE format('ALTER TABLE club.order_line DROP CONSTRAINT %I', v_name);
END $$;
ALTER TABLE club.order_line ADD CONSTRAINT order_line_decided_by
  CHECK (status NOT IN ('accepted', 'refused', 'delivered') OR decided_by IS NOT NULL);
