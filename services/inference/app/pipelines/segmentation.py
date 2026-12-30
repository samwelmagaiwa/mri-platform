"""
AI analysis entry point — runs the chosen MONAI model(s) for a study.

Models are named by their clinical function (routing.FUNCTIONS):

    Brain Tumour Segmentation      MR brain    → brats_mri_segmentation
    Lung Nodule Detection          CT chest    → lung_nodule_ct_detection
    Pancreatic Lesion Detection    CT abdomen  → pancreas_ct_dints_segmentation
    Abdominal Organ Volumetry      CT abdomen  → wholeBody_ct_segmentation

The user may pick some of them ("selected"); otherwise every model that fits
the study runs.  Unsupported studies raise UnsupportedStudyError (job FAILED
with the reason).

After inference the findings are drawn back onto the original images and
stored in the study as two new series (see overlay.py): a DICOM SEG for the
viewer and a colour overlay for side-by-side review.  Every finding's geometry
records the series UIDs, its colour and segment number.

All output is advisory only — the radiologist must confirm every result
(FR-034, SRS-MRI-001).
"""

from __future__ import annotations

import asyncio
import shutil
import uuid

import structlog

from app.api.infer import SuggestedRegion
from app.core.config import settings
from app.pipelines import abdomen_ct, brain_mr, bundles, chest_ct, overlay
from app.pipelines.dicom_loader import list_series, series_to_nifti
from app.pipelines.routing import (
    BRAIN_MR,
    FUNCTION_BY_BUNDLE,
    LUNG_NODULE,
    PANCREAS,
    WHOLEBODY,
    UnsupportedStudyError,
    plan_study,
)

log = structlog.get_logger()

RUNNERS = {
    BRAIN_MR: brain_mr.run,
    LUNG_NODULE: chest_ct.run,
    PANCREAS: abdomen_ct.run_pancreas,
    WHOLEBODY: abdomen_ct.run_wholebody,
}


async def run_segmentation(
    orthanc_study_id: str,
    model_name: str,
    model_version: str,
    selected: list[str] | None = None,
) -> list[SuggestedRegion]:
    log.info(
        "analysis_start",
        study=orthanc_study_id,
        registry_model=model_name,
        registry_version=model_version,
        selected=selected or "all",
        device=settings.device,
    )

    series = await list_series(orthanc_study_id)
    plan = plan_study(series, selected)
    log.info("analysis_plan", modality=plan.modality, regions=plan.regions, tasks=plan.describe())

    runnable = {b: s for b, s in plan.tasks.items() if bundles.available(b)}
    for b in set(plan.tasks) - set(runnable):
        log.warning(
            "bundle_not_installed", bundle=b, hint="run scripts/download_bundle.py and rebuild"
        )
    if not runnable:
        names = ", ".join(FUNCTION_BY_BUNDLE[b].name for b in plan.tasks)
        raise UnsupportedStudyError(
            f"The AI model for this study is not installed on the server ({names}). "
            "Ask the ML engineer to run scripts/download_bundle.py."
        )

    work = settings.work_dir / uuid.uuid4().hex
    work.mkdir(parents=True, exist_ok=True)
    try:
        needed = {s.orthanc_id: s for ss in runnable.values() for s in ss}
        files = {sid: await series_to_nifti(s, work) for sid, s in needed.items()}

        loop = asyncio.get_running_loop()
        regions: list[SuggestedRegion] = []
        by_series: dict[str, overlay.SeriesOverlay] = {}
        for bundle_name, bundle_series in runnable.items():
            found, overlays = await loop.run_in_executor(
                None, RUNNERS[bundle_name], bundle_series, files
            )
            offset = len(regions)
            fn = FUNCTION_BY_BUNDLE[bundle_name]
            for r in found:
                r.geometry["ai_function"] = fn.id
                r.geometry["ai_function_name"] = fn.name
            regions.extend(found)
            for ov in overlays:
                for seg in ov.segments:
                    if seg.region_index is not None:
                        seg.region_index += offset
                merged = by_series.setdefault(
                    ov.series_id, overlay.SeriesOverlay(ov.series_id, ov.window)
                )
                merged.window = merged.window or ov.window
                merged.segments.extend(ov.segments)

        if settings.write_overlays and by_series:
            await _write_overlays(by_series, work, regions)
    finally:
        shutil.rmtree(work, ignore_errors=True)  # no patient data left on disk

    log.info("analysis_done", study=orthanc_study_id, findings=len(regions), models=list(runnable))
    return regions


async def _write_overlays(by_series: dict[str, overlay.SeriesOverlay], work, regions) -> None:
    """Build + upload SEG and colour overlay per source series; never fails the job."""
    loop = asyncio.get_running_loop()
    for series_id, ov in by_series.items():
        try:
            blobs, info = await loop.run_in_executor(
                None, overlay.build_series_outputs, work / f"dcm_{series_id}", ov
            )
            if not blobs:
                continue
            await overlay.upload(blobs)
        except Exception as exc:  # noqa: BLE001 — findings are still valid without pictures
            log.warning("overlay_failed", series=series_id, error=str(exc))
            for r in regions:
                r.geometry.setdefault(
                    "overlay_error", "Could not create the coloured overlay images."
                )
            continue
        legend = info["segments"]
        models = {seg.model for seg in ov.segments}
        public = [
            {k: s[k] for k in ("segment_number", "name", "color", "is_lesion")} for s in legend
        ]
        for idx, r in enumerate(regions):
            linked = [s for s in legend if s["region_index"] == idx]
            if not linked and r.geometry.get("model") not in models:
                continue
            r.geometry.update(
                {
                    "seg_series_uid": info["seg_series_uid"],
                    "overlay_series_uid": info["overlay_series_uid"],
                    "source_series_uid": info["source_series_uid"],
                    "legend": public,
                    # Grey-level window the overlay was drawn with, so viewers can show the
                    # original slice the same way: [centre, width], or None (MR percentile window).
                    "overlay_window": list(ov.window) if ov.window else None,
                }
            )
            if linked:
                r.geometry["color"] = linked[0]["color"]
                r.geometry["segment_number"] = linked[0]["segment_number"]
