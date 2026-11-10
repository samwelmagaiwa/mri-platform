#!/usr/bin/env python3
"""
seed_synthetic_data.py — Generate and load synthetic DICOM studies into Orthanc.

Generates 10 synthetic MRI studies using pydicom with no real patient data.
All patient IDs, names, and dates are fabricated.

Usage:
    python scripts/seed_synthetic_data.py [--orthanc-url http://localhost:8042] [--count 10]
"""

import argparse
import io
import json
import random
import string
import sys
from datetime import date, timedelta

try:
    import pydicom
    import requests
    from pydicom.dataset import Dataset, FileDataset
    from pydicom.sequence import Sequence
    from pydicom.uid import generate_uid, ExplicitVRLittleEndian
    import numpy as np
except ImportError:
    print("ERROR: Required packages missing. Run: pip install pydicom requests numpy", file=sys.stderr)
    sys.exit(1)


MODALITIES = ["MR"]
BODY_PARTS = ["BRAIN", "SPINE", "KNEE", "SHOULDER", "ABDOMEN"]
SLICE_COUNT = 20  # slices per series (kept small for synthetic data)


def random_patient_id() -> str:
    return "SYNTH-" + "".join(random.choices(string.digits, k=6))


def random_date(start_days_ago: int = 30) -> str:
    delta = random.randint(0, start_days_ago)
    d = date.today() - timedelta(days=delta)
    return d.strftime("%Y%m%d")


def create_synthetic_slice(
    patient_id: str,
    patient_name: str,
    study_uid: str,
    series_uid: str,
    sop_uid: str,
    instance_number: int,
    body_part: str,
    study_date: str,
) -> bytes:
    """Create a minimal synthetic MRI DICOM slice."""
    file_meta = pydicom.dataset.FileMetaDataset()
    file_meta.MediaStorageSOPClassUID = "1.2.840.10008.5.1.4.1.1.4"  # MR Image Storage
    file_meta.MediaStorageSOPInstanceUID = sop_uid
    file_meta.TransferSyntaxUID = ExplicitVRLittleEndian

    ds = FileDataset(None, {}, file_meta=file_meta, preamble=b"\x00" * 128)
    ds.is_implicit_VR = False
    ds.is_little_endian = True

    # Patient
    ds.PatientName = patient_name
    ds.PatientID = patient_id
    ds.PatientBirthDate = ""
    ds.PatientSex = random.choice(["M", "F", "O"])

    # Study
    ds.StudyInstanceUID = study_uid
    ds.StudyDate = study_date
    ds.StudyTime = "080000.000"
    ds.AccessionNumber = ""
    ds.ReferringPhysicianName = "SYNTHETIC"

    # Series
    ds.SeriesInstanceUID = series_uid
    ds.SeriesNumber = 1
    ds.Modality = "MR"
    ds.BodyPartExamined = body_part
    ds.SeriesDescription = f"Synthetic {body_part} T2"

    # Image
    ds.SOPClassUID = file_meta.MediaStorageSOPClassUID
    ds.SOPInstanceUID = sop_uid
    ds.InstanceNumber = instance_number
    ds.ImageOrientationPatient = [1, 0, 0, 0, 1, 0]
    ds.ImagePositionPatient = [0, 0, float(instance_number)]
    ds.SliceThickness = 5.0
    ds.PixelSpacing = [1.0, 1.0]
    ds.Rows = 64
    ds.Columns = 64
    ds.BitsAllocated = 16
    ds.BitsStored = 16
    ds.HighBit = 15
    ds.PixelRepresentation = 0
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.PixelData = np.random.randint(0, 1000, (64, 64), dtype=np.uint16).tobytes()

    buf = io.BytesIO()
    pydicom.dcmwrite(buf, ds)
    return buf.getvalue()


def send_to_orthanc(dicom_bytes: bytes, orthanc_url: str, auth: tuple) -> str:
    """POST a DICOM file to Orthanc via STOW-RS and return the instance ID."""
    resp = requests.post(
        f"{orthanc_url}/instances",
        data=dicom_bytes,
        headers={"Content-Type": "application/dicom"},
        auth=auth,
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json().get("ID", "")


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed synthetic DICOM studies into Orthanc")
    parser.add_argument("--orthanc-url", default="http://localhost:8042")
    parser.add_argument("--orthanc-user", default="orthanc")
    parser.add_argument("--orthanc-password", default="orthanc")
    parser.add_argument("--count", type=int, default=10)
    args = parser.parse_args()

    auth = (args.orthanc_user, args.orthanc_password)

    print(f"Generating {args.count} synthetic studies → {args.orthanc_url}")

    for i in range(args.count):
        patient_id = random_patient_id()
        patient_name = f"SYNTHETIC^PATIENT^{i+1:03d}"
        study_uid = generate_uid()
        series_uid = generate_uid()
        body_part = random.choice(BODY_PARTS)
        study_date = random_date()

        for slice_num in range(1, SLICE_COUNT + 1):
            sop_uid = generate_uid()
            dicom_bytes = create_synthetic_slice(
                patient_id=patient_id,
                patient_name=patient_name,
                study_uid=study_uid,
                series_uid=series_uid,
                sop_uid=sop_uid,
                instance_number=slice_num,
                body_part=body_part,
                study_date=study_date,
            )
            send_to_orthanc(dicom_bytes, args.orthanc_url, auth)

        print(f"  [{i+1:02d}/{args.count}] Study {study_uid[:20]}... | {body_part} | {patient_id}")

    print(f"\nDone. {args.count} synthetic studies loaded into Orthanc.")
    print("Verify: open https://localhost/dicomweb/studies in a browser (after make up)")


if __name__ == "__main__":
    main()
