# Changelog

All notable changes to this project will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed
- Orders cancelled in the Jeeva HIS are no longer sent to the scanners, and one already there is withdrawn.
- A Jeeva answer without its `status` or `total` number is read again; since the Spring Boot 4.2 upgrade it was
  rejected, orders and all.

### Removed
- Manual booking on the scanner worklist (the "Book exam" button and `POST /api/v1/scanner-worklist`).
  Exams now come from HIS and FHIR orders only; former manual bookings cannot be reinstated.

### Added
- Initial monorepo structure (Phase 0, T0-03)
- Docker Compose stack for all six services
- Orthanc PACS with DICOMweb enabled
- PostgreSQL with Flyway migration setup
- Nginx reverse proxy with TLS
- Pre-commit hooks blocking patient data files
- Git LFS configuration for model weights
