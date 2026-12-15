-- 0013 — Étape 0.11 : aperçu d'une invitation avant activation (écran « Mon invitation », maquette 164).
-- Ne révèle que ce que la personne invitée doit voir : club, rôle, son nom, l'auteur de l'invitation,
-- l'échéance et l'état. Jamais le numéro de téléphone enregistré (seulement s'il est imposé).
CREATE FUNCTION platform.invitation_preview(p_token_hash text)
  RETURNS TABLE (club_name text, role text, display_name text, inviter_name text, phone_required boolean,
                 phone_fixed boolean, expires_at timestamptz, used_at timestamptz, revoked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.name, i.role, i.display_name, a.display_name, i.invitee_phone IS NULL, i.invitee_phone IS NOT NULL,
         i.expires_at, i.used_at, i.revoked_at
    FROM platform.invitation i
    JOIN platform.club c ON c.id = i.club_id
    LEFT JOIN platform.account a ON a.id = i.created_by
   WHERE i.token_hash = p_token_hash
$$;
REVOKE ALL ON FUNCTION platform.invitation_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.invitation_preview(text) TO noctis_app;
