# ADR-002: Embed OHIF Viewer inside the Angular application

**Status:** Accepted  
**Date:** 2026-11-10

## Context

Radiologists need to view DICOM images with standard tools: window/level, zoom, pan, slice scrolling, and measurements. Building a DICOM viewer from scratch is out of scope.

## Decision

Use the **OHIF Viewer** (Open Health Imaging Foundation) embedded as a module inside the Angular application. OHIF loads images directly from Orthanc via DICOMweb (WADO-RS).

## Consequences

**Good:**
- Mature, clinically tested open-source viewer (React / Cornerstone.js)
- Avoids building image rendering from scratch
- Supports all required viewing tools (FR-022, FR-023, FR-024)
- Loads images via DICOMweb — consistent with the rest of the architecture

**Bad / risks:**
- OHIF is React; embedding it in Angular requires a wrapper route
- Upgrades to OHIF may require integration work
- Access control for DICOMweb must be enforced by the Spring Boot API (FR-025) — OHIF itself does not enforce it
