-- 0034 — D71 : nombre d'établissements par pays pour le Super Admin. Le rôle applicatif ne voit
-- platform.club que pour le club de la session (RLS) : comme list_clubs (0020), la lecture passe par une
-- fonction qui revérifie le profil de plateforme. Seul un décompte sort, aucune donnée d'établissement.
CREATE FUNCTION platform.market_club_counts(p_actor uuid)
  RETURNS TABLE (country text, clubs bigint)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform.platform_staff s
     WHERE s.account_id = p_actor AND s.active AND s.totp_enabled_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Profil de plateforme insuffisant' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT c.country, count(*) FROM platform.club c WHERE c.kind = 'real' GROUP BY c.country;
END
$$;
REVOKE ALL ON FUNCTION platform.market_club_counts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.market_club_counts(uuid) TO noctis_app;
