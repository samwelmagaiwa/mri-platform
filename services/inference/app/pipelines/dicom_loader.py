"""
Read a study's series metadata from Orthanc and convert chosen series to NIfTI.

Uses Orthanc's REST API (not DICOMweb) for direct, authenticated access from
within the Docker-internal network.  The DICOMweb proxy is JWT-gated for
browser clients; the inference service talks to Orthanc directly.

Volumes are assembled with SimpleITK/GDCM, which orders slices by their real
position (ImagePositionPatient) and keeps pixel spacing, slice spacing and
orientation.  The result is written as NIfTI so every MONAI bundle can run
its own published preprocessing (LoadImage → Orientation → Spacing …) and
all measurements come out in real millimetres.
"""

from __future__ import annotations

import io
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import structlog

from app.core.config import settings

log = structlog.get_logger()


# ── Series description used by routing ──────────────────────────────────────


@dataclass
class SeriesInfo:
    orthanc_id: str
    modality: str
    series_description: str
    study_description: str
    body_part: str
    num_instances: int
    orientation: str = ""  # ImageOrientationPatient (first instance)
    slice_thickness: float | None = None
    image_type: str = ""  # e.g. ORIGINAL\PRIMARY\AXIAL
    kernel: str = ""  # CT ConvolutionKernel
    contrast_agent: str = ""  # ContrastBolusAgent
    series_uid: str = ""
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def text(self) -> str:
        """All free-text descriptors, upper-cased, for keyword matching."""
        return " ".join(
            [
                self.series_description,
                self.study_description,
                self.body_part,
                self.image_type,
                self.kernel,
                self.contrast_agent,
            ]
        ).upper()

    @property
    def is_axial(self) -> bool:
        parts = [p for p in self.orientation.replace(",", "\\").split("\\") if p.strip()]
        if len(parts) != 6:
            return "AXIAL" in self.image_type.upper()
        try:
            r = [float(x) for x in parts]
        except ValueError:
            return False
        # Slice normal = row × column; axial when it points mostly along z
        nx = r[1] * r[5] - r[2] * r[4]
        ny = r[2] * r[3] - r[0] * r[5]
        nz = r[0] * r[4] - r[1] * r[3]
        return abs(nz) >= max(abs(nx), abs(ny))

    @property
    def is_localizer(self) -> bool:
        t = self.text
        return (
            "LOCALIZER" in t
            or "SCOUT" in t
            or "TOPOGRAM" in t
            or "SURVEY" in t
            or self.num_instances < settings.min_series_slices
        )


# ── Orthanc REST helpers ────────────────────────────────────────────────────


def _client() -> httpx.AsyncClient:
    auth = (
        httpx.BasicAuth(settings.orthanc_user, settings.orthanc_password)
        if settings.orthanc_user
        else None
    )
    return httpx.AsyncClient(base_url=settings.orthanc_url, auth=auth, timeout=300.0)


async def _get_json(client: httpx.AsyncClient, path: str) -> Any:
    r = await client.get(path)
    r.raise_for_status()
    return r.json()


def _float(v: Any) -> float | None:
    try:
        return float(str(v).split("\\")[0])
    except (TypeError, ValueError):
        return None


async def list_series(orthanc_study_id: str) -> list[SeriesInfo]:
    """Describe every series in the study (one REST call per series + one per first instance)."""
    async with _client() as client:
        study = await _get_json(client, f"/studies/{orthanc_study_id}")
        study_tags = study.get("MainDicomTags", {})
        study_desc = study_tags.get("StudyDescription", "") or ""
        out: list[SeriesInfo] = []
        for sid in study.get("Series", []):
            meta = await _get_json(client, f"/series/{sid}")
            tags = meta.get("MainDicomTags", {})
            instances = meta.get("Instances", [])
            first: dict[str, Any] = {}
            if instances:
                try:
                    first = await _get_json(client, f"/instances/{instances[0]}/simplified-tags")
                except httpx.HTTPError:
                    first = {}
            out.append(
                SeriesInfo(
                    orthanc_id=sid,
                    modality=(tags.get("Modality") or first.get("Modality") or "").upper(),
                    series_description=tags.get("SeriesDescription", "")
                    or first.get("SeriesDescription", "")
                    or "",
                    study_description=study_desc or first.get("StudyDescription", "") or "",
                    body_part=(tags.get("BodyPartExamined") or first.get("BodyPartExamined") or ""),
                    num_instances=len(instances),
                    orientation=first.get("ImageOrientationPatient", "")
                    or tags.get("ImageOrientationPatient", "")
                    or "",
                    slice_thickness=_float(first.get("SliceThickness")),
                    image_type=first.get("ImageType", "") or "",
                    kernel=first.get("ConvolutionKernel", "") or "",
                    contrast_agent=first.get("ContrastBolusAgent", "") or "",
                    series_uid=tags.get("SeriesInstanceUID", "") or "",
                )
            )
    log.info("study_series_listed", study=orthanc_study_id, series=len(out))
    return out


async def series_to_nifti(series: SeriesInfo, work_dir: Path) -> Path:
    """
    Download one series as a ZIP archive from Orthanc, assemble the 3-D volume
    with SimpleITK (geometry-aware slice ordering) and write it as NIfTI.
    """

    dicom_dir = work_dir / f"dcm_{series.orthanc_id}"
    dicom_dir.mkdir(parents=True, exist_ok=True)

    async with _client() as client:
        r = await client.get(f"/series/{series.orthanc_id}/archive")
        r.raise_for_status()
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            for i, name in enumerate(n for n in zf.namelist() if not n.endswith("/")):
                (dicom_dir / f"{i:05d}.dcm").write_bytes(zf.read(name))

    out = work_dir / f"{series.orthanc_id}.nii.gz"
    image = assemble_volume(
        dicom_dir, out, clamp_min=CT_AIR_HU if series.modality == "CT" else None
    )
    log.info(
        "series_converted",
        series=series.orthanc_id,
        size=list(image.GetSize()),
        spacing=[round(v, 3) for v in image.GetSpacing()],
    )
    return out


# Scanners pad the area outside the reconstruction circle with values far below
# air (often -3024 or -2048 HU). Bundles that normalise by the volume's own
# min/max (e.g. wholeBody_ct_segmentation) then squash all soft tissue into a
# narrow band and segment almost nothing, so CT is clamped to air first.
CT_AIR_HU = -1024.0


def assemble_volume(dicom_dir: Path, out: Path, clamp_min: float | None = None):
    """
    Read a folder of DICOM slices (any file order) into one volume and save NIfTI.
    ``clamp_min`` raises every voxel below it to that value (CT padding → air).
    """
    import SimpleITK as sitk

    reader = sitk.ImageSeriesReader()
    uids = reader.GetGDCMSeriesIDs(str(dicom_dir)) or []
    if not uids:
        raise RuntimeError(f"{dicom_dir.name}: no readable image slices")
    # A series can hold several stacks (e.g. two orientations) — keep the largest
    files = max((reader.GetGDCMSeriesFileNames(str(dicom_dir), u) for u in uids), key=len)
    reader.SetFileNames(files)
    image = reader.Execute()
    if image.GetDimension() != 3 or image.GetSize()[2] < 2:
        raise RuntimeError(f"{dicom_dir.name} is not a 3-D volume")

    if clamp_min is not None:
        image = sitk.Maximum(sitk.Cast(image, sitk.sitkFloat32), float(clamp_min))
    sitk.WriteImage(image, str(out))
    return image
