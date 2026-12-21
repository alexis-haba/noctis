-- 0019 — Étape 1.7 (S80) : le Super Admin crée un établissement, puis invite le patron.
-- Le rôle applicatif ne peut pas écrire dans platform.club : la création passe par cette fonction, qui
-- revérifie le profil (Super Admin actif, double authentification activée), crée le club « en préparation »,
-- son abonnement (D52 : phase active sur la formule choisie ; essai, grâce et durées paramétrées au Lot 5),
-- le coffre du club, et trace l'action dans le journal de la plateforme avec son motif.
CREATE FUNCTION platform.create_club(p_actor uuid, p_name text, p_entry_regime text, p_plan text, p_reason text)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_club uuid := uuidv7();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform.platform_staff s
     WHERE s.account_id = p_actor AND s.active AND s.profile = 'owner' AND s.totp_enabled_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Profil de plateforme insuffisant' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.club (id, name, entry_regime, status, created_by)
       VALUES (v_club, btrim(p_name), p_entry_regime, 'setup', p_actor);
  INSERT INTO platform.subscription (club_id, plan, phase) VALUES (v_club, p_plan, 'active');
  INSERT INTO club.money_account (club_id, kind, label) VALUES (v_club, 'safe', 'Coffre');
  INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, club_id, after, reason)
       VALUES (p_actor, 'club.create', 'club', v_club::text, v_club,
               jsonb_build_object('name', btrim(p_name), 'entryRegime', p_entry_regime, 'plan', p_plan), p_reason);
  RETURN v_club;
END
$$;
REVOKE ALL ON FUNCTION platform.create_club(uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.create_club(uuid, text, text, text, text) TO noctis_app;
