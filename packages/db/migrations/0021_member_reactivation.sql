-- 0021 — D53 : réactivation d'un employé désactivé, toujours par une invitation personnelle acceptée.
-- L'invitation désigne la fiche à réactiver (jamais un nouveau membre : pas de doublon, pas de double
-- facturation), porte le rôle choisi explicitement et le motif. Une seule invitation de réactivation vivante
-- par fiche : une nouvelle tentative révoque la précédente, l'index l'impose même en cas de course.
ALTER TABLE platform.invitation
  ADD COLUMN reactivate_member_id uuid,
  ADD COLUMN reason text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 500),
  ADD CONSTRAINT invitation_reactivation_reason CHECK (reactivate_member_id IS NULL OR reason IS NOT NULL);
CREATE UNIQUE INDEX invitation_one_live_reactivation ON platform.invitation (club_id, reactivate_member_id)
  WHERE reactivate_member_id IS NOT NULL AND used_at IS NULL AND revoked_at IS NULL;

DROP FUNCTION platform.invitation_find(text);
CREATE FUNCTION platform.invitation_find(p_token_hash text)
  RETURNS TABLE (id uuid, club_id uuid, role text, display_name text, invitee_phone text,
                 expires_at timestamptz, used_at timestamptz, revoked_at timestamptz,
                 reactivate_member_id uuid, reason text, created_by uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT i.id, i.club_id, i.role, i.display_name, i.invitee_phone, i.expires_at, i.used_at, i.revoked_at,
         i.reactivate_member_id, i.reason, i.created_by
    FROM platform.invitation i WHERE i.token_hash = p_token_hash
$$;
REVOKE ALL ON FUNCTION platform.invitation_find(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.invitation_find(text) TO noctis_app;
