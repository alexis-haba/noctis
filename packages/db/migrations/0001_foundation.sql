-- NOCTIS 0001 — Fondations : extensions, rôles, schémas, fonctions de garde.
-- Principes : docs/07_Modele_donnees.md §1 et §14 ; ADR 0005 et 0006.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Rôle applicatif : jamais propriétaire, jamais BYPASSRLS. Le mot de passe est posé par le script de migration.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'noctis_app') THEN
    CREATE ROLE noctis_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'noctis_readonly') THEN
    CREATE ROLE noctis_readonly NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

CREATE SCHEMA platform;
CREATE SCHEMA club;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA platform, club TO noctis_app, noctis_readonly;

-- Établissement courant, posé par transaction : SET LOCAL / set_config('app.club_id', …, true).
-- Non défini → NULL → aucune ligne visible (jamais d'erreur qui révélerait des données).
CREATE FUNCTION club.current_club_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.club_id', true), '')::uuid $$;

-- Garde générique : toute modification ou suppression est refusée (journaux, écritures, audits).
CREATE FUNCTION platform.forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'NOCTIS_IMMUTABLE: % sur %.% interdit (corriger par une écriture compensatoire)',
    TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'P0001', HINT = 'IMMUTABLE';
END $$;

-- Garde générique : aucune suppression physique de données métier (P10).
CREATE FUNCTION platform.forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'NOCTIS_NO_DELETE: suppression interdite sur %.% (utiliser un état ou une contre-passation)',
    TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'P0001', HINT = 'NO_DELETE';
END $$;
