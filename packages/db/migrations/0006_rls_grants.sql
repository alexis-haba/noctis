-- NOCTIS 0006 — Isolation (RLS), interdiction de suppression, droits du rôle applicatif,
-- clés étrangères différées vers le journal d'opérations et flux de changements.
-- Toute migration future qui ajoute une table club doit relancer club.secure_table() (le méta-test le vérifie).

-- Sécurise une table du schéma club : RLS activée ET forcée, politique d'établissement, aucune suppression.
CREATE FUNCTION club.secure_table(p_table regclass) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_name text := (SELECT relname FROM pg_class WHERE oid = p_table);
  v_append_only boolean;
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', p_table);
  EXECUTE format('DROP POLICY IF EXISTS club_isolation ON %s', p_table);
  EXECUTE format('CREATE POLICY club_isolation ON %s USING (club_id = club.current_club_id()) '
                 'WITH CHECK (club_id = club.current_club_id())', p_table);
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = p_table AND tgname = v_name || '_no_delete') THEN
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %s FOR EACH ROW EXECUTE FUNCTION platform.forbid_delete()',
                   v_name || '_no_delete', p_table);
  END IF;
  -- Tables append-only (garde forbid_change) : lecture et insertion seulement.
  v_append_only := EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE t.tgrelid = p_table AND p.proname = 'forbid_change' AND (t.tgtype & 16) <> 0);  -- 16 = UPDATE
  EXECUTE format('REVOKE ALL ON %s FROM noctis_app, noctis_readonly', p_table);
  IF v_append_only THEN
    EXECUTE format('GRANT SELECT, INSERT ON %s TO noctis_app', p_table);
  ELSE
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %s TO noctis_app', p_table);
  END IF;
  EXECUTE format('GRANT SELECT ON %s TO noctis_readonly', p_table);
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid::regclass AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'club' AND c.relkind = 'r' ORDER BY c.relname LOOP
    PERFORM club.secure_table(r.t);
  END LOOP;
END $$;

-- Le solde matérialisé n'est écrit que par le déclencheur SECURITY DEFINER du registre.
REVOKE INSERT, UPDATE ON club.ledger_balance FROM noctis_app;

GRANT USAGE ON ALL SEQUENCES IN SCHEMA club TO noctis_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA club TO noctis_app;
REVOKE EXECUTE ON FUNCTION club.secure_table(regclass) FROM PUBLIC, noctis_app;
REVOKE EXECUTE ON FUNCTION club.ledger_entry_apply() FROM PUBLIC, noctis_app;

-- ---------- Schéma platform ----------
-- Les tables porteuses d'un établissement sont isolées comme les tables club.
ALTER TABLE platform.club ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.club FORCE ROW LEVEL SECURITY;
CREATE POLICY club_isolation ON platform.club USING (id = club.current_club_id());
CREATE TRIGGER club_no_delete BEFORE DELETE ON platform.club FOR EACH ROW EXECUTE FUNCTION platform.forbid_delete();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscription', 'subscription_event', 'invitation'] LOOP
    EXECUTE format('ALTER TABLE platform.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE platform.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY club_isolation ON platform.%I USING (club_id = club.current_club_id()) '
                   'WITH CHECK (club_id = club.current_club_id())', t);
  END LOOP;
END $$;
-- Journal de la plateforme : visible seulement pour l'établissement courant, ajout libre.
ALTER TABLE platform.platform_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.platform_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY club_read ON platform.platform_audit FOR SELECT USING (club_id = club.current_club_id());
CREATE POLICY any_insert ON platform.platform_audit FOR INSERT WITH CHECK (club_id IS NULL OR club_id = club.current_club_id());

-- Rôle applicatif : lecture de son club et de son abonnement (les changements d'abonnement passent
-- par le Super Admin, étape 0.9+) ; identité et appareils sans club_id restent gérés par l'API.
GRANT SELECT ON platform.club, platform.subscription, platform.subscription_event, platform.role_permission_ceiling
  TO noctis_app, noctis_readonly;
GRANT SELECT, INSERT, UPDATE ON platform.account, platform.device, platform.device_binding, platform.session,
  platform.invitation TO noctis_app;
GRANT INSERT, SELECT ON platform.platform_audit TO noctis_app;
GRANT EXECUTE ON FUNCTION platform.guard_columns(), platform.forbid_change(), platform.forbid_delete() TO noctis_app;

-- ---------- Clés étrangères différées vers le journal d'opérations ----------
-- La ligne club.operation est écrite en dernier, après le traitement : la vérification a lieu au COMMIT.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.table_name, c.column_name FROM information_schema.columns c
            WHERE c.table_schema = 'club' AND c.column_name IN ('operation_id', 'receive_operation_id')
              AND c.table_name <> 'operation' AND c.table_name IN (
                SELECT table_name FROM information_schema.tables WHERE table_schema = 'club' AND table_type = 'BASE TABLE')
  LOOP
    EXECUTE format('ALTER TABLE club.%I ADD CONSTRAINT %I FOREIGN KEY (club_id, %I) '
                   'REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED',
                   r.table_name, r.table_name || '_' || r.column_name || '_fk', r.column_name);
  END LOOP;
END $$;

-- ---------- Flux de changements (synchronisation descendante) ----------
CREATE FUNCTION club.log_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO club.change_log (club_id, entity, entity_id, op) VALUES (NEW.club_id, TG_TABLE_NAME, NEW.id, lower(TG_OP));
  RETURN NULL;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['member', 'member_role_period', 'mission', 'area', 'vip_section', 'venue_table', 'counter',
    'stock_location', 'money_account', 'product', 'sale_format', 'price', 'club_setting', 'night', 'shift', 'tab',
    'service_order', 'order_line', 'payment', 'customer_credit', 'money_transfer', 'expense', 'stock_transfer',
    'stock_variance', 'cash_variance', 'closing_report', 'quarantine_item', 'permission_adjustment'] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON club.%I FOR EACH ROW EXECUTE FUNCTION club.log_change()',
                   t || '_change_log', t);
  END LOOP;
END $$;

-- ---------- Contrôle final : aucune table club sans isolation ----------
DO $$
DECLARE v_missing text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO v_missing
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'club' AND c.relkind = 'r'
     AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
          OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
          OR NOT EXISTS (SELECT 1 FROM information_schema.columns k
                          WHERE k.table_schema = 'club' AND k.table_name = c.relname AND k.column_name = 'club_id'));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Tables club sans isolation complète : %', v_missing;
  END IF;
END $$;
