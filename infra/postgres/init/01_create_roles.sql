-- PostgreSQL initialisation — runs once on first container start (fresh volume only)
-- Creates a read-only role for future reporting tools.
-- Uses current_database() so the DB name is never hardcoded.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mri_readonly') THEN
    CREATE ROLE mri_readonly LOGIN PASSWORD 'change_me_readonly';
  END IF;
END
$$;

DO $$
DECLARE db TEXT := current_database();
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO mri_readonly', db);
  EXECUTE format(
    'COMMENT ON DATABASE %I IS ''MRI Image Review and Analysis Platform — Muhimbili National Hospital''',
    db);
END
$$;
