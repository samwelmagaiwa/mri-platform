# Operations Runbook — MRI Platform (MNH)

Day-to-day operations: connecting scanners, verifying ingestion, backups and restore.
For architecture decisions see [`adr/`](adr/).

---

## 1. Connecting an MRI scanner (go-live checklist)

Images flow: **Scanner → DICOM C-STORE (port 4242) → Orthanc → webhook → API → worklist.**
Orthanc only accepts images from scanners registered in **Admin → DICOM Nodes**, and only
from the IP address registered for them.

### 1.1 Information to collect from the scanner engineer

| Field | Example | Notes |
|---|---|---|
| Scanner AE title | `SIEMENSMRI1` | Case-sensitive, max 16 chars |
| Scanner IP address | `10.10.5.30` | Must be a **static** IP / DHCP reservation |
| Scanner DICOM port | `104` | Used for C-ECHO and future "send to" |
| Manufacturer | Siemens / GE / Philips | Optional |

### 1.2 Values to give the scanner engineer (destination on the scanner console)

| Field | Value |
|---|---|
| Destination AE title | `ORTHANC` (must match exactly — Orthanc checks the called AE) |
| Destination IP | The platform server's LAN IP |
| Destination port | `4242` (or `ORTHANC_DICOM_PORT` in `.env`) |
| Transfer syntax | Explicit VR Little Endian (JPEG 2000 lossless also accepted) |

### 1.3 Network (hospital IT)

- Allow TCP **4242** inbound from the scanner IP to the server.
- Only the scanner VLAN / PACS subnet should reach 4242; it must not be exposed beyond the
  hospital network.
- **Docker Desktop caveat:** on Windows/macOS Docker Desktop NATs inbound traffic, so Orthanc
  sees the Docker gateway IP instead of the scanner IP and the host check rejects stores.
  Production must run on a Linux host (Docker Engine), where the scanner IP is preserved.

### 1.4 Register and test

1. **Admin → DICOM Nodes → Add**: name, AE title, IP, port of the scanner.
2. Click **Test (C-ECHO)** — expect "reachable" with a latency. A failure here is a network or
   AE-title problem, not an application problem.
3. Ask the engineer to run **DICOM echo / verification** from the scanner towards `ORTHANC`.
4. **Phantom scan**: the radiographer scans the QA phantom and sends it.
5. Within ~60–90 s (Orthanc waits `StableAge` = 60 s after the last image) the study must
   appear on the worklist with the correct patient ID, modality `MR` and series/image counts.
6. Delete the phantom study (Admin) once verified.

Registered nodes are stored in the Orthanc database (`DicomModalitiesInDatabase`) and survive
restarts. Do **not** add scanners to `infra/orthanc/orthanc.json` — that section is ignored.

### 1.5 Troubleshooting ingestion

| Symptom | Check |
|---|---|
| Scanner reports "association rejected" | Called AE ≠ `ORTHANC`, or scanner not registered / wrong IP in DICOM Nodes |
| Images in Orthanc but not on worklist | `docker logs mri_orthanc` for webhook warnings; `docker logs mri_api` for `Rejected Orthanc webhook` (secret mismatch). The reconciliation job ingests missed studies within 5 min (`ORTHANC_RECONCILE_INTERVAL_MS`) |
| Study stuck in `PROCESSING` | Orthanc metadata incomplete; it is re-enriched automatically, or run Admin → PACS Sync |
| Study appears before all series arrived | A late series re-fires the webhook and counts are refreshed automatically |

---

## 2. Secrets and configuration

All secrets live in `.env` (never committed). Required for ingestion:

| Variable | Purpose |
|---|---|
| `ORTHANC_USERNAME` / `ORTHANC_PASSWORD` | Orthanc REST credentials — used by Orthanc itself, the API and inference |
| `ORTHANC_WEBHOOK_SECRET` | Shared secret on the Orthanc → API webhook (min 32 chars: `openssl rand -hex 32`) |
| `ORTHANC_RECONCILE_INTERVAL_MS` | Missed-webhook safety net interval (default 300000 = 5 min) |

After changing any of these: `docker compose up -d orthanc api`.

The Orthanc image is pinned by digest in `docker-compose.yml`. To upgrade: pull the new tag,
test in staging, then update the digest.

---

## 3. Backups (NFR-034)

`scripts/backup.sh` dumps PostgreSQL (GPG-encrypted when `BACKUP_GPG_KEY_ID` is set) and
archives Orthanc storage to `BACKUP_DIR/<timestamp>/`, pruning anything older than
`BACKUP_RETENTION_DAYS`. Settings are read from `.env`.

**Schedule (Linux host):**

```bash
make backup-schedule          # installs a daily 02:00 cron entry (idempotent)
```

Override with `BACKUP_CRON="30 1 * * *"` and `BACKUP_LOG=/path/to/log`.
**Windows host (dev only):** Task Scheduler → daily → `bash.exe scripts/backup.sh`.

Checklist:
- [ ] `BACKUP_GPG_KEY_ID` configured — otherwise the dump is unencrypted (warning in log)
- [ ] `BACKUP_DIR` is on a different disk from the Docker volumes, and copied off-site
- [ ] Orthanc storage is archived while running; schedule backups outside scanning hours

---

## 4. Restore drill (NFR-035 — at least quarterly)

```bash
make restore BACKUP=/var/backups/mri-platform/<timestamp>
```

The drill restores into a throw-away database and reports elapsed time against the 4-hour RTO.
Record the date, backup used, duration and result in the operations log.

---

## 5. Routine operations

```bash
make up | make down | make logs
docker compose restart api        # restart one service
docker compose ps                 # health status
```

## 6. 3D Slicer workstations

Users open studies in 3D Slicer from the study page or with personal DICOMweb
tokens. Setup, token handling and audit entries: [3d-slicer.md](3d-slicer.md).
Workstations need HTTPS access to the platform only; do not open Orthanc ports.
