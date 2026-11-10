# ADR-005: PostgreSQL as the only application database

**Status:** Accepted  
**Date:** 2026-11-10

## Context

The platform needs a relational database for users, studies, reports, audit logs, and analysis jobs. We considered whether to also use a separate time-series or document store.

## Decision

Use **PostgreSQL 16** as the single application database. No other database engine.

## Consequences

**Good:**
- One database to back up, secure, and migrate (ADR rationale from SRS)
- Strong ACID guarantees — important for audit log and signed reports
- Native support for UUID primary keys, JSONB (for analysis metrics, suggested region geometry)
- Row-level security available for future use

**Bad / risks:**
- Large JSONB fields (suggested region geometry) may need indexing tuning
- All data in one database — no isolation between modules (acceptable for pilot scale)

## Note

Images are stored in Orthanc, not in PostgreSQL. The database stores only identifiers and metadata (DR-002).
