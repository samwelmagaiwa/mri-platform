# ADR-003: Spring Boot for the business API

**Status:** Accepted  
**Date:** 2026-11-10

## Context

The platform needs a backend service to handle authentication, RBAC, study workflows, audit logging, and integration with Orthanc, FHIR, and the ML service. The team at Muhimbili will need to maintain it.

## Decision

Use **Spring Boot (Java 21)** with Spring Security.

## Consequences

**Good:**
- Strong security and integration ecosystem (Spring Security for JWT + RBAC)
- Well-known in enterprise hospital IT environments
- Good tooling for Flyway migrations, Testcontainers, and OpenAPI
- Long-term Java support (LTS)

**Bad / risks:**
- More verbose than alternatives (Kotlin, Python)
- Build times are longer than interpreted languages
- Team must have Java skills; plan for training if not (Risk R-05)
