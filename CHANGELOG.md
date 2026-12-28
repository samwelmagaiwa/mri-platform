# Changelog

All notable changes to this project will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed
- Who may use what is now one table (`viewer/src/app/core/auth/access-matrix.json`): the web and desktop apps
  show each role only what the API accepts from it, and a test fails when the two disagree.
- The Radiology HOD can do all radiologist work (open studies, write and sign reports, critical results, AI
  review, disc burn, send, download, 3D Slicer) and can open statistics, the audit log, monitoring and
  departments (including adding and removing departments). Technician and administration tasks stay closed to
  the role.
- The **Access Rights** table on the User Management page is now read-only. To change what someone can do,
  change the roles they hold.

### Removed
- `/api/v1/admin/feature-permissions`. Its table stays in the database, unused, so the previous release still
  starts if this one is rolled back.

### Fixed
- Menu items and buttons that only led to "Access Denied" (for example the report button in the doctors'
  portal) are no longer offered.

### Added
- Initial monorepo structure (Phase 0, T0-03)
- Docker Compose stack for all six services
- Orthanc PACS with DICOMweb enabled
- PostgreSQL with Flyway migration setup
- Nginx reverse proxy with TLS
- Pre-commit hooks blocking patient data files
- Git LFS configuration for model weights
