-- 0023 — D54 : fin prévisionnelle d'une soirée (heure de l'établissement par défaut, réglage club « night_planned_end »
-- versionné dans club.club_setting, 06:00 sinon ; modifiable pour une soirée particulière). Elle ne ferme jamais
-- la soirée : elle fixe seulement l'échéance du travail hors ligne (fin prévue + tolérance D10).
ALTER TABLE club.night ADD COLUMN planned_end_at timestamptz;
UPDATE club.night SET planned_end_at = (business_date + 1 + time '06:00') AT TIME ZONE 'Africa/Conakry'
 WHERE planned_end_at IS NULL AND status <> 'closed_final';
