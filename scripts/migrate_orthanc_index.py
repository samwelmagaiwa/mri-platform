#!/usr/bin/env python3
"""
Copy everything from one Orthanc to another through the REST API — used to move the
Orthanc index from SQLite to PostgreSQL (docs/runbook.md, "Orthanc index on PostgreSQL").

  * DICOM nodes (modalities) and peers are copied first.
  * Every instance is downloaded from the source and uploaded to the target. Orthanc
    IDs are hashes of the DICOM UIDs, so an instance already on the target is skipped:
    the script can be stopped and re-run safely.
  * At the end the patient/study/series/instance counts must match exactly; any
    difference (or any failed instance) gives exit code 1.

Standard library only. Credentials come from the environment, never the command line:

  ORTHANC_USERNAME / ORTHANC_PASSWORD   (same login on both servers)

Usage:
  python scripts/migrate_orthanc_index.py --source http://127.0.0.1:8043 --target http://127.0.0.1:8042
"""
from __future__ import annotations

import argparse
import concurrent.futures
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request


class Orthanc:
    def __init__(self, base: str, user: str, password: str) -> None:
        self.base = base.rstrip("/")
        token = base64.b64encode(f"{user}:{password}".encode()).decode()
        self.headers = {"Authorization": f"Basic {token}"}

    def _request(self, method: str, path: str, body: bytes | None = None,
                 content_type: str | None = None, timeout: int = 120) -> bytes:
        headers = dict(self.headers)
        if content_type:
            headers["Content-Type"] = content_type
        req = urllib.request.Request(self.base + path, data=body, method=method, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()

    def get_json(self, path: str):
        return json.loads(self._request("GET", path))

    def exists(self, path: str) -> bool:
        try:
            self._request("GET", path)
            return True
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return False
            raise

    def put_json(self, path: str, payload) -> None:
        self._request("PUT", path, json.dumps(payload).encode(), "application/json")

    def get_file(self, instance_id: str) -> bytes:
        return self._request("GET", f"/instances/{instance_id}/file", timeout=300)

    def post_dicom(self, data: bytes) -> dict:
        return json.loads(self._request("POST", "/instances", data, "application/dicom", timeout=300))

    def stats(self) -> dict:
        s = self.get_json("/statistics")
        return {k: s[k] for k in ("CountPatients", "CountStudies", "CountSeries", "CountInstances")}


def copy_nodes(src: Orthanc, dst: Orthanc) -> None:
    for kind in ("modalities", "peers"):
        try:
            items = src.get_json(f"/{kind}?expand")
        except urllib.error.HTTPError:
            items = {}
        for name, cfg in items.items():
            dst.put_json(f"/{kind}/{name}", cfg)
        print(f"  {kind}: {len(items)} copied")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", required=True, help="old Orthanc REST URL")
    ap.add_argument("--target", required=True, help="new Orthanc REST URL")
    ap.add_argument("--workers", type=int, default=4, help="parallel transfers (default 4)")
    args = ap.parse_args()

    user = os.environ.get("ORTHANC_USERNAME", "orthanc")
    password = os.environ.get("ORTHANC_PASSWORD")
    if not password:
        print("ORTHANC_PASSWORD must be set in the environment", file=sys.stderr)
        return 2
    src, dst = Orthanc(args.source, user, password), Orthanc(args.target, user, password)

    before = src.stats()
    print(f"Source: {before}")
    print("Copying DICOM nodes...")
    copy_nodes(src, dst)

    instances = src.get_json("/instances")
    total, copied, skipped, failed = len(instances), 0, 0, []
    started = time.time()
    print(f"Copying {total} instances with {args.workers} workers...")

    def transfer(iid: str) -> str:
        if dst.exists(f"/instances/{iid}"):
            return "skipped"
        result = dst.post_dicom(src.get_file(iid))
        if result.get("ID") != iid:
            raise RuntimeError(f"target stored it as {result.get('ID')}")
        return "copied"

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = {pool.submit(transfer, iid): iid for iid in instances}
        for i, fut in enumerate(concurrent.futures.as_completed(futures), 1):
            try:
                if fut.result() == "copied":
                    copied += 1
                else:
                    skipped += 1
            except Exception as exc:  # noqa: BLE001 — record and continue, report at the end
                failed.append((futures[fut], str(exc)))
            if i % 200 == 0 or i == total:
                rate = i / max(time.time() - started, 1e-6)
                print(f"  {i}/{total}  copied={copied} skipped={skipped} failed={len(failed)}  ({rate:.0f}/s)")

    after = dst.stats()
    print(f"Target: {after}")
    for iid, err in failed[:20]:
        print(f"  FAILED {iid}: {err}", file=sys.stderr)
    if failed or after != before:
        print("MIGRATION INCOMPLETE — do not remove the source volume.", file=sys.stderr)
        return 1
    print("Migration verified: counts match and no instance failed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
