-- 0018 — Lot 1, étape 1.9 : consignes de soirée Standard (D41).
-- Le mémo de soirée devient une consigne, simple ou prioritaire. Une consigne reste append-only : on ne la
-- modifie pas, on en écrit une nouvelle. Les fonctions Pro (accusés de lecture, ciblage, programmation,
-- pièces jointes) sont prévues dans la matrice des droits (formule Pro), pas dans ce schéma.
ALTER TABLE club.memo ADD COLUMN priority boolean NOT NULL DEFAULT false;
