# ADR-004: Separate Python service for ML inference

**Status:** Accepted  
**Date:** 2026-11-10

## Context

ML inference requires PyTorch and MONAI, which are Python-native. Running Python ML code inside the Spring Boot JVM would be impractical and would violate constraint C4.

## Decision

Run ML inference as a **separate Python 3.11 service** using FastAPI, exposing `POST /infer` and `GET /jobs/{id}` on the internal Docker network. The Spring Boot API orchestrates it via HTTP.

## Consequences

**Good:**
- Uses the native ML toolchain (MONAI, PyTorch)
- Complete isolation — ML failures cannot crash the API
- Independent scaling and GPU assignment
- Constraint C4 enforced by architecture (not just convention)

**Bad / risks:**
- Two languages to maintain (Java + Python)
- Network hop between API and inference adds latency
- If inference is unavailable, the API must handle it gracefully (NFR-031, T3-11)
