-- 0026 : D64 — maintenance programmée par le Super Admin (A2).
-- Une fenêtre (motif interne, message affiché, début, fin prévue) n'est jamais modifiée : on la clôt
-- par anticipation avec une ligne de fin (auteur, motif). Tout est aussi tracé dans platform_audit.
-- Pendant une fenêtre active, l'API refuse les routes métier (« Maintenance », jamais « hors ligne ») ;
-- les saisies restent sur les téléphones et partent à la fin.

CREATE TABLE platform.maintenance (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  message            text NOT NULL CHECK (length(message) BETWEEN 3 AND 280),
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  author_account_id  uuid NOT NULL REFERENCES platform.account(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at <= interval '48 hours')
);
CREATE INDEX maintenance_window ON platform.maintenance (ends_at, starts_at);
CREATE TRIGGER maintenance_immutable BEFORE UPDATE OR DELETE ON platform.maintenance
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

CREATE TABLE platform.maintenance_end (
  maintenance_id     uuid PRIMARY KEY REFERENCES platform.maintenance(id),
  ended_at           timestamptz NOT NULL DEFAULT now(),
  author_account_id  uuid NOT NULL REFERENCES platform.account(id),
  reason             text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500)
);
CREATE TRIGGER maintenance_end_immutable BEFORE UPDATE OR DELETE ON platform.maintenance_end
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_change();

GRANT SELECT, INSERT ON platform.maintenance, platform.maintenance_end TO noctis_app;
