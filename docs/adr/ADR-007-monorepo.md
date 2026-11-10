# ADR-007: Monorepo

**Status:** Accepted  
**Date:** 2026-11-10

## Context

The platform has three codebases (Angular frontend, Spring Boot API, Python ML service) plus shared infrastructure and documentation. A small team needs to keep them in step.

## Decision

Use a **single monorepo** (`mri-platform`) for all services, infrastructure, documentation, and tests.

## Consequences

**Good:**
- Atomic commits across services — API change and frontend change in one PR
- Shared versioning and changelog
- Easier for a small team to navigate
- Simplified CI/CD — one pipeline for the whole stack

**Bad / risks:**
- Repository grows larger over time
- Split into separate repositories later if team size or release cadence requires it
