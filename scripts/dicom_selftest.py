#!/usr/bin/env python3
"""
DICOM self-test for the platform's PACS — run it from a PC on the scanner network
(acting as a scanner) to prove each DICOM service before a real patient is scanned.

  1. C-ECHO                         — network path and AE titles
  2. Modality Worklist C-FIND       — the scanner can read booked patients
  3. C-STORE                        — a synthetic image built FROM the worklist item
                                      (same patient, accession, StudyInstanceUID), so the
                                      platform should close that worklist entry
  4. Storage Commitment (N-ACTION)  — PACS confirms it holds the image (N-EVENT-REPORT
                                      arrives on a new association to --listen-port)
  5. Study C-FIND                   — expected REFUSED for a scanner (least privilege),
                                      allowed for a PACS/workstation node

The calling AE title + this PC's IP must be registered as a DICOM node first.
Requires: pip install pynetdicom pydicom

Example:
  python dicom_selftest.py --pacs-host 10.0.0.5 --pacs-aet ORTHANC --our-aet SELFTEST \\
      --accession MNH26112000001 --store --commit --expect-find refused
Exit code 0 only if every requested step passed.
"""
from __future__ import annotations

import argparse
import os
import sys
import threading
import time
from datetime import datetime

from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, generate_uid
from pynetdicom import AE, build_role, evt
from pynetdicom.sop_class import (
    CTImageStorage,
    ModalityWorklistInformationFind,
    StorageCommitmentPushModel,
    StudyRootQueryRetrieveInformationModelFind,
    Verification,
)

results: list[tuple[str, bool, str]] = []


def step(name: str, ok: bool, detail: str = "") -> bool:
    results.append((name, ok, detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}{': ' + detail if detail else ''}")
    return ok


def associate(ae: AE, args, contexts):
    for c in contexts:
        ae.add_requested_context(c, ExplicitVRLittleEndian if c is CTImageStorage else None)
    return ae.associate(args.pacs_host, args.pacs_port, ae_title=args.pacs_aet)


def echo(args) -> bool:
    ae = AE(ae_title=args.our_aet)
    ae.add_requested_context(Verification)
    a = ae.associate(args.pacs_host, args.pacs_port, ae_title=args.pacs_aet)
    if not a.is_established:
        return step("C-ECHO", False, "association rejected or no route")
    status = a.send_c_echo()
    a.release()
    return step("C-ECHO", bool(status) and status.Status == 0x0000)


def worklist(args) -> Dataset | None:
    q = Dataset()
    q.PatientName = ""
    q.PatientID = ""
    q.AccessionNumber = args.accession or ""
    q.StudyInstanceUID = ""
    q.PatientBirthDate = ""
    q.PatientSex = ""
    sps = Dataset()
    sps.Modality = args.modality or ""
    sps.ScheduledStationAETitle = ""
    sps.ScheduledProcedureStepStartDate = ""
    sps.ScheduledProcedureStepDescription = ""
    q.ScheduledProcedureStepSequence = [sps]

    ae = AE(ae_title=args.our_aet)
    ae.add_requested_context(ModalityWorklistInformationFind)
    a = ae.associate(args.pacs_host, args.pacs_port, ae_title=args.pacs_aet)
    if not a.is_established:
        step("Worklist C-FIND", False, "association rejected (is worklist allowed for this node?)")
        return None
    items, refused = [], None
    for status, ident in a.send_c_find(q, ModalityWorklistInformationFind):
        if status and status.Status in (0xFF00, 0xFF01) and ident is not None:
            items.append(ident)
        elif status and status.Status not in (0x0000, 0xFF00, 0xFF01):
            refused = f"status 0x{status.Status:04X}"
    a.release()
    if refused:
        step("Worklist C-FIND", False, refused)
        return None
    for it in items:
        print(f"       {it.get('AccessionNumber', '')}  {it.get('PatientID', '')}  {it.get('PatientName', '')}")
    if args.accession and not items:
        step("Worklist C-FIND", False, f"no item with accession {args.accession}")
        return None
    step("Worklist C-FIND", True, f"{len(items)} item(s)")
    return items[0] if items else None


def synthetic_image(item: Dataset | None, args) -> Dataset:
    ds = Dataset()
    ds.file_meta = FileMetaDataset()
    ds.file_meta.MediaStorageSOPClassUID = CTImageStorage
    ds.file_meta.MediaStorageSOPInstanceUID = generate_uid()
    ds.file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
    ds.SOPClassUID = CTImageStorage
    ds.SOPInstanceUID = ds.file_meta.MediaStorageSOPInstanceUID
    ds.SpecificCharacterSet = "ISO_IR 192"
    ds.PatientName = item.PatientName if item else "SELFTEST^PATIENT"
    ds.PatientID = item.PatientID if item else "SELFTEST-001"
    ds.AccessionNumber = item.get("AccessionNumber", "") if item else ""
    ds.StudyInstanceUID = item.StudyInstanceUID if item and "StudyInstanceUID" in item else generate_uid()
    ds.SeriesInstanceUID = generate_uid()
    ds.FrameOfReferenceUID = generate_uid()
    now = datetime.now()
    ds.StudyDate = ds.SeriesDate = now.strftime("%Y%m%d")
    ds.StudyTime = ds.SeriesTime = now.strftime("%H%M%S")
    ds.Modality = "CT"
    ds.StudyDescription = "PACS SELF-TEST (synthetic, not a patient image)"
    ds.SeriesDescription = "SELF-TEST"
    ds.SeriesNumber = 1
    ds.InstanceNumber = 1
    ds.ImageOrientationPatient = [1, 0, 0, 0, 1, 0]
    ds.ImagePositionPatient = [0, 0, 0]
    ds.PixelSpacing = [1, 1]
    ds.SliceThickness = 1
    ds.Rows = ds.Columns = 64
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.BitsAllocated, ds.BitsStored, ds.HighBit, ds.PixelRepresentation = 16, 16, 15, 0
    ds.RescaleIntercept, ds.RescaleSlope = -1024, 1
    ds.PixelData = bytes((i * 7) % 256 for i in range(64 * 64 * 2))
    return ds


def store(ds: Dataset, args) -> bool:
    ae = AE(ae_title=args.our_aet)
    a = associate(ae, args, [CTImageStorage])
    if not a.is_established:
        return step("C-STORE", False, "association rejected (is store allowed for this node?)")
    status = a.send_c_store(ds)
    a.release()
    ok = bool(status) and status.Status == 0x0000
    return step("C-STORE", ok, f"SOP {ds.SOPInstanceUID}" if ok else f"status {status}")


def commit(ds: Dataset, args) -> bool:
    received = threading.Event()
    outcome: dict = {}

    def on_event_report(event):
        info = event.event_information
        outcome["type"] = event.event_type
        outcome["failed"] = len(info.get("FailedSOPSequence", []))
        outcome["ok"] = len(info.get("ReferencedSOPSequence", []))
        received.set()
        return 0x0000, None

    listener = AE(ae_title=args.our_aet)
    listener.add_supported_context(StorageCommitmentPushModel, scu_role=True, scp_role=True)
    server = listener.start_server(("0.0.0.0", args.listen_port), block=False,
                                   evt_handlers=[(evt.EVT_N_EVENT_REPORT, on_event_report)])
    try:
        req = Dataset()
        req.TransactionUID = generate_uid()
        ref = Dataset()
        ref.ReferencedSOPClassUID = ds.SOPClassUID
        ref.ReferencedSOPInstanceUID = ds.SOPInstanceUID
        req.ReferencedSOPSequence = [ref]

        ae = AE(ae_title=args.our_aet)
        ae.add_requested_context(StorageCommitmentPushModel)
        a = ae.associate(args.pacs_host, args.pacs_port, ae_title=args.pacs_aet,
                         ext_neg=[build_role(StorageCommitmentPushModel, scu_role=True, scp_role=True)])
        if not a.is_established:
            return step("Storage Commitment", False, "association rejected")
        status, _ = a.send_n_action(req, 1, StorageCommitmentPushModel, "1.2.840.10008.1.20.1.1")
        a.release()
        if not status or status.Status != 0x0000:
            return step("Storage Commitment", False, f"N-ACTION status {status}")
        if not received.wait(args.commit_timeout):
            return step("Storage Commitment", False,
                        f"no N-EVENT-REPORT within {args.commit_timeout}s on port {args.listen_port} "
                        "(PACS must be able to connect back to this PC's registered host/port)")
        ok = outcome.get("type") == 1 and outcome.get("failed", 0) == 0 and outcome.get("ok", 0) == 1
        return step("Storage Commitment", ok,
                    f"committed={outcome.get('ok')} failed={outcome.get('failed')} (event type {outcome.get('type')})")
    finally:
        server.shutdown()


def study_find(args) -> bool:
    q = Dataset()
    q.QueryRetrieveLevel = "STUDY"
    q.PatientID = ""
    q.StudyInstanceUID = ""
    q.AccessionNumber = args.accession or "*"
    ae = AE(ae_title=args.our_aet)
    ae.add_requested_context(StudyRootQueryRetrieveInformationModelFind)
    a = ae.associate(args.pacs_host, args.pacs_port, ae_title=args.pacs_aet)
    allowed = False
    if a.is_established:
        statuses = [s.Status for s, _ in a.send_c_find(q, StudyRootQueryRetrieveInformationModelFind) if s]
        a.release()
        allowed = bool(statuses) and all(s in (0x0000, 0xFF00, 0xFF01) for s in statuses)
    expected = args.expect_find == "allowed"
    return step("Study C-FIND permission", allowed == expected,
                f"{'allowed' if allowed else 'refused'} (expected {args.expect_find})")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pacs-host", required=True)
    ap.add_argument("--pacs-port", type=int, default=4242)
    ap.add_argument("--pacs-aet", default=os.environ.get("ORTHANC_AET", "ORTHANC"),
                    help="called AE title of the PACS (default: $ORTHANC_AET or ORTHANC)")
    ap.add_argument("--our-aet", required=True, help="AE title registered for this PC")
    ap.add_argument("--listen-port", type=int, default=11112, help="port registered for this PC (commitment reports)")
    ap.add_argument("--accession", help="worklist accession number to use")
    ap.add_argument("--modality", help="worklist modality filter, e.g. MR")
    ap.add_argument("--store", action="store_true", help="send a synthetic image built from the worklist item")
    ap.add_argument("--commit", action="store_true", help="request storage commitment for that image")
    ap.add_argument("--commit-timeout", type=int, default=30)
    ap.add_argument("--expect-find", choices=["allowed", "refused"], help="check study C-FIND permission")
    args = ap.parse_args()

    echo(args)
    item = worklist(args) if (args.accession or args.modality) else None
    if args.store:
        ds = synthetic_image(item, args)
        if store(ds, args) and args.commit:
            time.sleep(1)
            commit(ds, args)
    if args.expect_find:
        study_find(args)

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
