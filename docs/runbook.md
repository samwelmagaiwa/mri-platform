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

The platform shows these values in **Admin → DICOM Nodes → View PACS-to-scanner settings**. The AE
title comes live from Orthanc and the port is the published `ORTHANC_DICOM_PORT`. The server IP and
host name are stored there: an admin updates them with **Change server address** when the server
moves. The dialog also warns when scanners cannot connect, e.g. `ORTHANC_DICOM_BIND` is still
`127.0.0.1`, the IP is not set, or the host name resolves to a different address.

| Field | Value |
|---|---|
| Destination AE title | `ORTHANC_AET` from `.env` (default `ORTHANC`). Must match exactly: Orthanc checks the called AE |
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

Every setting is listed once, with its default, in `.env.example`; optional ones are commented
out. After changing a value, restart the service that uses it (`docker compose up -d api`,
`orthanc`, ...). The hospital name and address on PDF reports are `HOSPITAL_NAME`,
`HOSPITAL_DEPARTMENT` and `HOSPITAL_ADDRESS`.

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

Where PostgreSQL runs on the host and not in Docker (the hospital server), `backup.sh` does
not work: use §3.1.

`scripts/backup.sh` dumps both PostgreSQL databases, the application (`postgres.dump`) and
the Orthanc index (`orthanc_index.dump`), GPG-encrypted when `BACKUP_GPG_KEY_ID` is set. It
also archives Orthanc storage to `BACKUP_DIR/<timestamp>/`, pruning anything older than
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

### 3.1 PostgreSQL on the host (hospital server)

An administrator sets the schedule in the desktop app (**Backup** tab, then the gear). A small
service on the server, `scripts/backup_agent.py`, looks every 5 minutes, runs what is due and
reports back. Until it is installed the tab says "Not running" and nothing is backed up.

| Plan | What is copied | Default |
|------|----------------|---------|
| Database and settings | `mri_platform` (read back before it is kept) and `env/secrets.env` (only when an encryption key is installed) | monthly, day 1, 02:00 |
| MRI images | the Orthanc index database, then every image file not yet copied; all files the index names must be in the copy | monthly, day 1, 03:00 |

**Monthly means a disk failure can lose up to a month of reports and orders.** Set the database
to daily (NFR-034 asks for daily). A server with no copy yet runs both plans at once.

Copies are in `/var/backups/mri-backup/copies/`. Database and index dumps older than the
retention set in the app (default 365 days, at least the newest 6) are removed; the server never
goes below `minKeepDays` and `minKeepCount` in its own settings. **Image copies are never
removed**, so a study deleted from the PACS stays in the copy. The first image copy takes as
much disk as the images themselves; a run stops if less than 1 GB would be left.

**Install.** From a checkout on your PC:

```bash
ssh mri-server 'mkdir -p ~/mri-backup'
scp scripts/backup_agent.py scripts/backup_host_db.sh scripts/restore_drill_host_db.sh \
    scripts/backup_pull_gate.sh infra/backup/agent.example.json \
    infra/systemd/mri-backup-agent.service infra/systemd/mri-backup-agent.timer mri-server:mri-backup/
```

Then on the server. Check the paths in `agent.json`, and install that file the first time only:

```bash
cd ~/mri-backup
sudo install -d -m 0755 /usr/local/lib/mri-backup /etc/mri-backup
sudo install -m 0755 backup_agent.py backup_host_db.sh backup_pull_gate.sh /usr/local/lib/mri-backup/
sudo install -m 0644 agent.example.json /etc/mri-backup/agent.json
sudo install -m 0644 mri-backup-agent.service mri-backup-agent.timer /etc/systemd/system/
sudo install -d -m 0711 /var/backups/mri-backup
sudo systemctl daemon-reload
sudo systemctl start mri-backup-agent.service       # first copies now
sudo systemctl enable --now mri-backup-agent.timer
journalctl -u mri-backup-agent -n 40
```

If you change `backupRoot`, change `ReadWritePaths` in the service file to match.

**Check it weekly.** The Backup tab shows each run and why it failed. Nothing sends a
notification. On the server: `systemctl --failed` and `journalctl -u mri-backup-agent --since -7d`.

**Encryption (recommended).** Without it the settings file is not copied at all. Create a key
pair on a machine that is **not** the server, copy only the public key to
`/etc/mri-backup/backup.pub.asc` (mode 0644), and set `"encryptionKeyFile"` to that path. Keep
the private key in two safe places: without it no copy can be restored. Image copies made before
the key are replaced by encrypted ones on the next image run; older plain dumps stay until they
age out, so delete them once an encrypted one exists. If you ever change the key, keep the old
private key too: images already copied are not encrypted again.

**Off-server copy.** The copies are on the same server as the originals: if it is lost, they are
too. Let another computer fetch them, with a key that can do nothing else. The copies hold
patient data, so set the encryption key **before** they leave the server. On the server:

```bash
sudo useradd --system --user-group --create-home --home-dir /var/lib/mri-backup-pull --shell /bin/sh mri-backup-pull
sudo install -d -m 0755 /var/lib/mri-backup-pull/.ssh
sudo tee /var/lib/mri-backup-pull/.ssh/authorized_keys <<'KEY'
restrict,command="/usr/local/lib/mri-backup/backup_pull_gate.sh /var/backups/mri-backup/copies /var/lib/mri-backup-pull/last-pull" ssh-ed25519 AAAA... fetching-computer
KEY
```

In `/etc/mri-backup/agent.json` set `"pullGroup": "mri-backup-pull"` and
`"pullMarker": "/var/lib/mri-backup-pull/last-pull"`. On the fetching computer (Linux, or WSL on
Windows), schedule this at least as often as the backups:

```bash
rsync -a --exclude='*.partial' mri-backup-pull@<server>:./ /path/to/mri-backup/
```

Do not add `--delete`: a wiped or broken-into server must not wipe this copy too.

**Restore drill (quarterly, NFR-035).** Restores into a container with no network, held in
memory; no real database is touched. The second command also proves that every image named by
the index is in the copy. Decrypt encrypted dumps first, on the machine that has the private key.

```bash
sudo bash ~/mri-backup/restore_drill_host_db.sh /var/backups/mri-backup/copies/database/<file>.dump
sudo RESTORE_IMAGES_DIR=/var/backups/mri-backup/copies/images \
  bash ~/mri-backup/restore_drill_host_db.sh /var/backups/mri-backup/copies/index/<file>.dump
```

**Restore the database for real.** This replaces the live database, so run the drill on the file
first. The role `mri_platform` must exist (on a rebuilt server: `createuser mri_platform`, then
set its password to the one in `env/secrets.env`). From the project folder, run one command at a
time and stop if one fails:

```bash
compose="docker compose --env-file env/secrets.env -f docker-compose.yml -f docker-compose.prod.yml"
PG=/www/server/pgsql/bin
$compose stop api postgres-exporter
# Keep what is there now until the restored copy is checked (skip on a rebuilt server).
sudo -u postgres $PG/psql -c "ALTER DATABASE mri_platform RENAME TO mri_platform_before_restore;"
sudo -u postgres $PG/createdb mri_platform
sudo cat /var/backups/mri-backup/copies/database/<file>.dump \
  | sudo -u postgres $PG/pg_restore --exit-on-error -d mri_platform
$compose start api postgres-exporter
```

Then check `/api/v1/health` and sign in.

**Restore the images for real** (not yet rehearsed on the hospital server). `<owner>` is the
owner of the current `orthanc` database (`psql -l`). Encrypted image files must be decrypted
before they are copied back.

```bash
$compose stop orthanc
sudo -u postgres $PG/psql -c "ALTER DATABASE orthanc RENAME TO orthanc_before_restore;"
sudo -u postgres $PG/createdb -O <owner> orthanc
sudo cat /var/backups/mri-backup/copies/index/<file>.dump \
  | sudo -u postgres $PG/pg_restore --exit-on-error -d orthanc
sudo rsync -rt --chmod=D755,F644 --exclude='*.partial' --exclude='*.gpg' \
  /var/backups/mri-backup/copies/images/ /var/lib/docker/volumes/mri-platform_orthanc_storage/_data/
$compose start orthanc
```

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

nginx re-resolves the `api`, `web`, `ohif` and `grafana` containers through Docker's DNS every
10 s (`upstream … resolve`, needs nginx 1.27.3 or newer; the pinned `nginx:1.30.7` image qualifies).
Re-creating one of them therefore needs no nginx reload. After editing `infra/nginx/nginx.conf`:

```bash
docker exec mri_nginx nginx -t && docker exec mri_nginx nginx -s reload
```

## 6. 3D Slicer workstations

Users open studies in 3D Slicer from the study page or with personal DICOMweb
tokens. Setup, token handling and audit entries: [3d-slicer.md](3d-slicer.md).
Workstations need HTTPS access to the platform only; do not open Orthanc ports.

---

## 7. Orthanc index on PostgreSQL

Orthanc keeps its index (patients, studies, series, instances, DICOM nodes, worklists) in its
own PostgreSQL database `${ORTHANC_DB_NAME}`. It is owned by `${ORTHANC_DB_USER}`, and PUBLIC
access is revoked. Image files stay on the `orthanc_storage` volume.

- New installs: `infra/postgres/init/02_orthanc_index_db.sh` creates the role and database
  when Postgres first starts.
- Existing installs: run that script once by hand inside `mri_postgres`. It is idempotent.
- Backups: `scripts/backup.sh` dumps **both** databases (`postgres.dump` and
  `orthanc_index.dump`). The restore drill checks both. A restore without the Orthanc index
  shows no images.

### Migrating an old SQLite Orthanc

1. Start the old Orthanc on its old volume, on a spare port such as `127.0.0.1:8043`.
2. Run the migration:
   ```bash
   ORTHANC_USERNAME=... ORTHANC_PASSWORD=... \
     python scripts/migrate_orthanc_index.py --source http://127.0.0.1:8043 --target http://127.0.0.1:8042 --workers 4
   ```
3. Check the exit code. 0 means every count matched. The script can be re-run safely, and it
   skips instances that are already copied.
4. Keep the old volume (`mri-platform_orthanc_data`) until a restore drill on the new setup
   has passed. Then delete it.

## 8. Scanner worklist (DICOM Modality Worklist)

Exams booked in **Scanner Worklist**, or HIS orders when `HIS_SOURCE` is not `stub`, are
published to Orthanc's worklist. The scanner then fetches the patient instead of having it
typed in.

- Each entry gets an accession `MNH<yyMMdd><seq>` and a Study Instance UID.
- The sync job runs every 30 s (`MWL_SYNC_INTERVAL_MS`):
  - publishes entries due within 7 days;
  - re-publishes any that were lost;
  - withdraws cancelled and expired entries.
- **Closure:** when a study arrives with the same Study Instance UID (or accession), the
  entry becomes `COMPLETED` and is withdrawn. Orthanc has no MPPS, so the scanner's
  "procedure started/done" messages are not used; image arrival is the signal.
- Open entries older than 36 h become `EXPIRED`.
- Stub HIS orders are never published, so demo data cannot reach a real scanner.
- Scanner set-up: worklist SCP is AE `ORTHANC` on port 4242 (same as storage). Filter by
  modality and station AE as the vendor prefers.
- Troubleshooting:
  - An entry stays `SCHEDULED` with an error → read the error column, then press **Sync now**.
  - The scanner sees nothing → the node needs **Find worklist** permission (see §9). Also check
    the scanner's date filter and modality filter.

## 9. DICOM node permissions and remote query/retrieve

Every node has a **type**, which sets least-privilege defaults. Single permissions can be
overridden in the dialog.

| Type | Store | Worklist | Find | Move/Get | Storage commitment |
|---|---|---|---|---|---|
| Scanner | yes | yes | no | no | yes |
| Remote PACS / Workstation | yes | no | yes | yes | yes |

- Permissions are always written to Orthanc explicitly, because Orthanc allows **everything**
  when a flag is missing. Never add nodes through the Orthanc UI or `orthanc.json`; use
  Admin → DICOM Nodes.
- **Remote search** (Remote PACS / Workstation only) runs a C-FIND on that node:
  - at least one search criterion is required;
  - at most 200 results are returned.
- **Retrieve** runs a C-MOVE to `ORTHANC`. The remote node must know Orthanc's AE, IP and port
  as a move destination.
- Retrieved studies are ingested like scanner studies.
- Every change, query and retrieve is in the audit log.

## 10. Storage commitment

Scanners that ask for storage commitment get a confirmation from Orthanc that it holds each
image. Only then may the scanner delete its local copy. The scanner must also accept
N-EVENT-REPORT on its own registered port. Enable "Storage Commitment" on the scanner with
`ORTHANC` as the provider.

### Go-live self-test (before the first patient)

From a PC on the scanner network:

1. Register the PC as a **Scanner** node, with its own AE and port 11112.
2. Book a test exam.
3. Run:
   ```bash
   pip install pynetdicom pydicom
   python scripts/dicom_selftest.py --pacs-host <server-ip> --our-aet SELFTEST \
       --accession <accession> --store --commit --expect-find refused
   ```
4. All five checks must pass:
   - echo
   - worklist
   - store
   - commitment
   - study query refused
5. Within about 2 minutes the worklist entry must show `COMPLETED`.
6. Delete the test study and the node afterwards.

## 11. Patient and study corrections

On the study page, **More** offers three corrections:

- **Correct patient**: rewrites patient ID, name, birth date and sex in every image.
- **Merge**: moves another study's series into this one and retires the other record.
- **Split**: moves the ticked series into a new study.

Rules:

- A reason of at least 10 characters is required.
- A correction is refused if the report is signed or an AI analysis is running. Amend the
  report or wait for the analysis first.
- Every attempt is recorded with values before and after, including failed and partial ones.
  The history card on the study shows them.
- A partial failure leaves the record unchanged. Fix the cause and retry; Orthanc's modify
  is repeatable.

## 12. Critical results

A radiologist flags a finding (**Critical**, **Urgent** or **Unexpected**) from the study page.

### Acknowledgement and escalation

| Severity | Acknowledge within | Repeat escalation every |
|---|---|---|
| Critical | 60 min | 15 min |
| Urgent | 6 h | 60 min |
| Unexpected | 72 h | 12 h |

- The clinician gets an email link. It is single use for acknowledging and valid for 7 days.
  Only its SHA-256 is stored.
- If the deadline passes, escalation emails go to `CRITICAL_ESCALATION_EMAILS` (duty
  radiologist, head of department, quality office).
- The `CriticalResultOverdue` alert also fires.
- A phone call can close the loop instead: **Record call** requires the person's name and a
  read-back confirmation.

### Email configuration

- Required `.env` settings:
  - `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`
  - `APP_BASE_URL`, the address clinicians open, e.g. `https://pacs.mnh.local`
  - `CRITICAL_ESCALATION_EMAILS`
- **Without mail settings, nothing is emailed.** Each result is recorded honestly as
  "NOT notified", and staff must phone the clinician and use **Record call**.
- The times are `.env` settings, applied with `docker compose up -d api`:
  - deadlines: `CRITICAL_ACK_MINUTES`, `URGENT_ACK_MINUTES`, `UNEXPECTED_ACK_MINUTES`
  - repeat escalation: `CRITICAL_ESCALATE_MINUTES`, `URGENT_ESCALATE_MINUTES`,
    `UNEXPECTED_ESCALATE_MINUTES`
  - link validity: `CRITICAL_LINK_VALID_DAYS`

## 13. Monitoring and alerting

**Monitoring dashboard (Grafana):** in the app, **Overview → Monitoring**, on the platform's own
address (`/monitoring`, which embeds `/grafana/`).

- **Access:** administrators only. nginx asks the API (`/api/v1/internal/monitoring-access`,
  not reachable from browsers) on every request. Only an active, unlocked platform admin gets
  through, and Grafana then signs them in automatically (auth proxy, **Viewer** role).
  There is no second password. Signing out of the platform also closes Grafana.
- **No published port:** Grafana has none, so the sign-in header can only come from nginx.
- **Statistics:** **Overview → Statistics** is the platform's own activity dashboard.
- **Break-glass account:** `grafana-admin`, with password `GRAFANA_ADMIN_PASSWORD`. Use it only
  for maintenance from the server:
  ```bash
  docker exec -it mri_grafana grafana cli admin reset-admin-password '<new password>'
  ```
- **Dashboard changes:** edit `infra/monitoring/grafana/dashboards/*.json`, which is provisioned
  at start-up. Admins see the dashboards read-only.

| Tool | Address | Notes |
|---|---|---|
| Grafana | app → Monitoring (`/grafana/`) | admins only, automatic sign-in; dashboard "MRI Platform — Operations" |
| Prometheus | http://localhost:9090 (server only) | scrapes the API every 15 s; alert rules in `infra/monitoring/prometheus/alerts.yml` |
| Alertmanager | http://localhost:9093 (server only) | emails `ALERT_EMAIL_TO` when it and `MAIL_HOST` are set |

- Prometheus and Alertmanager listen on 127.0.0.1 only. For remote access use an SSH tunnel.
- The API metrics endpoint is blocked at nginx.
- On a Linux host, `docker compose --profile linux-host up -d node-exporter` adds host CPU,
  memory and disk metrics, and enables `DiskSpaceLow`.

### Alerts

- **API or PACS down:** ApiDown, PacsDown.
- **Critical results:** CriticalResultOverdue.
- **Ingestion:**
  - StudiesNotReachingWorklist: Orthanc has studies the platform lacks.
  - ReconciliationStalled.
- **Worklist:** ScannerWorklistPublishFailing.
- **AI:** AiQueueStuck.
- **Disk:** DiskSpaceLow.

Alert descriptions say what to do first; the matching runbook sections are §1.5 (ingestion),
§8 (worklist), §12 (critical results) and §3 (disk/backups).

## 14. Patient disc burner (Worklist → Burn to CD/DVD)

"Burn to CD/DVD" writes a study to a CD-R or DVD±R as a standard patient disc: `DICOMDIR`
and the images (the same Orthanc media export as *Download for USB/CD (ZIP)*), the **signed radiology
report as `REPORT.PDF`** (the same PDF as *Download report PDF*, with addenda), `README.TXT`
with the patient, study and viewing instructions, and optionally a portable viewer. Every file
is read back from the disc and compared before the job says *Disc burned and verified*.

**Report on the disc.** Only a signed report goes on a disc. If the report is missing or still
a draft, the dialog says so and the burn is refused unless the operator ticks *Burn the images
without the report*; the job then records "images only" and the README tells the patient the
report is issued separately. A signed report is always included.

A browser cannot drive an optical drive, so the disc is burned by a machine that has one:

| `BURNER_MODE` | Who burns | Use |
|---|---|---|
| `none` (default) | nobody | The dialog says *No disc burner is configured* and cannot start. |
| `agent` | a **burn station**: the Windows radiology PC with the drive, running the burn agent (Windows IMAPI2, nothing to install) | Recommended. |
| `xorriso` | the Linux Docker host's own drive | When the drive is on the server. |
| `simulated` | nobody: a pretend drive | Development/tests only. Refused under the `prod` profile. Shown everywhere as *Simulation — no disc was written* (neutral, never the green "burned" result); audit action `STUDY_BURN_SIMULATED`. |

### Burn station (Windows PC with the drive) — recommended

The agent polls the API every 3 s, downloads the prepared disc, checks its SHA-256 sums, waits
for a blank disc, writes it with IMAPI2 (closed ISO 9660 + Joliet disc), reads every file back
from the drive letter and compares the SHA-256 sums, then reports *Done* and ejects. It only
connects out to the platform address over HTTPS; nothing listens on the PC.

**Server (.env):**
```
BURNER_MODE=agent
BURNER_DRIVES=RADIOLOGY-PC1              # one name per burn station, comma-separated
BURN_AGENT_KEY=<openssl rand -hex 32>    # shared secret, at least 32 characters
```
Then `docker compose up -d api`. The dialog now lists *RADIOLOGY-PC1* and shows it **offline**
until the agent runs.

**Burn station PC (Windows 10/11, as an administrator):**
1. Copy the folder `scripts\burn-agent` from the repository to `C:\Program Files\MNH\BurnAgent`.
2. Put the key in a file only the agent's account can read:
   ```powershell
   New-Item -ItemType Directory -Force C:\ProgramData\MNH\BurnAgent | Out-Null
   Set-Content C:\ProgramData\MNH\BurnAgent\agent.key '<BURN_AGENT_KEY value>' -NoNewline
   icacls C:\ProgramData\MNH\BurnAgent\agent.key /inheritance:r /grant:r "SYSTEM:R" "Administrators:F"
   ```
3. If the platform uses the hospital's own HTTPS certificate, import its root certificate into
   *Local Computer → Trusted Root Certification Authorities* (the agent never skips certificate checks).
4. Try it in a console first:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Program Files\MNH\BurnAgent\Start-BurnAgent.ps1" -Server https://pacs.mnh.local -Station RADIOLOGY-PC1
   ```
   It prints the recorder it found (`Using recorder: HL-DT-ST DVDRAM ...`). In the dialog the
   station is now ready.
5. Run it at start-up as a scheduled task (SYSTEM can use the drive; the task restarts on failure):
   ```powershell
   $action = New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -File "C:\Program Files\MNH\BurnAgent\Start-BurnAgent.ps1" -Server https://pacs.mnh.local -Station RADIOLOGY-PC1'
   $settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit 0
   Register-ScheduledTask -TaskName 'MNH Burn Agent' -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -User SYSTEM -RunLevel Highest -Settings $settings
   Start-ScheduledTask 'MNH Burn Agent'
   ```
   Log: `C:\ProgramData\MNH\BurnAgent\agent.log` (job ids and outcomes only, no patient data).
6. Burn a test (phantom) study and open the disc on another PC with a DICOM viewer.

**Operating it.** If the drive is empty, holds a used disc, or a CD is loaded for a DVD-sized
study, the job waits in **Insert disc** and the dialog shows exactly what to do, e.g.
*Insert a blank DVD — 1.3 GB needed* (CD up to 700 MB, otherwise DVD), with **Retry** (check
now) and **Cancel**. The agent also re-checks every 3 s. After 30 min without a suitable disc the
job fails (`BURNER_DISC_WAIT_TIMEOUT`). Discs are never erased: rewritables must be blanked by hand.

**Tests without hardware** (on any Windows PC): `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\burn-agent\tests\BurnAgent.Tests.ps1`.
For trying the dialog without a drive, `Start-BurnAgent.ps1 ... -TestDrive` uses a pretend drive:
jobs on it are marked as simulations (no disc). "Insert" a disc by creating
`C:\ProgramData\MNH\BurnAgent\work\test-drive\insert-blank-dvd.txt` (or `insert-blank-cd.txt`).
Never use `-TestDrive` on a real burn station.

### Drive on the Linux host (xorriso)

1. Connect the drive and find it: `lsblk -o NAME,TYPE,MODEL | grep rom` (usually `/dev/sr0`).
   Check the host sees a blank disc: `sudo apt install xorriso && xorriso -outdev /dev/sr0 -toc`.
2. Find the group that owns it: `stat -c %g /dev/sr0` (Debian/Ubuntu `cdrom` is 24).
3. In `.env`:
   ```
   BURNER_MODE=xorriso
   BURNER_DRIVES=/dev/sr0           # comma-separated for several drives
   BURNER_DEVICE_GID=24
   ```
   For more than one drive, add one `devices:` line per drive in `docker-compose.burner.yml`.
4. Start the API with the drive passed in:
   ```
   docker compose -f docker-compose.yml -f docker-compose.burner.yml up -d api
   ```
5. Check: `docker compose exec api xorriso -outdev /dev/sr0 -tell_media_space` with a blank
   disc loaded prints `Media space : ...s`. Then burn a test (phantom) study from the worklist.

The API container contains xorriso and runs as a non-root user; `group_add` gives it access to
the drive only. A burn request can only name a drive listed in `BURNER_DRIVES`. The same
*Insert disc* prompt and Retry/Cancel apply (the drive is re-checked every 5 s).

### Optional: viewer on the disc

Put a portable DICOM viewer (one your licence allows you to redistribute) in a folder on the
host, e.g. `/opt/mnh/disc-viewer/VIEWER/...`, mount it read-only into the API (uncomment the
`volumes` lines in `docker-compose.burner.yml`) and set `BURNER_VIEWER_DIR=/opt/disc-viewer`.
Its contents are copied to the disc root and counted in the capacity check. Keep the viewer in a
sub-folder so its files cannot clash with `DICOMDIR`, `IMAGES/` or `README.TXT`.

### How a burn runs

| Stage | Progress | What happens |
|---|---|---|
| Preparing | 0–25 % | Study exported from Orthanc into `/var/lib/mri/burn/jobs/<job>` (volume `burn_staging`), signed report rendered as `REPORT.PDF`; exact disc size checked against the chosen media; for a burn station, the disc is downloaded and its SHA-256 sums checked. |
| Insert disc | 25 % | Only if the drive has no blank disc with room: the dialog shows the prompt with Retry / Cancel. |
| Writing | 25–75 % | Blank disc only; ISO 9660 + Joliet; disc closed. |
| Verifying | 75–99 % | Every file read back from the disc and compared (SHA-256 on burn stations, MD5 with xorriso). |
| Done | 100 % | Disc ejected. Only now is it safe to hand over. |

- One burn per drive at a time (enforced in the database). A busy drive is shown in the dialog.
- Capacity: CD-R 737 MB, DVD±R 4.7 GB including filesystem overhead. Larger studies are
  refused with advice to use *Download for USB/CD (ZIP)* and a USB stick.
- Cancel is possible in every stage. Cancelling while *writing* leaves an unusable disc; the
  dialog warns before it does it.
- A burn station that stops reporting for 2 minutes during a burn fails the job ("Lost contact");
  one that does not take a job within 90 s fails it too. An offline station cannot be chosen.
- A restart of the API fails running jobs ("Interrupted by a server restart"): discard that disc
  and burn again.
- Staging files are deleted after every job (server and burn station); the volume needs free
  space of the largest disc (about 5 GB for DVDs).
- Audit log actions: `STUDY_BURN_REQUESTED`, `STUDY_BURN_COMPLETED` / `STUDY_BURN_SIMULATED`,
  `STUDY_BURN_FAILED`, `STUDY_BURN_CANCEL_REQUESTED`, `STUDY_BURN_CANCELLED` (resource = study),
  and `REPORT_PDF_BURNED` (resource = report) when the report went on a completed disc.
- Roles: ADMIN, RADIOLOGIST, TECHNICIAN (same as identifiable DICOM download).

### Troubleshooting

| Message | Action |
|---|---|
| No disc burner is configured | Set `BURNER_MODE` (see above). |
| Burn station … is offline | Start the agent on that PC (scheduled task *MNH Burn Agent*); check it can reach the server and that the key matches. |
| Burn station … has no CD/DVD drive | The agent found no recorder: connect the drive, then restart the agent. |
| The report for this study is not signed | Sign the report, or tick *Burn the images without the report*. |
| Insert a blank CD/DVD — … needed | Insert one, close the tray, press Retry. |
| The disc in the drive is not blank | Use a new disc. Rewritable discs are not erased automatically. |
| The CD-R in the drive holds only 737 MB | A CD was loaded for a DVD-sized study: use a DVD. |
| The download from the server is damaged | Network problem between server and station: burn again. |
| Writing the disc failed: IMAPI2 error … | Retry with a new disc; if it repeats, clean or replace the drive. |
| Verification failed | Do not hand over that disc; burn again. Repeated failures mean bad media or drive. |
| Lost contact with burn station … | The PC slept, lost network or the agent stopped: check the disc there and burn again. |
| Cannot start xorriso | API image built without xorriso, or `BURNER_MODE=xorriso` on a host without the override file. |

Development only: `BURNER_MODE=simulated` (with `BURNER_SIM_FAIL_STAGE=write` or `verify` to
see the failure display), or `BURNER_MODE=agent` with an agent started with `-TestDrive`.

## 15. Rolling back a release

Each approved **Deploy** run publishes `web`, `api`, `ohif` and `inference` under two tags:
`<service>-latest`, which Watchtower installs within minutes, and `<service>-<release>`, which never
moves. `<release>` is the first 7 characters of the released commit. Watchtower follows the tag a
container was started from, so it leaves a container on a release tag alone.

### Be ready

1. **Once:** copy the current `docker-compose.yml` to the server. An older one ignores `MRI_RELEASE`.
   Copying it changes no container. Check that `grep -c 'image:.*MRI_RELEASE' docker-compose.yml`
   prints `4`.
2. **Before approving a release that adds files** under `services/api/src/main/resources/db/migration`,
   back up the database on the server (the file holds patient data):
   ```bash
   mkdir -p ~/mri-backups
   (umask 077; sudo -u postgres /www/server/pgsql/bin/pg_dump -Fc mri_platform > ~/mri-backups/before-<new release>.dump)
   ```
3. **Releases made before release tags existed** have none. Their image digests are in their Deploy
   run log (search for `pushing manifest for`; GitHub deletes old logs, by default after 90 days).
   Tag them once, for each of the four services, from a computer that can push to Docker Hub:
   ```bash
   docker buildx imagetools create --tag samwelmagaiwa/mri-platform:api-<release> samwelmagaiwa/mri-platform@sha256:<api digest>
   ```

### Roll back

1. **Pick the release to return to:** GitHub → Actions → **Deploy** → the last good run. Its
   *Deployment summary* step prints the commit.
2. **If the bad release ran database migrations**, read
   [the database section](#when-the-bad-release-changed-the-database) first.
3. **On the server**, stop Watchtower, then add the line `MRI_RELEASE=<release>` to `env/secrets.env`
   with an editor:
   ```bash
   cd /www/wwwroot/mri-platform
   docker stop mri_watchtower
   nano env/secrets.env
   ```
4. **Switch the four containers.** Use the `--env-file` and `-f` options the stack was started with:
   ```bash
   dc="docker compose --env-file env/secrets.env -f docker-compose.yml -f docker-compose.prod.yml"
   $dc config --images | grep mri-platform    # all four must end in -<release>
   $dc pull web api ohif inference            # a missing tag stops here; no container has changed
   $dc up -d --no-deps --no-build web api ohif inference
   ```
5. **Check:** `$dc ps` shows `api` healthy after about a minute; sign in and open a study.
6. `docker start mri_watchtower`. It leaves the four pinned containers alone.

**While `MRI_RELEASE` is set, new releases are not installed.** Once a fixed release's Deploy run has
succeeded, delete the line and run the `pull` and `up` commands again.

Rolling back images does not restore compose or `infra/` files copied by hand: if the bad release
needed some, put the previous ones back (keep the `MRI_RELEASE` image lines) and restart what uses them.

### When the bad release changed the database

Rolling back images does **not** undo migrations: Flyway only moves forward. See what ran:

```bash
sudo -u postgres /www/server/pgsql/bin/psql -d mri_platform -c \
  "SELECT version, description, installed_on FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 5;"
```

| The bad release's migrations | What to do |
|---|---|
| None | Roll back as above. |
| Only additions: a new table, a non-unique index, or a column that is optional or has a default | Roll back as above. The older API starts and logs that the schema is *newer than the latest available migration*. |
| Anything else: drop, rename, type change, new constraint or required column, rewritten data | The older API may not start (`Schema-validation: …` in `docker logs mri_api`) or may fail in use, and changed data stays changed. **Fix forward:** correct the fault in a new commit and approve that release. Restore only if that cannot be done. |

**Restore (last resort).** It **loses everything recorded since the backup**: reports, signatures,
assignments, settings and audit entries. Images stay in Orthanc, and studies received since are
listed again within minutes. Without a backup from before the release, do not restore. Run this
between the `pull` and `up` commands of step 4:

```bash
docker stop mri_api mri_postgres_exporter
sudo -u postgres /www/server/pgsql/bin/psql -c "ALTER DATABASE mri_platform RENAME TO mri_platform_bad;"
sudo -u postgres /www/server/pgsql/bin/pg_restore --create --exit-on-error -d postgres < ~/mri-backups/before-<bad release>.dump
docker start mri_postgres_exporter
```

The replaced database is kept as `mri_platform_bad`, so later records can be recovered from it. If
the rename is refused, something is still connected: stop it and repeat. The next release will run
the removed migrations again, so make sure it corrects them first.
