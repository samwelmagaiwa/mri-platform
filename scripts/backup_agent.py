#!/usr/bin/env python3
"""The server's backup service, run every 5 minutes by mri-backup-agent.timer.

It reads the schedule an administrator saved in the application and any "Back up now" request, runs what is
due, and writes back what happened (three rows of system_settings; see services/api, package mnh.mri.backup).
The application can ask for nothing else: where the copies go, the encryption key and the least that must be
kept are in a root-owned file on this server, and no value from the database is ever run as a command.

Two plans:
  records  the platform database, and the settings file when an encryption key is installed
  images   the image index database, then every image file not yet copied; image copies are never removed

Usage: backup_agent.py [--config /etc/mri-backup/agent.json]
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path

VERSION = "1"
KINDS = ("records", "images")
# The same as BackupConfig.defaults() in the API; both are tested against backup-defaults.json.
DEFAULTS = {
    "records": {"enabled": True, "frequency": "MONTHLY", "time": "02:00", "weekday": 7, "monthDay": 1},
    "images": {"enabled": True, "frequency": "MONTHLY", "time": "03:00", "weekday": 7, "monthDay": 1},
    "keepDays": 365,
    "keepCount": 6,
}
MAX_RUNS = 50
MAX_ATTEMPTS = 3
RETRY_AFTER = dt.timedelta(hours=1)
REQUEST_VALID_FOR = dt.timedelta(hours=12)
SPARE_BYTES = 1024**3  # never fill the disk the hospital's other applications share
DUMP_TIMEOUT = 6 * 3600
UUID_NAME = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)


class BackupError(Exception):
    """A failure whose message is safe to show an administrator."""


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


# ── Settings of this server ─────────────────────────────────────────────────
@dataclass(frozen=True)
class Settings:
    backup_root: Path
    image_storage: Path
    database: str = "mri_platform"
    index_database: str = "orthanc"
    settings_file: Path | None = None
    dump_script: Path = Path(__file__).resolve().with_name("backup_host_db.sh")
    pg_bin: str = ""
    pg_host: str = ""
    pg_user: str = "postgres"  # empty: as the user running the agent
    encryption_key_file: Path | None = None
    pull_group: str = ""
    pull_marker: Path | None = None
    min_keep_days: int = 30
    min_keep_count: int = 3


def load_settings(path: Path) -> Settings:
    info = path.stat()
    if os.name == "posix" and (info.st_uid not in (0, os.geteuid()) or info.st_mode & 0o022):
        raise BackupError(f"{path} must belong to root and be writable by nobody else")
    raw = json.loads(path.read_text(encoding="utf-8"))
    names = {
        "backupRoot": "backup_root", "imageStorage": "image_storage", "database": "database",
        "indexDatabase": "index_database", "settingsFile": "settings_file", "dumpScript": "dump_script",
        "pgBin": "pg_bin", "pgHost": "pg_host", "pgUser": "pg_user", "encryptionKeyFile": "encryption_key_file",
        "pullGroup": "pull_group", "pullMarker": "pull_marker", "minKeepDays": "min_keep_days",
        "minKeepCount": "min_keep_count",
    }
    unknown = sorted(set(raw) - set(names))
    if unknown:
        raise BackupError(f"unknown settings in {path}: {', '.join(unknown)}")
    values = {names[key]: value for key, value in raw.items() if value not in ("", None)}
    if "pgUser" in raw:
        values["pg_user"] = raw["pgUser"] or ""
    for key in ("backup_root", "image_storage", "settings_file", "dump_script", "encryption_key_file", "pull_marker"):
        if key in values:
            values[key] = Path(values[key])
            if not values[key].is_absolute():
                raise BackupError(f"{key} must be an absolute path")
    for key in ("database", "index_database"):
        if key in values and not re.fullmatch(r"[A-Za-z0-9_]+", str(values[key])):
            raise BackupError(f"{key} may only contain letters, digits and _")
    for key in ("min_keep_days", "min_keep_count"):
        if key in values and (type(values[key]) is not int or values[key] < 1):
            raise BackupError(f"{key} must be a whole number, 1 or more")
    if "backup_root" not in values or "image_storage" not in values:
        raise BackupError("backupRoot and imageStorage are required")
    return Settings(**values)


# ── Schedule ────────────────────────────────────────────────────────────────
def parse_config(text: str | None) -> dict:
    """The saved schedule, or the default when there is none or it makes no sense."""
    if not text:
        return DEFAULTS
    try:
        raw = json.loads(text)
        config = {"keepDays": _whole(raw["keepDays"], 1, 3650), "keepCount": _whole(raw["keepCount"], 1, 500)}
        for kind in KINDS:
            plan = raw[kind]
            if plan["frequency"] not in ("DAILY", "WEEKLY", "MONTHLY"):
                raise ValueError("frequency")
            if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", plan["time"]):
                raise ValueError("time")
            config[kind] = {
                "enabled": plan["enabled"] is True,
                "frequency": plan["frequency"],
                "time": plan["time"],
                "weekday": _whole(plan["weekday"], 1, 7),
                "monthDay": _whole(plan["monthDay"], 1, 28),
            }
        return config
    except (ValueError, KeyError, TypeError) as error:
        log(f"the saved schedule cannot be used ({error!r}); using the default")
        return DEFAULTS


def _whole(value, low: int, high: int) -> int:
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{value!r} is not between {low} and {high}")
    return value


def previous_slot(plan: dict, now: dt.datetime) -> dt.datetime:
    """The latest scheduled moment that is not after `now` (both in server local time, without offset)."""
    hour, minute = map(int, plan["time"].split(":"))
    today = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if plan["frequency"] == "DAILY":
        return today if today <= now else today - dt.timedelta(days=1)
    if plan["frequency"] == "WEEKLY":
        slot = today - dt.timedelta(days=(now.isoweekday() - plan["weekday"]) % 7)
        return slot if slot <= now else slot - dt.timedelta(days=7)
    slot = today.replace(day=plan["monthDay"])  # 1 to 28, so every month has it
    if slot <= now:
        return slot
    last_month = slot.replace(day=1) - dt.timedelta(days=1)
    return slot.replace(year=last_month.year, month=last_month.month)


def next_slot(plan: dict, now: dt.datetime) -> dt.datetime:
    slot = previous_slot(plan, now)
    if plan["frequency"] == "DAILY":
        return slot + dt.timedelta(days=1)
    if plan["frequency"] == "WEEKLY":
        return slot + dt.timedelta(days=7)
    return slot.replace(year=slot.year + slot.month // 12, month=slot.month % 12 + 1)


def follow_schedule(plan: dict, state: dict, now: dt.datetime) -> None:
    """Notes a new slot. Changing the schedule does not by itself start a run; having no copy yet does."""
    day = {"DAILY": "", "WEEKLY": plan["weekday"], "MONTHLY": plan["monthDay"]}[plan["frequency"]]
    signature = f"{plan['frequency']} {day} {plan['time']}"
    slot = previous_slot(plan, now).isoformat()
    if state.get("schedule") != signature:
        state.update(schedule=signature, slot=slot, done=bool(state.get("lastSuccessAt")), attempts=0, lastAttemptAt=None)
    elif slot > state["slot"]:
        state.update(slot=slot, done=False, attempts=0, lastAttemptAt=None)


def is_due(plan: dict, state: dict, now: dt.datetime) -> bool:
    if not plan["enabled"] or state["done"] or state["attempts"] >= MAX_ATTEMPTS:
        return False
    last = state.get("lastAttemptAt")
    return last is None or now - dt.datetime.fromisoformat(last) >= RETRY_AFTER


def next_run(plan: dict, state: dict, now: dt.datetime) -> dt.datetime | None:
    if not plan["enabled"]:
        return None
    if not state["done"] and state["attempts"] < MAX_ATTEMPTS:
        last = state.get("lastAttemptAt")
        return max(now, dt.datetime.fromisoformat(last) + RETRY_AFTER) if last else now
    return next_slot(plan, now)


def parse_request(text: str | None, now: dt.datetime) -> dict | None:
    """A "Back up now" request with a sensible shape; `fresh` says whether it is still worth running."""
    try:
        raw = json.loads(text or "null")
        if raw is None or raw["what"] not in (*KINDS, "all"):
            return None
        asked = dt.datetime.fromisoformat(raw["requestedAt"].replace("Z", "+00:00"))
        by = raw.get("requestedBy")
        return {
            "id": str(uuid.UUID(raw["id"])),
            "kinds": KINDS if raw["what"] == "all" else (raw["what"],),
            "by": "".join(c for c in str(by) if c.isprintable())[:64] if by else None,
            "fresh": now.astimezone() - asked < REQUEST_VALID_FOR,
        }
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        log(f"ignoring an unreadable backup request ({error!r})")
        return None


def prune(directory: Path, name: re.Pattern, keep_days: int, keep_count: int, now: dt.datetime) -> int:
    """Removes copies older than `keep_days`, always leaving the newest `keep_count`. Names carry their UTC time."""
    cutoff = (now.astimezone(dt.timezone.utc) - dt.timedelta(days=keep_days)).strftime("%Y%m%d_%H%M%S")
    found = sorted((m.group(1), p) for p in directory.iterdir() if (m := name.match(p.name)))
    removed = 0
    for taken, path in found[: max(0, len(found) - keep_count)]:
        if taken < cutoff:
            path.unlink()
            removed += 1
    return removed


def iso(moment: dt.datetime | None) -> str | None:
    return None if moment is None else moment.astimezone().isoformat(timespec="seconds")


def time_zone() -> str:
    target = os.path.realpath("/etc/localtime")
    return target.split("/zoneinfo/", 1)[1] if "/zoneinfo/" in target else (dt.datetime.now().astimezone().tzname() or "")


# ── The agent ───────────────────────────────────────────────────────────────
class Agent:
    def __init__(self, settings: Settings, clock=dt.datetime.now):
        self.s = settings
        self.now = clock  # server local time, without offset
        self.state_file = settings.backup_root / "agent-state.json"
        self.copies = settings.backup_root / "copies"  # the only folder the off-server fetch is given

    # Folders: root's own. The copies are readable by the group that may fetch them; pg_dump writes into staging.
    def prepare(self) -> None:
        root = self.s.backup_root
        if root.is_symlink():
            raise BackupError(f"{root} is a symbolic link")
        root.mkdir(parents=True, exist_ok=True)
        gid = self._pull_gid()
        for folder in (self.copies, *(self.copies / name for name in ("database", "index", "settings", "images"))):
            folder.mkdir(exist_ok=True)
            self._own(folder, gid, 0o750 if gid is not None else 0o700)
        for stale in root.glob(".gpg-*"):  # left by a run that was killed; we hold the lock
            shutil.rmtree(stale, ignore_errors=True)
        staging = root / "staging"
        staging.mkdir(exist_ok=True)
        if os.name == "posix":
            os.chmod(root, 0o711)  # pass through only: pg_dump to staging, the fetching group to copies
            if self.s.pg_user:
                import pwd

                account = pwd.getpwnam(self.s.pg_user)
                os.chown(staging, account.pw_uid, account.pw_gid, follow_symlinks=False)
            os.chmod(staging, 0o700)

    def _pull_gid(self) -> int | None:
        if not self.s.pull_group:
            return None
        import grp

        return grp.getgrnam(self.s.pull_group).gr_gid

    @staticmethod
    def _own(path: Path, gid: int | None, mode: int) -> None:
        if os.name != "posix":
            return
        if gid is not None:
            os.chown(path, -1, gid, follow_symlinks=False)
        os.chmod(path, mode)

    def _keep_private(self, path: Path) -> None:
        """A finished copy: ours, readable by the fetching group, changeable by nobody else."""
        if os.name != "posix":
            return
        handle = os.open(path, os.O_RDONLY | NOFOLLOW)
        try:
            if not stat.S_ISREG(os.fstat(handle).st_mode):
                raise BackupError(f"{path.name} is not an ordinary file")
            gid = self._pull_gid()
            os.fchown(handle, os.geteuid(), gid if gid is not None else -1)
            os.fchmod(handle, 0o640 if gid is not None else 0o600)
        finally:
            os.close(handle)

    def share_copies(self) -> None:
        """The fetching group was set or changed: the copies made before must follow it."""
        gid = self._pull_gid()
        for path in self.copies.rglob("*"):
            if path.is_symlink():
                continue
            if path.is_dir():
                self._own(path, gid, 0o750 if gid is not None else 0o700)
            else:
                self._keep_private(path)

    # ── PostgreSQL ──────────────────────────────────────────────────────────
    def _pg(self, command: list[str], extra_env: dict | None = None, **options) -> subprocess.CompletedProcess:
        env = {"PATH": os.environ.get("PATH", "/usr/sbin:/usr/bin:/sbin:/bin"), "LC_ALL": "C.UTF-8", "HOME": "/"}
        env.update({k: v for k, v in os.environ.items() if k.startswith("PG")})
        if self.s.pg_host:
            env["PGHOST"] = self.s.pg_host
        env.update(extra_env or {})
        if self.s.pg_user:
            import pwd

            account = pwd.getpwnam(self.s.pg_user)
            options.update(user=account.pw_uid, group=account.pw_gid, extra_groups=[])
        return subprocess.run(command, env=env, cwd="/", capture_output=True, text=True, check=False, **options)

    def _tool(self, name: str) -> str:
        return os.path.join(self.s.pg_bin, name) if self.s.pg_bin else name

    def psql(self, database: str, sql: str, **variables: str) -> str:
        command = [self._tool("psql"), "-X", "-q", "-A", "-t", "--no-password", "-v", "ON_ERROR_STOP=1", "-d", database]
        for name, value in variables.items():
            command += ["-v", f"{name}={value}"]
        result = self._pg(command, input=sql, timeout=120)
        if result.returncode != 0:
            raise BackupError(f"the database {database} could not be read: {_last_line(result.stderr)}")
        return result.stdout.strip()

    def app_rows(self) -> dict:
        return json.loads(self.psql(
            self.s.database,
            "SELECT COALESCE(json_object_agg(setting_key, value), '{}') FROM system_settings"
            " WHERE setting_key IN ('backup.config', 'backup.request');",
        ))

    def dump(self, database: str, folder: str) -> Path:
        """A verified dump by backup_host_db.sh, moved to `folder`."""
        staging = self.s.backup_root / "staging"
        key = self.s.encryption_key_file
        result = self._pg(
            ["bash", str(self.s.dump_script)],
            extra_env={
                "BACKUP_DB": database, "BACKUP_DIR": str(staging), "BACKUP_GPG_KEY_FILE": str(key or ""),
                "BACKUP_KEEP_DAYS": "99999", "PG_BIN": self.s.pg_bin,  # retention is prune()'s job
            },
            timeout=DUMP_TIMEOUT,
        )
        log(result.stdout.strip())
        if result.returncode != 0:
            log(result.stderr.strip())
            errors = [line for line in result.stderr.splitlines() if not line.startswith("ERROR: backup of ")]
            raise BackupError(f"the copy of {database} failed: {_last_line(chr(10).join(errors))}")
        made = sorted(p for p in staging.glob(f"{database}_*.dump*") if re.search(r"\.dump(\.gpg)?$", p.name))
        if not made:
            raise BackupError(f"the copy of {database} was not written")
        for leftover in made[:-1]:  # finished by a run that stopped before moving it
            leftover.unlink()
        target = self.copies / folder / made[-1].name
        self._keep_private(made[-1])
        os.replace(made[-1], target)
        return target

    # ── What a run does ─────────────────────────────────────────────────────
    def require_space(self, needed: int = 0) -> None:
        free = shutil.disk_usage(self.s.backup_root).free
        if free < needed + SPARE_BYTES:
            raise BackupError(f"not enough free disk space ({free // 1024**2} MB left)")

    def check_key(self) -> None:
        key = self.s.encryption_key_file
        if key is not None and not key.is_file():
            raise BackupError("the encryption key file named in the server settings is missing")

    def encrypt(self, source: Path, target: Path, gpg_home: str) -> None:
        """Encrypts an ordinary file (never a link to one) to the public key."""
        partial = target.with_name(target.name + ".partial")
        partial.unlink(missing_ok=True)
        with os.fdopen(os.open(source, os.O_RDONLY | NOFOLLOW | getattr(os, "O_BINARY", 0)), "rb") as plain:
            result = subprocess.run(
                ["gpg", "--homedir", gpg_home, "--batch", "--quiet", "--no-autostart",
                 "--recipient-file", str(self.s.encryption_key_file), "--output", str(partial), "--encrypt"],
                stdin=plain, capture_output=True, text=True, check=False, timeout=3600,
            )
        if result.returncode != 0:
            partial.unlink(missing_ok=True)
            raise BackupError(f"encryption failed: {_last_line(result.stderr)}")
        self._keep_private(partial)
        os.replace(partial, target)

    def copy(self, source: Path, target: Path) -> None:
        partial = target.with_name(target.name + ".partial")
        with os.fdopen(os.open(source, os.O_RDONLY | NOFOLLOW | getattr(os, "O_BINARY", 0)), "rb") as plain:
            with open(partial, "wb") as out:
                shutil.copyfileobj(plain, out, 1024 * 1024)
                out.flush()
                os.fsync(out.fileno())
        self._keep_private(partial)
        os.replace(partial, target)

    def gpg_home(self) -> tempfile.TemporaryDirectory:
        return tempfile.TemporaryDirectory(prefix=".gpg-", dir=self.s.backup_root)

    def backup_records(self, keep_days: int, keep_count: int) -> tuple[int, str | None]:
        dumped = self.dump(self.s.database, "database")
        size, note = dumped.stat().st_size, None
        stamp = self.now().astimezone(dt.timezone.utc).strftime("%Y%m%d_%H%M%S")
        if self.s.settings_file is not None:
            if self.s.encryption_key_file is None:
                note = "The settings file was not copied: the server has no encryption key."
            else:
                if not self.s.settings_file.is_file():
                    raise BackupError("the settings file was not found")
                target = self.copies / "settings" / f"settings_{stamp}.env.gpg"
                with self.gpg_home() as gpg_home:
                    self.encrypt(self.s.settings_file, target, gpg_home)
                size += target.stat().st_size
        now = self.now()
        prune(self.copies / "database",
              re.compile(rf"^{self.s.database}_(\d{{8}}_\d{{6}})\.dump(?:\.gpg)?$"), keep_days, keep_count, now)
        prune(self.copies / "settings",
              re.compile(r"^settings_(\d{8}_\d{6})\.env\.gpg$"), keep_days, keep_count, now)
        return size, note

    def attachments(self) -> dict[str, int]:
        """The files the image index names, with the size each should have."""
        rows = self.psql(self.s.index_database, "SELECT uuid, compressedsize FROM attachedfiles;")
        return {name: int(size) for name, size in (line.split("|") for line in rows.splitlines() if line)}

    def backup_images(self, keep_days: int, keep_count: int) -> tuple[int, str | None]:
        storage, mirror = self.s.image_storage, self.copies / "images"
        if not storage.is_dir():
            raise BackupError("the image storage folder was not found")
        suffix = ".gpg" if self.s.encryption_key_file else ""
        # The index first: every file it names was already stored when it was copied.
        index = self.dump(self.s.index_database, "index")
        named = self.attachments()

        wanted, needed = [], 0
        for folder, _, files in os.walk(storage):  # does not follow links to folders
            for name in files:
                source = Path(folder) / name
                if not UUID_NAME.match(name) or source.is_symlink():
                    continue
                size = source.stat().st_size
                target = mirror / source.relative_to(storage).parent / (name + suffix)
                if not target.exists() or (not suffix and target.stat().st_size != size):
                    wanted.append((source, target))
                    needed += size
        self.require_space(needed)

        gid = self._pull_gid()
        with self.gpg_home() as gpg_home:
            for source, target in wanted:
                for parent in reversed([p for p in target.parents if mirror in p.parents]):
                    if not parent.exists():
                        parent.mkdir()
                        self._own(parent, gid, 0o750 if gid is not None else 0o700)
                try:
                    if suffix:
                        self.encrypt(source, target, gpg_home)
                        target.with_name(source.name).unlink(missing_ok=True)  # from before there was a key
                    else:
                        self.copy(source, target)
                except FileNotFoundError:
                    continue  # the study was deleted while we were copying; checked below

        def place(name: str) -> Path:
            return mirror / name[0:2] / name[2:4] / (name + suffix)

        bad = [n for n, size in named.items()
               if not place(n).is_file() or (not suffix and place(n).stat().st_size != size)]
        if bad:
            still_named = self.attachments()
            bad = [n for n in bad if n in still_named]
        if bad:
            raise BackupError(f"{len(bad)} image files named by the index are missing or damaged")

        prune(self.copies / "index",
              re.compile(rf"^{self.s.index_database}_(\d{{8}}_\d{{6}})\.dump(?:\.gpg)?$"),
              keep_days, keep_count, self.now())
        total = sum(p.stat().st_size for p in mirror.rglob("*") if p.is_file())
        note = f"{len(wanted)} new image files; {len(named)} in the index, all present in the copy."
        return total + index.stat().st_size, note

    # ── One pass ────────────────────────────────────────────────────────────
    def load_state(self) -> dict:
        try:
            state = json.loads(self.state_file.read_text(encoding="utf-8"))
        except FileNotFoundError:
            state = {}
        except (OSError, ValueError) as error:
            log(f"starting with a fresh state: {error}")
            state = {}
        state.setdefault("plans", {})
        state.setdefault("runs", [])
        return state

    def save_state(self, state: dict) -> None:
        partial = self.state_file.with_name(self.state_file.name + ".partial")
        partial.write_text(json.dumps(state), encoding="utf-8")
        os.chmod(partial, 0o600)
        os.replace(partial, self.state_file)

    def publish(self, state: dict, config: dict) -> None:
        self.save_state(state)
        now = self.now()
        fetched = None
        if self.s.pull_marker is not None and self.s.pull_marker.is_file():
            fetched = iso(dt.datetime.fromtimestamp(self.s.pull_marker.stat().st_mtime))
        document = {
            "agentSeenAt": iso(now),
            "agentVersion": VERSION,
            "encrypted": self.s.encryption_key_file is not None and self.s.encryption_key_file.is_file(),
            "timeZone": time_zone(),
            "lastRequestId": state.get("lastRequestId"),
            "running": state.get("running"),
            "plans": {
                kind: {
                    "nextRunAt": iso(next_run(config[kind], state["plans"][kind], now)),
                    "lastSuccessAt": state["plans"][kind].get("lastSuccessAt"),
                }
                for kind in KINDS
            },
            "runs": state["runs"],
            "freeBytes": shutil.disk_usage(self.s.backup_root).free,
            "offsiteFetchedAt": fetched,
        }
        self.psql(
            self.s.database,
            "INSERT INTO system_settings (setting_key, value, updated_at) VALUES ('backup.status', :'doc', now())"
            " ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();",
            doc=json.dumps(document),
        )

    def record(self, state: dict, job: dict, started: str, status: str, size: int | None, message: str | None) -> None:
        state["runs"].insert(0, {
            "id": job["id"], "what": job["kind"], "trigger": job["trigger"], "requestedBy": job["by"],
            "startedAt": started, "finishedAt": iso(self.now()), "status": status,
            "sizeBytes": size, "message": message[:300] if message else None,
        })
        del state["runs"][MAX_RUNS:]

    def tick(self) -> bool:
        """Runs what is due and reports. False if a backup failed."""
        self.prepare()
        state = self.load_state()
        if state.get("pullGroup", "") != self.s.pull_group:
            self.share_copies()
            state["pullGroup"] = self.s.pull_group
        rows = self.app_rows()
        config = parse_config(rows.get("backup.config"))
        now = self.now()

        if state.get("running"):  # we hold the lock, so the run that wrote this is gone
            lost = state.pop("running")
            job = {"id": str(uuid.uuid4()), "kind": lost["what"], "trigger": lost.get("trigger", "SCHEDULED"), "by": None}
            self.record(state, job, lost["startedAt"], "FAILED", None, "Interrupted before it finished.")

        jobs = {}
        for kind in KINDS:
            plan_state = state["plans"].setdefault(kind, {})
            follow_schedule(config[kind], plan_state, now)
            if is_due(config[kind], plan_state, now):
                jobs[kind] = {"id": str(uuid.uuid4()), "kind": kind, "trigger": "SCHEDULED", "by": None}
        request = parse_request(rows.get("backup.request"), now)
        if request and request["id"] != state.get("lastRequestId"):
            state["lastRequestId"] = request["id"]
            if request["fresh"]:
                for kind in request["kinds"]:
                    jobs[kind] = {"id": request["id"], "kind": kind, "trigger": "MANUAL", "by": request["by"]}
        self.publish(state, config)

        floors = (max(config["keepDays"], self.s.min_keep_days), max(config["keepCount"], self.s.min_keep_count))
        succeeded = True
        for kind in (k for k in KINDS if k in jobs):
            job, plan_state = jobs[kind], state["plans"][kind]
            started = iso(self.now())
            state["running"] = {"what": kind, "startedAt": started, "trigger": job["trigger"]}
            self.publish(state, config)
            log(f"starting {job['trigger'].lower()} backup of {kind}")
            try:
                self.check_key()
                self.require_space()
                run = self.backup_records if kind == "records" else self.backup_images
                size, note = run(*floors)
            except Exception as error:  # every failure must reach the administrator, not only the journal
                succeeded = False
                if isinstance(error, BackupError):
                    message = str(error)
                elif isinstance(error, subprocess.TimeoutExpired):
                    message = "it took too long and was stopped"
                else:
                    message = f"unexpected error ({type(error).__name__}); the server's log has the details"
                log(f"backup of {kind} FAILED: {error}")
                self.record(state, job, started, "FAILED", None, message)
                plan_state.update(attempts=plan_state["attempts"] + 1, lastAttemptAt=self.now().isoformat())
            else:
                log(f"backup of {kind} ok ({size} bytes)")
                self.record(state, job, started, "SUCCEEDED", size, note)
                plan_state.update(done=True, lastSuccessAt=iso(self.now()))
            state["running"] = None
            self.publish(state, config)
        return succeeded


def _last_line(text: str) -> str:
    lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
    return lines[-1][:200] if lines else "no error message"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the due backups and report to the application.")
    parser.add_argument("--config", type=Path, default=Path("/etc/mri-backup/agent.json"))
    args = parser.parse_args(argv)
    os.umask(0o077)
    try:
        agent = Agent(load_settings(args.config))
        agent.s.backup_root.mkdir(parents=True, exist_ok=True)
        import fcntl

        with open(agent.s.backup_root / ".agent.lock", "w", encoding="utf-8") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                log("another run is still going on")
                return 0
            return 0 if agent.tick() else 1
    except (BackupError, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        log(f"ERROR: {error}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
