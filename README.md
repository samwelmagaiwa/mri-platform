# MRI Image Review and Analysis Platform

Browser-based MRI study viewing, AI-assisted region-of-interest review, and radiology reporting for Muhimbili National Hospital.

## Quick start

```bash
cp .env.example .env
# edit .env — fill in secrets
make up
```

Access: `https://localhost` (Nginx handles TLS termination)

## Services

| Service | Technology | Internal port |
|---|---|---|
| nginx | Nginx (reverse proxy, TLS) | 80, 443 |
| web | Angular (static files) | 80 |
| api | Spring Boot Java 21 | 8080 |
| orthanc | Orthanc PACS | 8042 (REST), 4242 (DICOM) |
| inference | Python FastAPI + MONAI | 8000 |
| postgres | PostgreSQL 16 | 5432 |

Only **nginx** is exposed to the hospital network. All other services run on the internal Docker network.

## Make targets

```bash
make up          # start all services
make down        # stop all services
make logs        # tail all service logs
make test        # run all unit tests
make lint        # run all linters
make build       # build all images
make lock-inference  # re-lock the AI service after editing its pyproject.toml
make migrate     # run Flyway migrations manually
make backup      # run PostgreSQL backup
```

## Project structure

See [`docs/architecture.md`](docs/architecture.md) and SRS section 10.2 for the full folder layout.

## Documentation

- [`docs/srs/`](docs/srs/) — Software Requirements Specification
- [`docs/adr/`](docs/adr/) — Architecture Decision Records
- [`docs/api/`](docs/api/) — OpenAPI specification
- [`docs/runbook.md`](docs/runbook.md) — Operations: restart, backup, restore
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — Branching, commits, review rules

## Requirements

- Docker Engine 24+
- Docker Compose v2
- Git with Git LFS (for model weights)
- GNU Make
