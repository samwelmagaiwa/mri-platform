#!/bin/bash
# Orthanc index database — runs once on first container start (fresh volume only).
# For an existing volume, run it by hand (see docs/runbook.md, "Orthanc index on PostgreSQL"):
#   docker exec -e ORTHANC_DB_NAME -e ORTHANC_DB_USER -e ORTHANC_DB_PASSWORD \
#     mri_postgres bash /docker-entrypoint-initdb.d/02_orthanc_index_db.sh
#
# Orthanc keeps its DICOM index (patients/studies/series/instances, DICOM nodes,
# worklists) in its own database with its own login. The application user cannot
# connect to it, and Orthanc cannot read the application database.
set -euo pipefail

: "${ORTHANC_DB_NAME:?ORTHANC_DB_NAME must be set}"
: "${ORTHANC_DB_USER:?ORTHANC_DB_USER must be set}"
: "${ORTHANC_DB_PASSWORD:?ORTHANC_DB_PASSWORD must be set}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "${POSTGRES_DB:-postgres}" \
  -v db="$ORTHANC_DB_NAME" -v usr="$ORTHANC_DB_USER" -v pwd="$ORTHANC_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'usr', :'pwd')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'usr') \gexec
SELECT format('ALTER ROLE %I PASSWORD %L', :'usr', :'pwd') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'usr')
 WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'db') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db', :'usr') \gexec
SQL

echo "Orthanc index database '$ORTHANC_DB_NAME' ready (owner '$ORTHANC_DB_USER')."
