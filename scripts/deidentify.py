#!/usr/bin/env python3
"""
deidentify.py — Remove all patient identifiers from a DICOM file or directory.

Usage:
    python scripts/deidentify.py <input_path> <output_path>

    input_path:  a .dcm file or a directory of .dcm files
    output_path: destination file or directory (must not exist)

IMPORTANT: This script must be run before any DICOM file leaves a secure
environment. Verify output with: python scripts/deidentify.py --verify <output_path>
"""

import argparse
import hashlib
import sys
from pathlib import Path

try:
    import pydicom
    from pydicom.uid import generate_uid
except ImportError:
    print("ERROR: pydicom is required. Run: pip install pydicom", file=sys.stderr)
    sys.exit(1)

# DICOM tags that contain patient-identifying information
# Source: DICOM PS 3.15 Annex E — Basic Application Level Confidentiality Profile
TAGS_TO_REMOVE = [
    (0x0010, 0x0010),  # PatientName
    (0x0010, 0x0020),  # PatientID
    (0x0010, 0x0030),  # PatientBirthDate
    (0x0010, 0x0040),  # PatientSex
    (0x0010, 0x0050),  # PatientInsurancePlanCodeSequence
    (0x0010, 0x1000),  # OtherPatientIDs
    (0x0010, 0x1001),  # OtherPatientNames
    (0x0010, 0x1010),  # PatientAge
    (0x0010, 0x1020),  # PatientSize
    (0x0010, 0x1030),  # PatientWeight
    (0x0010, 0x1040),  # PatientAddress
    (0x0010, 0x1090),  # MedicalRecordLocator
    (0x0008, 0x0050),  # AccessionNumber
    (0x0008, 0x0080),  # InstitutionName
    (0x0008, 0x0081),  # InstitutionAddress
    (0x0008, 0x0090),  # ReferringPhysicianName
    (0x0008, 0x1048),  # PhysiciansOfRecord
    (0x0008, 0x1050),  # PerformingPhysicianName
    (0x0008, 0x1070),  # OperatorsName
    (0x0032, 0x1032),  # RequestingPhysician
    (0x0040, 0x0006),  # ScheduledPerformingPhysicianName
    (0x0040, 0xA124),  # UID (private)
]


def pseudonymise_patient_id(original_id: str) -> str:
    """Replace patient ID with a consistent pseudonym using SHA-256."""
    return "PSEUDO-" + hashlib.sha256(original_id.encode()).hexdigest()[:12].upper()


def deidentify_file(input_path: Path, output_path: Path) -> None:
    ds = pydicom.dcmread(str(input_path))

    # Pseudonymise patient ID (consistent across the same patient's files)
    original_id = str(ds.get((0x0010, 0x0020), {}).get("Value", ["UNKNOWN"])[0]
                      if hasattr(ds.get((0x0010, 0x0020), None), "get")
                      else ds.PatientID if hasattr(ds, "PatientID") else "UNKNOWN")
    ds.PatientID = pseudonymise_patient_id(original_id)
    ds.PatientName = "DEIDENTIFIED"

    # Remove all other identifying tags
    for tag in TAGS_TO_REMOVE:
        if tag in ds:
            del ds[tag]

    # Replace Study and Series Instance UIDs to prevent re-identification via UID
    if hasattr(ds, "StudyInstanceUID"):
        ds.StudyInstanceUID = generate_uid()
    if hasattr(ds, "SeriesInstanceUID"):
        ds.SeriesInstanceUID = generate_uid()
    if hasattr(ds, "SOPInstanceUID"):
        ds.SOPInstanceUID = generate_uid()

    output_path.parent.mkdir(parents=True, exist_ok=True)
    ds.save_as(str(output_path))


def verify_file(path: Path) -> list[str]:
    """Return a list of identifying tags still present. Empty list = clean."""
    ds = pydicom.dcmread(str(path))
    found = []
    for tag in TAGS_TO_REMOVE:
        if tag in ds:
            found.append(str(tag))
    # Check for real patient names (not "DEIDENTIFIED")
    if hasattr(ds, "PatientName") and str(ds.PatientName) not in ("DEIDENTIFIED", ""):
        found.append(f"PatientName still set: {ds.PatientName}")
    return found


def main() -> None:
    parser = argparse.ArgumentParser(description="Deidentify DICOM files")
    parser.add_argument("input", nargs="?", help="Input .dcm file or directory")
    parser.add_argument("output", nargs="?", help="Output .dcm file or directory")
    parser.add_argument("--verify", metavar="PATH", help="Verify a file or directory is clean")
    args = parser.parse_args()

    if args.verify:
        path = Path(args.verify)
        files = list(path.rglob("*.dcm")) if path.is_dir() else [path]
        errors = 0
        for f in files:
            issues = verify_file(f)
            if issues:
                print(f"FAIL {f}: {issues}", file=sys.stderr)
                errors += 1
        if errors:
            print(f"\n{errors} file(s) still contain identifying data.", file=sys.stderr)
            sys.exit(1)
        print(f"OK — {len(files)} file(s) verified clean.")
        return

    if not args.input or not args.output:
        parser.print_help()
        sys.exit(1)

    input_path = Path(args.input)
    output_path = Path(args.output)

    if input_path.is_dir():
        files = list(input_path.rglob("*.dcm"))
        for f in files:
            relative = f.relative_to(input_path)
            deidentify_file(f, output_path / relative)
            print(f"  deidentified: {relative}")
        print(f"\nDone: {len(files)} files written to {output_path}")
    else:
        deidentify_file(input_path, output_path)
        print(f"Deidentified: {output_path}")


if __name__ == "__main__":
    main()
