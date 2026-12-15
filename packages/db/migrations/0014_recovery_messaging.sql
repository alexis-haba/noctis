-- 0014 — Décisions du 15/12/2026 (poursuite de l'étape 0.12).
-- D38 : récupération du compte par SMS, par adresse e-mail vérifiée ou par procédure assistée ; fournisseurs
--       de messages interchangeables depuis la plateforme (versions jamais modifiées).
-- D39 : « Remplacer la session » : l'ancienne session n'est fermée qu'après confirmation explicite.
-- Aucun code, jeton ou adresse n'est stocké en clair hormis l'adresse e-mail du compte (nécessaire à l'envoi).

-- ---------- D38 : adresse e-mail vérifiée ----------
ALTER TABLE platform.account ADD COLUMN email_verified_at timestamptz;

-- Vérification d'une adresse e-mail : code à usage unique envoyé à l'adresse proposée.
CREATE TABLE platform.email_challenge (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id     uuid NOT NULL REFERENCES platform.account(id),
  email          text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  code_hash      text NOT NULL,
  expires_at     timestamptz NOT NULL,
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  resend_after   timestamptz NOT NULL,
  verified_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_challenge_account ON platform.email_challenge (account_id, created_at DESC);

-- ---------- D38 : demandes de récupération ----------
-- sms / email : code à 6 chiffres (5 min, usage unique, 5 essais, renvoi après 60 s) puis jeton de
-- réinitialisation court. assisted : jeton remis en main propre par un responsable nommé, avec motif.
-- account_id NULL : numéro inconnu (même réponse que pour un numéro connu, pour ne rien révéler).
CREATE TABLE platform.recovery_request (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id         uuid REFERENCES platform.account(id),
  channel            text NOT NULL CHECK (channel IN ('sms', 'email', 'assisted')),
  code_hash          text,
  code_expires_at    timestamptz,
  attempts           integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sends              integer NOT NULL DEFAULT 0 CHECK (sends >= 0),
  resend_after       timestamptz,
  verified_at        timestamptz,
  reset_hash         text UNIQUE,
  reset_expires_at   timestamptz,
  completed_at       timestamptz,
  cancelled_at       timestamptz,
  -- procédure assistée : établissement, responsable (compte et membre) et motif, journalisés
  club_id            uuid REFERENCES platform.club(id),
  assisted_by        uuid REFERENCES platform.account(id),
  reason             text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 500),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (channel <> 'assisted' OR (club_id IS NOT NULL AND assisted_by IS NOT NULL AND reason IS NOT NULL))
);
CREATE INDEX recovery_request_account ON platform.recovery_request (account_id, created_at DESC);

-- ---------- D39 : ticket de connexion en attente de « Remplacer la session » ----------
-- Créé après vérification des identifiants quand une session est active sur un autre appareil ; usage
-- unique, 2 minutes. Le mot de passe n'est jamais renvoyé une seconde fois.
CREATE TABLE platform.login_ticket (
  ticket_hash    text PRIMARY KEY,
  account_id     uuid NOT NULL REFERENCES platform.account(id),
  device_id      uuid NOT NULL,
  platform_hint  text,
  scope          text NOT NULL CHECK (scope IN ('full', 'mfa_setup')),
  borrowed       boolean NOT NULL,
  totp_step      bigint,
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------- D38 : fournisseur de messages par canal, une version par changement ----------
CREATE TABLE platform.messaging_setting (
  version            integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  channel            text NOT NULL CHECK (channel IN ('sms', 'email')),
  provider           text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,40}$'),
  -- paramètres non secrets (expéditeur, nom affiché…) ; les secrets restent dans l'environnement du serveur
  settings           jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings) = 'object'),
  effective_from     timestamptz NOT NULL DEFAULT now(),
  author_account_id  uuid REFERENCES platform.account(id),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER messaging_setting_immutable BEFORE UPDATE OR DELETE ON platform.messaging_setting
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

GRANT SELECT, INSERT, UPDATE ON platform.email_challenge, platform.recovery_request, platform.login_ticket
  TO noctis_app;
GRANT SELECT, INSERT ON platform.messaging_setting TO noctis_app;
