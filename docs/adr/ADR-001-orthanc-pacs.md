# ADR-001: Use Orthanc as the PACS

**Status:** Accepted  
**Date:** 2026-11-10

## Context

The platform needs to store DICOM studies received from the MRI scanner and serve them to the OHIF viewer via DICOMweb. We need an open-source PACS that is easy to run in Docker and supports DICOMweb (WADO-RS, STOW-RS, QIDO-RS).

## Decision

Use **Orthanc** as the PACS server.

## Consequences

**Good:**
- Open-source (C2 — open-source only constraint met)
- Lightweight; runs in a single Docker container
- Native DICOMweb support via plugin
- Accepts DICOM C-STORE from scanners
- Lua scripting for ingestion hooks (webhook to Spring Boot API)
- Well-documented REST API

**Bad / risks:**
- Large deployments may need horizontal scaling (not a concern for pilot)
- Orthanc REST admin must be blocked from external access (enforced in Nginx — NFR-007)
