-- 0012 : décisions D35 à D37 (point C validé le 14/12/2026).
-- D35 : paramètres de sécurité versionnés (bornes vérifiées par packages/domain/src/security.ts),
--       sessions sur téléphone emprunté limitées à la soirée, accord lié au contenu exact de l'opération.
-- D37 : réserves privées exclues des affectations automatiques du gérant principal.

-- ---------- D35 : paramètres de sécurité, une version par changement (jamais modifiée) ----------
CREATE TABLE platform.security_policy (
  version         integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  policy          jsonb NOT NULL CHECK (jsonb_typeof(policy) = 'object'),
  effective_from  timestamptz NOT NULL DEFAULT now(),
  author_account_id uuid REFERENCES platform.account(id),
  reason          text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER security_policy_immutable BEFORE UPDATE OR DELETE ON platform.security_policy
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();
GRANT SELECT, INSERT ON platform.security_policy TO noctis_app;

-- ---------- D35 : session personnelle ou session sur un téléphone emprunté ----------
-- « borrowed » : ouverte sur le téléphone d'une autre personne ; jamais de PIN ; fermée à la fin de service
-- de la soirée en cours (night_id) ou au plafond borrowedSessionMaxHours.
ALTER TABLE platform.session
  ADD COLUMN kind text NOT NULL DEFAULT 'personal' CHECK (kind IN ('personal', 'borrowed')),
  ADD COLUMN night_id uuid;
CREATE INDEX session_borrowed_night ON platform.session (night_id) WHERE kind = 'borrowed' AND revoked_at IS NULL;

-- ---------- D35 : la confirmation est liée à l'opération exacte (empreinte de son contenu) ----------
ALTER TABLE club.approval ADD COLUMN target_hash text CHECK (target_hash ~ '^[0-9a-f]{64}$');

-- ---------- D37 : réserves privées et origine des affectations ----------
ALTER TABLE club.stock_location ADD COLUMN private boolean NOT NULL DEFAULT false;
-- « manual » : désignée par une personne ; « head_manager » : créée à la nomination du gérant principal
-- (et terminée s'il quitte cette fonction).
ALTER TABLE club.stock_assignment
  ADD COLUMN origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'head_manager'));
