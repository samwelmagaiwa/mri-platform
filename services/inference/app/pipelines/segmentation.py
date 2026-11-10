"""
MONAI segmentation pipeline — stub for Phase 3 (T3-03).

Replace with a real MONAI model in Phase 3 once the clinical lead
has selected the model and scope (T3-01).
"""

from __future__ import annotations

import structlog

from app.api.infer import SuggestedRegion
from app.core.config import settings

log = structlog.get_logger()


async def run_segmentation(
    orthanc_study_id: str,
    model_name: str,
    model_version: str,
) -> list[SuggestedRegion]:
    """
    Run MONAI segmentation on a study from Orthanc.

    Returns a list of suggested regions to be reviewed by the radiologist.
    All AI output is advisory — the radiologist must confirm every result (FR-034).
    """
    log.info(
        "segmentation_pipeline_invoked",
        study=orthanc_study_id,
        model=model_name,
        version=model_version,
        device=settings.device,
    )

    # Phase 3 TODO: replace stub with actual MONAI inference
    # Steps:
    #   1. Download series from Orthanc via DICOMweb WADO-RS
    #   2. Preprocess: convert to NIfTI, normalise, resample
    #   3. Load model weights from settings.model_dir / model_name / model_version
    #   4. Run MONAI SlidingWindowInferer or similar
    #   5. Post-process: extract contours, compute confidence scores
    #   6. Return SuggestedRegion list

    raise NotImplementedError(
        "Segmentation pipeline is a stub. Implement in Phase 3 (T3-03)."
    )
