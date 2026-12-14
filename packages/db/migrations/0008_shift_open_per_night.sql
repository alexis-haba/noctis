-- NOCTIS 0008 — D28 : la clôture provisoire d'une soirée ne bloque pas l'ouverture de la suivante.
-- Un comptoir peut donc avoir un poste encore à compter sur la soirée N et un poste ouvert sur la soirée N+1.
-- L'unicité « un seul poste ouvert par comptoir » s'entend par soirée.
DROP INDEX club.shift_one_open_per_counter;
CREATE UNIQUE INDEX shift_one_open_per_counter ON club.shift (club_id, night_id, counter_id) WHERE closed_at IS NULL;
