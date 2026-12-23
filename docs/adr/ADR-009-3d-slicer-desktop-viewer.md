# ADR-009: 3D Slicer as an optional desktop viewer next to OHIF

**Status:** Accepted
**Date:** 2026-11-16

## Context

OHIF (ADR-002) is the primary reading viewer. Some users — neurosurgical planning,
research, correcting AI segmentations, building training data — need 3D Slicer's
volume rendering, registration and Segment Editor. Slicer is a desktop application
and cannot log in through the web UI; the browser JWT lasts 30 minutes.

## Decision

Slicer connects to the **same authenticated DICOMweb proxy** as OHIF
(`/api/v1/dicomweb`), using DICOMweb tokens that work on that path only:

- **Launch token** — minted by the "3D Slicer" button on the study page; one study,
  read-only, valid one hour, passed to Slicer through a `slicer://viewer/?…` link.
- **Personal token** — created by the user on the *3D Slicer Access* page for
  Slicer's DICOMweb browser; 1–90 days, reads any study and may STOW-RS results back.

Tokens are random 256-bit values stored as SHA-256 hashes, limited to the ADMIN,
RADIOLOGIST and ML_ENGINEER roles, re-checked against the owner's account on every
request, revocable, and audited (creation, revocation, one entry per study accessed
per 15 minutes, every store).

> Update 2026-12-23: the ML_ENGINEER role was retired (migration V40); tokens are limited to
> ADMIN and RADIOLOGIST.

Sending studies to Slicer by DICOM C-STORE (registering the workstation as a DICOM
node) remains possible on the internal network but is **not** the supported path,
because it bypasses the API's audit trail.

## Consequences

**Good:**
- No new network exposure: Orthanc stays private, everything goes through the API.
- Every Slicer access is attributable to a user (FR-025 audit requirement kept).
- A launch token cannot be reused for other studies or to call the rest of the API.

**Bad / risks:**
- Slicer writes the `slicer://` link, including the launch token, to its application
  log. The token is short-lived and study-scoped to limit this exposure.
- A leaked personal token grants image access until revoked or expired; users must
  treat it like a password.
- Clinicians (patient-restricted access) cannot use Slicer, because the DICOMweb proxy
  does not yet enforce per-patient access.
