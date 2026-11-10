"""
Download a study's DICOM instances from Orthanc and return a sorted 3-D volume.

Uses Orthanc's REST API (not DICOMweb) for direct, authenticated access from
within the Docker-internal network.  The DICOMweb proxy is JWT-gated for
browser clients; the inference service bypasses it and talks to Orthanc directly.
"""

from __future__ import annotations

import io
from typing import Any

import httpx
import numpy as np
import pydicom
import structlog

from app.core.config import settings

log = structlog.get_logger()

# ── Orthanc REST helpers ────────────────────────────────────────────────────


def _client() -> httpx.AsyncClient:
    auth = (
        httpx.BasicAuth(settings.orthanc_user, settings.orthanc_password)
        if settings.orthanc_user
        else None
    )
    return httpx.AsyncClient(base_url=settings.orthanc_url, auth=auth, timeout=60.0)


async def _get_json(client: httpx.AsyncClient, path: str) -> Any:
    r = await client.get(path)
    r.raise_for_status()
    return r.json()


async def _get_bytes(client: httpx.AsyncClient, path: str) -> bytes:
    r = await client.get(path)
    r.raise_for_status()
    return r.content


# ── Series selection ────────────────────────────────────────────────────────


def _axial_score(series_meta: dict) -> int:
    """Rank series to prefer axial MRI slices for volumetric segmentation."""
    tags = series_meta.get("MainDicomTags", {})
    desc = (tags.get("SeriesDescription", "") or "").upper()
    orientation = (tags.get("ImageOrientationPatient", "") or "").strip()
    score = 0
    # Prefer T1 post-contrast (most informative for tumour boundaries)
    for kw in ("T1", "T1CE", "T1C+", "POST", "GAD", "CONTRAST"):
        if kw in desc:
            score += 3
    for kw in ("T2", "FLAIR"):
        if kw in desc:
            score += 2
    # Standard axial cosine vectors (1,0,0 / 0,1,0)
    if orientation.startswith("1\\0\\0\\0\\1\\0") or orientation.startswith("1,0,0,0,1,0"):
        score += 1
    return score


# ── Main loader ─────────────────────────────────────────────────────────────


async def load_volume(orthanc_study_id: str) -> np.ndarray:
    """
    Download the best-matching series for the study and return a float32 3-D
    numpy array shaped (D, H, W) sorted by slice position (ascending Z).

    Raises RuntimeError if no usable series is found.
    """
    async with _client() as client:
        # List series in the study
        study = await _get_json(client, f"/studies/{orthanc_study_id}")
        series_ids: list[str] = study.get("Series", [])
        if not series_ids:
            raise RuntimeError(f"Study {orthanc_study_id} has no series")

        # Score and pick the best series
        scored: list[tuple[int, str]] = []
        for sid in series_ids:
            meta = await _get_json(client, f"/series/{sid}")
            modality = meta.get("MainDicomTags", {}).get("Modality", "")
            if modality not in ("MR", "CT", ""):
                continue
            scored.append((_axial_score(meta), sid))

        if not scored:
            raise RuntimeError(f"No MR/CT series in study {orthanc_study_id}")

        scored.sort(reverse=True)
        best_series_id = scored[0][1]
        log.info("series_selected", study=orthanc_study_id, series=best_series_id)

        # List instances in the chosen series
        series_meta = await _get_json(client, f"/series/{best_series_id}")
        instance_ids: list[str] = series_meta.get("Instances", [])
        if not instance_ids:
            raise RuntimeError(f"Series {best_series_id} has no instances")

        # Download all instances and sort by SliceLocation / InstanceNumber
        slices: list[tuple[float, np.ndarray]] = []
        for iid in instance_ids:
            raw = await _get_bytes(client, f"/instances/{iid}/file")
            ds = pydicom.dcmread(io.BytesIO(raw), force=True)
            pixels = ds.pixel_array.astype(np.float32)
            # Apply rescale slope/intercept (Hounsfield / signal units)
            slope = float(getattr(ds, "RescaleSlope", 1) or 1)
            intercept = float(getattr(ds, "RescaleIntercept", 0) or 0)
            pixels = pixels * slope + intercept
            # Sort key: SliceLocation preferred, fall back to InstanceNumber
            z = float(getattr(ds, "SliceLocation", None) or getattr(ds, "InstanceNumber", 0))
            slices.append((z, pixels))

    if not slices:
        raise RuntimeError("No pixel data downloaded")

    slices.sort(key=lambda t: t[0])
    volume = np.stack([s[1] for s in slices], axis=0)  # (D, H, W)
    log.info("volume_loaded", shape=list(volume.shape), dtype=str(volume.dtype))
    return volume
