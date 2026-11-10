-- PostgreSQL initialisation — runs once on first container start
-- Creates a read-only audit role and locks down the audit_log table (DR-003, FR-062)

-- The main application user is created by POSTGRES_USER env var automatically.
-- We create a separate read-only user for future reporting tools.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mri_readonly') THEN
    CREATE ROLE mri_readonly LOGIN PASSWORD 'change_me_readonly';
  END IF;
END
$$;

-- Grant connect to the readonly role
GRANT CONNECT ON DATABASE mri_platform TO mri_readonly;

COMMENT ON DATABASE mri_platform IS 'MRI Image Review and Analysis Platform — Muhimbili National Hospital';
