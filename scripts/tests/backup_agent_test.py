"""Tests for scripts/backup_agent.py.

    python3 scripts/tests/backup_agent_test.py

The scheduling and validation tests run anywhere. The full runs need Linux, gpg, the PostgreSQL client tools and a
server this user may create databases on (the usual PG* variables); set MRI_BACKUP_IT=1 to run them.
"""

import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import backup_agent as agent  # noqa: E402

MONTHLY = {"enabled": True, "frequency": "MONTHLY", "time": "02:00", "weekday": 7, "monthDay": 1}
DAILY = {**MONTHLY, "frequency": "DAILY"}
WEEKLY = {**MONTHLY, "frequency": "WEEKLY", "weekday": 1}


def at(text):
    return dt.datetime.fromisoformat(text)


class Slots(unittest.TestCase):
    def check(self, plan, now, previous, following):
        self.assertEqual(agent.previous_slot(plan, at(now)), at(previous))
        self.assertEqual(agent.next_slot(plan, at(now)), at(following))

    def test_daily(self):
        self.check(DAILY, "2026-12-29T01:59", "2026-12-28T02:00", "2026-12-29T02:00")
        self.check(DAILY, "2026-12-29T02:00", "2026-12-29T02:00", "2026-12-30T02:00")

    def test_weekly_on_monday(self):
        self.check(WEEKLY, "2026-12-29T10:00", "2026-12-28T02:00", "2027-01-04T02:00")
        self.check(WEEKLY, "2026-12-28T01:00", "2026-12-21T02:00", "2026-12-28T02:00")

    def test_monthly_over_the_year_end(self):
        self.check(MONTHLY, "2026-12-29T10:00", "2026-12-01T02:00", "2027-01-01T02:00")
        self.check(MONTHLY, "2027-01-01T01:00", "2026-12-01T02:00", "2027-01-01T02:00")
        self.check({**MONTHLY, "monthDay": 28}, "2027-03-01T00:00", "2027-02-28T02:00", "2027-03-28T02:00")


class Schedule(unittest.TestCase):
    def follow(self, plan, state, now):
        agent.follow_schedule(plan, state, at(now))
        return agent.is_due(plan, state, at(now))

    def done(self, state, now):
        state.update(done=True, lastSuccessAt=now + "+03:00")

    def test_a_server_with_no_copy_yet_backs_up_at_once(self):
        self.assertTrue(self.follow(MONTHLY, {}, "2026-12-29T10:00"))

    def test_after_a_copy_it_waits_for_the_next_slot(self):
        state = {}
        self.follow(MONTHLY, state, "2026-12-29T10:00")
        self.done(state, "2026-12-29T10:05")

        self.assertFalse(self.follow(MONTHLY, state, "2026-12-31T23:00"))
        self.assertEqual(agent.next_run(MONTHLY, state, at("2026-12-31T23:00")), at("2027-01-01T02:00"))
        self.assertTrue(self.follow(MONTHLY, state, "2027-01-01T02:00"))

    def test_changing_the_schedule_does_not_start_a_run(self):
        state = {}
        self.follow(MONTHLY, state, "2026-12-29T10:00")
        self.done(state, "2026-12-29T10:05")

        self.assertFalse(self.follow(DAILY, state, "2026-12-29T15:00"))
        self.assertTrue(self.follow(DAILY, state, "2026-12-30T02:00"))

    def test_a_slot_missed_while_the_server_was_off_is_caught_up_once(self):
        state = {}
        self.follow(DAILY, state, "2026-12-20T10:00")
        self.done(state, "2026-12-20T10:05")

        self.assertTrue(self.follow(DAILY, state, "2026-12-29T09:00"))
        self.done(state, "2026-12-29T09:05")
        self.assertFalse(self.follow(DAILY, state, "2026-12-29T09:10"))

    def test_a_failure_is_tried_again_an_hour_later_three_times_at_most(self):
        state = {}
        now = at("2026-12-29T10:00")
        agent.follow_schedule(MONTHLY, state, now)
        for attempt in range(1, 4):
            self.assertTrue(agent.is_due(MONTHLY, state, now), attempt)
            state.update(attempts=attempt, lastAttemptAt=now.isoformat())
            self.assertFalse(agent.is_due(MONTHLY, state, now + dt.timedelta(minutes=59)))
            now += dt.timedelta(hours=1)
        self.assertFalse(agent.is_due(MONTHLY, state, now))
        self.assertEqual(agent.next_run(MONTHLY, state, now), at("2027-01-01T02:00"))

    def test_off_means_never(self):
        off = {**MONTHLY, "enabled": False}
        state = {}
        self.assertFalse(self.follow(off, state, "2026-12-29T10:00"))
        self.assertIsNone(agent.next_run(off, state, at("2026-12-29T10:00")))


class Untrusted(unittest.TestCase):
    """The schedule and the request come from the database, so from the application."""

    def test_the_default_is_the_same_as_the_apis(self):
        shared = REPO / "services/api/src/test/resources/backup-defaults.json"
        self.assertEqual(agent.DEFAULTS, json.loads(shared.read_text(encoding="utf-8")))

    def test_no_saved_schedule_means_monthly(self):
        for kind in agent.KINDS:
            self.assertEqual(agent.parse_config(None)[kind]["frequency"], "MONTHLY")

    def test_a_saved_schedule_is_read(self):
        saved = {"records": DAILY, "images": WEEKLY, "keepDays": 90, "keepCount": 10}
        self.assertEqual(agent.parse_config(json.dumps(saved)), saved)

    def test_nonsense_is_not_followed(self):
        good = {"records": DAILY, "images": WEEKLY, "keepDays": 90, "keepCount": 10}
        bad = [
            "not json", "[]", "{}",
            json.dumps({**good, "keepDays": 0}),
            json.dumps({**good, "keepCount": "6; rm -rf /"}),
            json.dumps({**good, "records": {**DAILY, "time": "25:00"}}),
            json.dumps({**good, "records": {**DAILY, "frequency": "HOURLY"}}),
            json.dumps({**good, "images": {**WEEKLY, "monthDay": 31}}),
        ]
        for text in bad:
            self.assertEqual(agent.parse_config(text), agent.DEFAULTS, text)

    def test_requests(self):
        now = dt.datetime.now()
        asked = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
        request = {"id": str(uuid.uuid4()), "what": "all", "requestedBy": "ad\nmin", "requestedAt": asked}

        read = agent.parse_request(json.dumps(request), now)

        self.assertEqual((read["kinds"], read["by"], read["fresh"]), (agent.KINDS, "admin", True))
        old = {**request, "requestedAt": "2020-01-01T00:00:00Z"}
        self.assertFalse(agent.parse_request(json.dumps(old), now)["fresh"])
        as_the_api_writes_it = ('{"id":"11111111-2222-3333-4444-555555555555","what":"images",'
                                '"requestedBy":"admin","requestedAt":"2026-12-29T10:00:00.123456789Z"}')
        self.assertEqual(agent.parse_request(as_the_api_writes_it, now)["kinds"], ("images",))
        for wrong in (None, "null", "x", json.dumps({**request, "what": "secrets"}), json.dumps({**request, "id": "../x"})):
            self.assertIsNone(agent.parse_request(wrong, now), wrong)


class Retention(unittest.TestCase):
    NAME = re.compile(r"^db_(\d{8}_\d{6})\.dump$")

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder)

    def names(self):
        return sorted(p.name for p in self.folder.iterdir())

    def test_old_copies_go_but_the_newest_stay(self):
        for name in ("db_20200101_000000.dump", "db_20200201_000000.dump", "db_20200301_000000.dump",
                     "db_20261228_000000.dump", "notes.txt"):
            (self.folder / name).write_text("x")

        removed = agent.prune(self.folder, self.NAME, 30, 3, at("2026-12-29T00:00"))

        self.assertEqual(removed, 1)
        self.assertEqual(self.names(), ["db_20200201_000000.dump", "db_20200301_000000.dump",
                                        "db_20261228_000000.dump", "notes.txt"])

    def test_recent_copies_are_kept_however_many(self):
        for day in range(20, 29):
            (self.folder / f"db_202612{day}_000000.dump").write_text("x")

        self.assertEqual(agent.prune(self.folder, self.NAME, 30, 3, at("2026-12-29T00:00")), 0)


@unittest.skipUnless(os.environ.get("MRI_BACKUP_IT") == "1", "set MRI_BACKUP_IT=1 (Linux with PostgreSQL)")
class FullRuns(unittest.TestCase):
    """The whole agent against a real PostgreSQL, real pg_dump and real gpg."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        suffix = uuid.uuid4().hex[:8]
        self.db, self.index = f"app_{suffix}", f"index_{suffix}"
        for name in (self.db, self.index):
            self.sql("postgres", f"CREATE DATABASE {name};")
            self.addCleanup(self.sql, "postgres", f"DROP DATABASE {name};")
        migration = next((REPO / "services/api/src/main/resources/db/migration").glob("V35__*.sql"))
        self.sql(self.db, "CREATE TABLE users (id uuid PRIMARY KEY);\n" + migration.read_text(encoding="utf-8")
                 + "\nCREATE TABLE patients (name text); INSERT INTO patients VALUES ('made up');")
        self.sql(self.index, "CREATE TABLE attachedfiles (uuid varchar(64), compressedsize bigint);")
        self.storage = self.tmp / "storage"
        self.storage.mkdir()
        self.first = self.image(b"first image")
        self.secrets = self.tmp / "secrets.env"
        self.secrets.write_text("DB_PASSWORD=made-up-value\n")
        self.clock = None

    def sql(self, database, text):
        result = subprocess.run(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", database],
                                input=text, check=False, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def image(self, content, indexed=True):
        name = str(uuid.uuid4())
        folder = self.storage / name[0:2] / name[2:4]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / name).write_bytes(content)
        if indexed:
            self.sql(self.index, f"INSERT INTO attachedfiles VALUES ('{name}', {len(content)});")
        return folder / name

    def make(self, **over):
        settings = agent.Settings(
            backup_root=self.tmp / "backups", image_storage=self.storage, database=self.db,
            index_database=self.index, settings_file=self.secrets, pg_user="", **over)
        return agent.Agent(settings, clock=lambda: self.clock or dt.datetime.now())

    def status(self):
        return json.loads(self.sql(self.db, "SELECT value FROM system_settings WHERE setting_key = 'backup.status';"))

    def ask(self, what):
        request = {"id": str(uuid.uuid4()), "what": what, "requestedBy": "admin",
                   "requestedAt": dt.datetime.now(dt.timezone.utc).isoformat()}
        self.sql(self.db, "INSERT INTO system_settings (setting_key, value) VALUES ('backup.request', "
                 f"'{json.dumps(request)}') ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;")

    def copies(self, folder):
        return sorted(p for p in (self.tmp / "backups/copies" / folder).rglob("*") if p.is_file())

    def test_first_pass_backs_up_everything_and_the_second_does_nothing(self):
        self.assertTrue(self.make().tick())

        status = self.status()
        sample = json.loads((REPO / "services/api/src/test/resources/backup-status.sample.json").read_text("utf-8"))
        for read, expected in ((status, sample), (status["runs"][0], sample["runs"][0]),
                               (status["plans"]["images"], sample["plans"]["images"])):
            self.assertEqual(read.keys(), expected.keys(), "the API's sample no longer matches the agent")
        self.assertEqual({(r["what"], r["status"]) for r in status["runs"]},
                         {("records", "SUCCEEDED"), ("images", "SUCCEEDED")})
        self.assertIsNone(status["running"])
        self.assertFalse(status["encrypted"])
        self.assertIsNotNone(status["plans"]["records"]["nextRunAt"])
        self.assertEqual(len(self.copies("database")), 1)
        self.assertEqual(len(self.copies("index")), 1)
        self.assertEqual([p.read_bytes() for p in self.copies("images")], [b"first image"])
        self.assertEqual(self.copies("settings"), [], "settings must never be copied unencrypted")
        records = next(r for r in status["runs"] if r["what"] == "records")
        self.assertIn("no encryption key", records["message"])
        self.assertEqual(os.stat(self.copies("database")[0]).st_mode & 0o077, 0)

        self.assertTrue(self.make().tick())
        self.assertEqual(len(self.status()["runs"]), 2)

    def test_back_up_now_copies_only_new_images_and_only_once(self):
        self.make().tick()
        self.image(b"second image")
        self.ask("images")

        self.make().tick()
        self.make().tick()

        runs = self.status()["runs"]
        self.assertEqual(len(runs), 3)
        self.assertEqual((runs[0]["what"], runs[0]["trigger"], runs[0]["requestedBy"]), ("images", "MANUAL", "admin"))
        self.assertIn("1 new image files; 2 in the index", runs[0]["message"])

    def test_a_missing_image_fails_the_run_and_is_retried_later(self):
        self.first.unlink()

        self.assertFalse(self.make().tick())

        images = next(r for r in self.status()["runs"] if r["what"] == "images")
        self.assertEqual(images["status"], "FAILED")
        self.assertIn("1 image files named by the index are missing", images["message"])
        self.assertTrue(self.make().tick(), "not again within the hour")
        self.clock = dt.datetime.now() + dt.timedelta(hours=1, minutes=1)
        self.assertFalse(self.make().tick())

    def test_links_in_the_image_folder_are_not_followed(self):
        name = str(uuid.uuid4())
        folder = self.storage / name[0:2] / name[2:4]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / name).symlink_to(self.secrets)

        self.make().tick()

        self.assertEqual([p.read_bytes() for p in self.copies("images")], [b"first image"])

    def test_with_a_key_every_copy_is_encrypted_and_can_be_read_back(self):
        home = self.tmp / "keyring"
        home.mkdir(mode=0o700)
        gpg = ["gpg", "--homedir", str(home), "--batch", "--quiet", "--pinentry-mode", "loopback", "--passphrase", ""]
        subprocess.run([*gpg, "--quick-generate-key", "backup test <test@example.invalid>", "default", "default"],
                       check=True, capture_output=True)
        self.addCleanup(subprocess.run, ["gpgconf", "--homedir", str(home), "--kill", "all"], capture_output=True)
        key = self.tmp / "backup-key.asc"
        key.write_bytes(subprocess.run([*gpg, "--armor", "--export"], check=True, capture_output=True).stdout)
        self.make().tick()  # before there was a key
        self.ask("all")

        self.assertTrue(self.make(encryption_key_file=key).tick())

        self.assertTrue(self.status()["encrypted"])
        images = self.copies("images")
        self.assertEqual([p.suffix for p in images], [".gpg"], "the plain copy from before must be gone")
        secret = self.copies("settings")[0]
        read = lambda p: subprocess.run([*gpg, "--decrypt", str(p)], check=True, capture_output=True).stdout
        self.assertEqual(read(images[0]), b"first image")
        self.assertEqual(read(secret), self.secrets.read_bytes())
        self.assertNotIn(b"made-up-value", secret.read_bytes())

    def test_a_missing_key_file_fails_instead_of_writing_plain_copies(self):
        self.assertFalse(self.make(encryption_key_file=self.tmp / "gone.asc").tick())

        self.assertEqual([r["status"] for r in self.status()["runs"]], ["FAILED", "FAILED"])
        self.assertEqual(self.copies("database") + self.copies("images"), [])

    def test_a_fetching_group_set_later_gets_the_earlier_copies_too(self):
        import grp

        self.make().tick()
        dumped = self.copies("database")[0]
        self.assertEqual(os.stat(dumped).st_mode & 0o777, 0o600)

        self.make(pull_group=grp.getgrgid(os.getgid()).gr_name).tick()

        for path in self.copies("database") + self.copies("index") + self.copies("images"):
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o640, path)
            self.assertEqual(os.stat(path.parent).st_mode & 0o777, 0o750, path.parent)

    def test_the_saved_schedule_is_followed(self):
        off = {**agent.DEFAULTS, "records": {**MONTHLY, "enabled": False}}
        self.sql(self.db, f"INSERT INTO system_settings (setting_key, value) VALUES ('backup.config', '{json.dumps(off)}');")

        self.make().tick()

        self.assertEqual([r["what"] for r in self.status()["runs"]], ["images"])
        self.assertIsNone(self.status()["plans"]["records"]["nextRunAt"])

    def test_a_run_cut_off_by_a_restart_is_reported(self):
        first = self.make()
        first.tick()
        state = first.load_state()
        state["running"] = {"what": "images", "startedAt": "2026-12-29T03:00:00+03:00", "trigger": "SCHEDULED"}
        first.save_state(state)

        self.make().tick()

        self.assertEqual((self.status()["runs"][0]["status"], self.status()["runs"][0]["message"]),
                         ("FAILED", "Interrupted before it finished."))


if __name__ == "__main__":
    unittest.main()
