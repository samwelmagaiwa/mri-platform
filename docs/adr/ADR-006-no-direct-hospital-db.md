# ADR-006: No direct access to hospital databases

**Status:** Accepted  
**Date:** 2026-11-10

## Context

The hospital has existing patient administration systems (MySQL or similar). Direct database access would create a tight coupling and bypass the hospital's own access controls.

## Decision

The platform accesses hospital data **only through published FHIR R4 endpoints** (or other agreed APIs). It never connects directly to hospital databases (Constraint C3).

## Consequences

**Good:**
- Respects hospital IT controls and data governance
- Loosely coupled — platform survives hospital system upgrades
- If the FHIR endpoint is unavailable, the platform degrades gracefully (NFR-032, T2-18)

**Bad / risks:**
- FHIR access requires coordination with hospital ICT (open question Q-02)
- FHIR endpoint may not exist yet — platform must work without it in early testing
