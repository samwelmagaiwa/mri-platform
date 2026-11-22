# Container Commands — MNH MRI Platform

Quick reference for restarting, rebuilding, and inspecting each service.

---

## Restart commands

Volume-mounted config changes (Nginx, OHIF JS/CSS, Orthanc JSON/Lua) take effect with a
**restart only** — no rebuild needed.

```bash
# Restart a single service
docker compose restart ohif
docker compose restart nginx
docker compose restart orthanc
docker compose restart api
docker compose restart web
docker compose restart inference
docker compose restart postgres

# Restart everything
docker compose restart
```

---

## Rebuild commands

Required after changing source code or a `Dockerfile`.

```bash
# Rebuild and recreate a single service
docker compose up -d --build api
docker compose up -d --build web
docker compose up -d --build inference

# Rebuild all built services at once
docker compose up -d --build api web inference

# Rebuild with no layer cache (use when pom.xml / package.json changes)
docker compose build --no-cache api
docker compose build --no-cache web
docker compose build --no-cache inference
```

---

## Logs

```bash
# Follow logs for one service
docker compose logs -f api
docker compose logs -f ohif
docker compose logs -f nginx
docker compose logs -f orthanc
docker compose logs -f inference
docker compose logs -f postgres

# Last 100 lines then follow
docker compose logs --tail=100 -f api

# All services at once
docker compose logs -f
```

---

## Status & health

```bash
# Running containers with health status
docker compose ps

# Live resource usage
docker stats

# Inspect a container's health
docker inspect --format='{{json .State.Health}}' mri_api
docker inspect --format='{{json .State.Health}}' mri_inference
docker inspect --format='{{json .State.Health}}' mri_postgres
```

---

## Full stack lifecycle

```bash
# Start all services (detached)
docker compose up -d

# Stop all services (containers remain)
docker compose stop

# Stop and remove containers (volumes are preserved)
docker compose down

# Stop, remove containers AND volumes  ⚠️ deletes all DICOM images and DB data
docker compose down -v
```

---

## Service quick-reference

| Service | Container | What triggers a restart | What triggers a rebuild |
|---|---|---|---|
| `nginx` | `mri_nginx` | `infra/nginx/nginx.conf`, TLS certs | — (uses official image) |
| `web` | `mri_web` | — | Any change under `viewer/src/` |
| `api` | `mri_api` | — | Any change under `services/api/src/` or `pom.xml` |
| `orthanc` | `mri_orthanc` | `infra/orthanc/orthanc.json`, Lua scripts | — (uses official image) |
| `ohif` | `mri_ohif` | `infra/ohif/*.js`, `infra/ohif/*.css`, `app-config.js` | — (uses official image) |
| `inference` | `mri_inference` | — | Any change under `services/inference/` |
| `postgres` | `mri_postgres` | — | — (uses official image; init scripts run once on first start) |
