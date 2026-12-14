-- NOCTIS 0011 — Identité (étape 0.9) et droits effectifs (étape 0.10).
-- Sessions à jetons opaques (hachés), PIN par appareil, 2FA de la plateforme, limitation des tentatives,
-- mission de remplacement du gérant principal (D32), accords nominatifs (D34), affectations de stock.

-- ---------- Comptes et sessions ----------
ALTER TABLE platform.account
  ADD COLUMN password_set_at timestamptz;

-- Jeton d'accès court et jeton de rafraîchissement à rotation, tous deux stockés hachés (SHA-256).
ALTER TABLE platform.session
  ADD COLUMN access_hash        text,
  ADD COLUMN access_expires_at  timestamptz,
  ADD COLUMN scope              text NOT NULL DEFAULT 'full' CHECK (scope IN ('full', 'mfa_setup')),
  ADD COLUMN active_club_id     uuid REFERENCES platform.club(id),
  ADD COLUMN last_used_at       timestamptz;
CREATE UNIQUE INDEX session_access_hash ON platform.session (access_hash) WHERE access_hash IS NOT NULL;
CREATE UNIQUE INDEX session_refresh_hash ON platform.session (refresh_hash);

-- Jetons de rafraîchissement déjà tournés : leur réutilisation révèle un vol et révoque la session.
CREATE TABLE platform.session_refresh_used (
  refresh_hash  text PRIMARY KEY,
  session_id    uuid NOT NULL REFERENCES platform.session(id),
  used_at       timestamptz NOT NULL DEFAULT now()
);

-- ---------- Appareils : PIN et clé d'accord (D34) ----------
ALTER TABLE platform.device_binding
  ADD COLUMN pin_set_at       timestamptz,
  ADD COLUMN pin_locked_at    timestamptz,
  ADD COLUMN approval_key_enc bytea;          -- clé HMAC des codes d'accord, chiffrée par la clé du serveur

-- ---------- Invitations ----------
ALTER TABLE platform.invitation
  ADD COLUMN display_name  text CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 120),
  ADD COLUMN revoked_at    timestamptz;

-- ---------- 2FA de la plateforme : un code TOTP ne sert qu'une fois ----------
ALTER TABLE platform.platform_staff
  ADD COLUMN totp_last_step bigint;

-- ---------- Limitation des tentatives (clés hachées : aucun numéro en clair) ----------
CREATE TABLE platform.auth_throttle (
  key            text PRIMARY KEY,
  failures       integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  window_start   timestamptz NOT NULL DEFAULT now(),
  blocked_until  timestamptz
);

GRANT SELECT, INSERT, UPDATE ON platform.session_refresh_used, platform.auth_throttle TO noctis_app;
GRANT SELECT, UPDATE ON platform.platform_staff TO noctis_app;
-- Changement d'abonnement par le Super Admin : dans le contexte du club visé (politique club_isolation de 0006).
GRANT UPDATE ON platform.subscription TO noctis_app;
GRANT INSERT ON platform.subscription_event TO noctis_app;

-- ---------- Recherches d'identité hors contexte d'établissement ----------
-- L'invitation et la liste des clubs d'un compte se lisent AVANT de connaître le club : fonctions étroites,
-- SECURITY DEFINER, qui ne renvoient que ce qui concerne le jeton ou le compte demandé.
CREATE FUNCTION platform.invitation_find(p_token_hash text)
  RETURNS TABLE (id uuid, club_id uuid, role text, display_name text, invitee_phone text,
                 expires_at timestamptz, used_at timestamptz, revoked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT i.id, i.club_id, i.role, i.display_name, i.invitee_phone, i.expires_at, i.used_at, i.revoked_at
    FROM platform.invitation i WHERE i.token_hash = p_token_hash
$$;

CREATE FUNCTION platform.account_memberships(p_account uuid)
  RETURNS TABLE (club_id uuid, club_name text, member_id uuid, status text, role text, is_demo boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.club_id, c.name, m.id, m.status, club.role_at(m.club_id, m.id, now()), c.is_demo
    FROM club.member m JOIN platform.club c ON c.id = m.club_id
   WHERE m.account_id = p_account
   ORDER BY c.name
$$;
REVOKE ALL ON FUNCTION platform.invitation_find(text), platform.account_memberships(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.invitation_find(text), platform.account_memberships(uuid) TO noctis_app;

-- ---------- D32 : mission de remplacement du gérant principal, limitée à une soirée ----------
ALTER TABLE club.mission DROP CONSTRAINT mission_kind_check;
ALTER TABLE club.mission ADD CONSTRAINT mission_kind_check CHECK (kind IN (
  'opening', 'provisional_till', 'replacement', 'ticket_sale', 'ticket_control', 'storeroom', 'payment_validator',
  'head_manager_replacement'));
ALTER TABLE club.mission ADD CONSTRAINT mission_head_manager_replacement_night
  CHECK (kind <> 'head_manager_replacement' OR night_id IS NOT NULL);
ALTER TABLE club.mission
  ADD COLUMN operation_id      uuid,
  ADD COLUMN end_operation_id  uuid,
  ADD COLUMN end_reason        text;
ALTER TABLE club.mission ADD CONSTRAINT mission_operation_id_fk FOREIGN KEY (club_id, operation_id)
  REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE club.mission ADD CONSTRAINT mission_end_operation_id_fk FOREIGN KEY (club_id, end_operation_id)
  REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE club.permission_adjustment ADD COLUMN operation_id uuid;
ALTER TABLE club.permission_adjustment ADD CONSTRAINT permission_adjustment_operation_id_fk
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED;

-- Clôture exceptionnelle par le patron (D32) : justification obligatoire, visible dans la soirée.
ALTER TABLE club.night
  ADD COLUMN exceptional_close_by      uuid,
  ADD COLUMN exceptional_close_reason  text,
  ADD CONSTRAINT night_exceptional_close CHECK ((exceptional_close_by IS NULL) = (exceptional_close_reason IS NULL));
ALTER TABLE club.night ADD CONSTRAINT night_exceptional_close_by_fk FOREIGN KEY (club_id, exceptional_close_by)
  REFERENCES club.member (club_id, id);

-- ---------- Affectations de stock : un gérant n'agit que sur ses emplacements ----------
CREATE TABLE club.stock_assignment (
  club_id           uuid NOT NULL REFERENCES platform.club(id),
  id                uuid NOT NULL,
  member_id         uuid NOT NULL,
  location_id       uuid NOT NULL,
  valid             tstzrange NOT NULL CHECK (NOT isempty(valid) AND lower(valid) IS NOT NULL),
  designated_by     uuid NOT NULL,
  reason            text,
  ended_at          timestamptz,
  ended_by          uuid,
  end_reason        text,
  operation_id      uuid NOT NULL,
  end_operation_id  uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  FOREIGN KEY (club_id, member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, location_id) REFERENCES club.stock_location (club_id, id),
  FOREIGN KEY (club_id, designated_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, ended_by) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (club_id, end_operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK ((ended_at IS NULL) = (ended_by IS NULL))
);
CREATE INDEX stock_assignment_member ON club.stock_assignment (club_id, member_id, location_id);
SELECT club.secure_table('club.stock_assignment');
CREATE TRIGGER stock_assignment_change_log AFTER INSERT OR UPDATE ON club.stock_assignment
  FOR EACH ROW EXECUTE FUNCTION club.log_change();

-- ---------- D34 : accords nominatifs, liés à UNE opération, à usage unique ----------
-- « confirmation » : le responsable a confirmé depuis son propre appareil (opération approval.grant) ;
-- « code » : code temporaire calculé sur l'appareil du responsable pour cette opération précise.
CREATE TABLE club.approval (
  club_id               uuid NOT NULL REFERENCES platform.club(id),
  id                    uuid NOT NULL,
  mode                  text NOT NULL CHECK (mode IN ('confirmation', 'code')),
  permission_key        text NOT NULL,
  target_operation_id   uuid NOT NULL,
  approver_member_id    uuid NOT NULL,
  requester_member_id   uuid NOT NULL,
  approver_device_id    uuid,
  max_amount_fg         bigint CHECK (max_amount_fg > 0),
  expires_at            timestamptz NOT NULL,
  used_at               timestamptz,
  operation_id          uuid NOT NULL,             -- opération qui a créé l'accord
  created_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, id),
  UNIQUE (club_id, target_operation_id),
  FOREIGN KEY (club_id, approver_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, requester_member_id) REFERENCES club.member (club_id, id),
  FOREIGN KEY (club_id, operation_id) REFERENCES club.operation (club_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (approver_member_id <> requester_member_id)
);
SELECT club.secure_table('club.approval');

-- Crédit : distinguer l'accord donné en son nom propre et l'accord donné à un autre (D34).
ALTER TABLE club.customer_credit
  ADD COLUMN authorization_mode text NOT NULL DEFAULT 'own' CHECK (authorization_mode IN ('own', 'confirmation', 'code')),
  ADD COLUMN approval_id uuid;
ALTER TABLE club.customer_credit ADD CONSTRAINT customer_credit_approval_fk FOREIGN KEY (club_id, approval_id)
  REFERENCES club.approval (club_id, id);
ALTER TABLE club.customer_credit ADD CONSTRAINT customer_credit_approval_mode
  CHECK ((authorization_mode = 'own') = (approval_id IS NULL));

-- Un appareil révoqué garde sa trace (motif obligatoire).
ALTER TABLE club.device_registration
  ADD COLUMN revoked_by      uuid,
  ADD COLUMN revoked_reason  text,
  ADD COLUMN registered_at   timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT device_registration_revoked CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL));
ALTER TABLE club.device_registration ADD CONSTRAINT device_registration_revoked_by_fk
  FOREIGN KEY (club_id, revoked_by) REFERENCES club.member (club_id, id);

-- Contrôle final (même règle que 0006).
DO $$
DECLARE v_missing text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO v_missing
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'club' AND c.relkind = 'r'
     AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
          OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Tables club sans isolation complète : %', v_missing;
  END IF;
END $$;
