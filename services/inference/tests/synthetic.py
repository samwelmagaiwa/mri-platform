"""Synthetic DICOM series for tests — no patient data."""

from __future__ import annotations

import random
from pathlib import Path

import numpy as np
from pydicom.dataset import FileDataset, FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian, generate_uid


def write_series(
    out_dir: Path,
    volume_zyx: np.ndarray,
    spacing_xy: float,
    slice_mm: float,
    modality: str = "CT",
    description: str = "AXIAL SOFT",
    shuffle: bool = True,
    rescale_intercept: float = -1024.0,
) -> None:
    """
    Write an axial DICOM series.  volume_zyx[k, r, c]: slice k (inferior→superior),
    row r (anterior→posterior), column c (patient RIGHT→LEFT, i.e. +x in LPS).
    Files are written in random order to prove slices are sorted by position.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    series_uid, study_uid, frame_uid = generate_uid(), generate_uid(), generate_uid()
    nz, ny, nx = volume_zyx.shape
    order = list(range(nz))
    if shuffle:
        random.Random(1).shuffle(order)
    for file_no, k in enumerate(order):
        meta = FileMetaDataset()
        meta.MediaStorageSOPClassUID = (
            "1.2.840.10008.5.1.4.1.1.2" if modality == "CT" else "1.2.840.10008.5.1.4.1.1.4"
        )
        meta.MediaStorageSOPInstanceUID = generate_uid()
        meta.TransferSyntaxUID = ExplicitVRLittleEndian
        ds = FileDataset(
            str(out_dir / f"{file_no:04d}.dcm"), {}, file_meta=meta, preamble=b"\0" * 128
        )
        ds.SOPClassUID = meta.MediaStorageSOPClassUID
        ds.SOPInstanceUID = meta.MediaStorageSOPInstanceUID
        ds.Modality = modality
        ds.SeriesInstanceUID, ds.StudyInstanceUID, ds.FrameOfReferenceUID = (
            series_uid,
            study_uid,
            frame_uid,
        )
        ds.SeriesDescription = description
        ds.PatientName, ds.PatientID = "TEST^SYNTHETIC", "TEST001"
        ds.InstanceNumber = k + 1
        ds.ImageOrientationPatient = [1, 0, 0, 0, 1, 0]
        ds.ImagePositionPatient = [
            -(nx - 1) * spacing_xy / 2,
            -(ny - 1) * spacing_xy / 2,
            k * slice_mm,
        ]
        ds.PixelSpacing = [spacing_xy, spacing_xy]
        ds.SliceThickness = slice_mm
        ds.Rows, ds.Columns = ny, nx
        ds.SamplesPerPixel, ds.PhotometricInterpretation = 1, "MONOCHROME2"
        ds.BitsAllocated, ds.BitsStored, ds.HighBit, ds.PixelRepresentation = 16, 16, 15, 0
        ds.RescaleIntercept, ds.RescaleSlope = rescale_intercept, 1
        stored = np.clip(volume_zyx[k] - rescale_intercept, 0, 65535).astype(np.uint16)
        ds.PixelData = stored.tobytes()
        ds.save_as(out_dir / f"{file_no:04d}.dcm", enforce_file_format=True)


def body_phantom(
    nz: int,
    ny: int,
    nx: int,
    lesion_centre_zyx: tuple[int, int, int],
    lesion_radius_vox: float,
    body_hu: float = 40.0,
    lesion_hu: float = 120.0,
    air_hu: float = -1000.0,
) -> np.ndarray:
    """Elliptical 'body' (soft tissue) in air with one spherical bright lesion."""
    z, y, x = np.mgrid[0:nz, 0:ny, 0:nx]
    vol = np.full((nz, ny, nx), air_hu, dtype=np.float32)
    body = ((y - ny / 2) / (ny * 0.42)) ** 2 + ((x - nx / 2) / (nx * 0.45)) ** 2 <= 1
    vol[body] = body_hu
    cz, cy, cx = lesion_centre_zyx
    lesion = (z - cz) ** 2 + (y - cy) ** 2 + (x - cx) ** 2 <= lesion_radius_vox**2
    vol[lesion] = lesion_hu
    return vol
