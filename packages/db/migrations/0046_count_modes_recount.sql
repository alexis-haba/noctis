-- Lot 3 · 3.3 (compléments validés le 23/12/2026) : contrôle des restes strict ou flexible, attribution non
-- arbitraire des écarts, recomptage autorisé qui n'écrase jamais le comptage initial.
ALTER TABLE club.stock_count DROP CONSTRAINT IF EXISTS stock_count_kind_check;
ALTER TABLE club.stock_count ADD CONSTRAINT stock_count_kind_check
  CHECK (kind IN ('opening', 'closing', 'spot', 'recount'));
-- Contrôle tardif exceptionnel (mode flexible) : motif obligatoire, journalisé.
ALTER TABLE club.stock_count ADD COLUMN late_reason text CHECK (late_reason IS NULL OR length(late_reason) BETWEEN 3 AND 300);
-- Recomptage : rattaché au comptage corrigé, avec motif et accord nominatif.
ALTER TABLE club.stock_count ADD COLUMN recount_of uuid;
ALTER TABLE club.stock_count ADD COLUMN recount_reason text;
ALTER TABLE club.stock_count ADD COLUMN authorized_by uuid;
ALTER TABLE club.stock_count ADD CONSTRAINT stock_count_recount_of
  FOREIGN KEY (club_id, recount_of) REFERENCES club.stock_count (club_id, id);
ALTER TABLE club.stock_count ADD CONSTRAINT stock_count_authorized_by
  FOREIGN KEY (club_id, authorized_by) REFERENCES club.member (club_id, id);
ALTER TABLE club.stock_count ADD CONSTRAINT stock_count_recount_shape
  CHECK ((kind = 'recount') = (recount_of IS NOT NULL AND recount_reason IS NOT NULL));
-- Reconstitution d'un contrôle tardif : mouvement net de la soirée en cours avant le constat.
ALTER TABLE club.stock_count_line ADD COLUMN moved_qty integer;

-- Attribution d'un écart : soirée précédente (contrôle avant tout mouvement), soirée en cours, ou indéterminée.
ALTER TABLE club.stock_variance ADD COLUMN attribution text
  CHECK (attribution IN ('previous_night', 'current_night', 'undetermined'));
ALTER TABLE club.stock_variance DROP CONSTRAINT IF EXISTS stock_variance_source_check;
ALTER TABLE club.stock_variance ADD CONSTRAINT stock_variance_source_check
  CHECK (source IN ('count', 'offline_excess', 'transfer', 'cancel_outcome', 'recount'));
