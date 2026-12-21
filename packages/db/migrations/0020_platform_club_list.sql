-- 0020 — Liste des établissements pour le Super Admin (D19 : aucune donnée métier, seulement ce que la
-- plateforme gère : nom, statut, formule, phase et échéance de l'abonnement). Paginée côté serveur. Le rôle
-- applicatif ne voit platform.club que pour le club de la session (RLS) : la lecture passe par cette fonction,
-- qui revérifie le profil de plateforme (actif, double authentification activée).
CREATE FUNCTION platform.list_clubs(p_actor uuid, p_query text, p_status text, p_limit int, p_offset int)
  RETURNS TABLE (id uuid, name text, status text, entry_regime text, plan text, phase text,
                 phase_ends_at timestamptz, created_at timestamptz, is_demo boolean, total bigint)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform.platform_staff s
     WHERE s.account_id = p_actor AND s.active AND s.totp_enabled_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Profil de plateforme insuffisant' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT c.id, c.name, c.status, c.entry_regime, s.plan, s.phase, s.phase_ends_at, c.created_at, c.is_demo,
           count(*) OVER ()
      FROM platform.club c
      JOIN platform.subscription s ON s.club_id = c.id
     WHERE c.kind = 'real'
       AND (p_query IS NULL OR c.name ILIKE '%' || p_query || '%')
       AND (p_status IS NULL OR c.status = p_status)
     ORDER BY lower(c.name), c.id
     LIMIT least(greatest(p_limit, 1), 50) OFFSET greatest(p_offset, 0);
END
$$;
REVOKE ALL ON FUNCTION platform.list_clubs(uuid, text, text, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.list_clubs(uuid, text, text, int, int) TO noctis_app;
