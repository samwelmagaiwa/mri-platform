#!/usr/bin/env python3
"""
dicom_send.py — Send DICOM files to Orthanc for testing.

Usage:
    python scripts/dicom_send.py <path>              # send file or directory
    python scripts/dicom_send.py <path> --dry-run    # list files without sending
"""

import argparse
import sys
from pathlib import Path

try:
    import requests
except ImportError:
    print("ERROR: requests is required. Run: pip install requests", file=sys.stderr)
    sys.exit(1)


def send_file(path: Path, orthanc_url: str, auth: tuple) -> bool:
    with open(path, "rb") as f:
        data = f.read()
    try:
        resp = requests.post(
            f"{orthanc_url}/instances",
            data=data,
            headers={"Content-Type": "application/dicom"},
            auth=auth,
            timeout=30,
        )
        resp.raise_for_status()
        instance_id = resp.json().get("ID", "?")
        print(f"  OK  {path.name} → {instance_id}")
        return True
    except requests.HTTPError as e:
        print(f"  FAIL {path.name}: {e}", file=sys.stderr)
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description="Send DICOM files to Orthanc")
    parser.add_argument("path", help=".dcm file or directory")
    parser.add_argument("--orthanc-url", default="http://localhost:8042")
    parser.add_argument("--orthanc-user", default="orthanc")
    parser.add_argument("--orthanc-password", default="orthanc")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    path = Path(args.path)
    files = list(path.rglob("*.dcm")) if path.is_dir() else [path]

    if not files:
        print("No .dcm files found.")
        sys.exit(1)

    print(f"Found {len(files)} DICOM file(s)")
    if args.dry_run:
        for f in files:
            print(f"  {f}")
        return

    auth = (args.orthanc_user, args.orthanc_password)
    success = sum(1 for f in files if send_file(f, args.orthanc_url, auth))
    print(f"\n{success}/{len(files)} files sent successfully.")


if __name__ == "__main__":
    main()
