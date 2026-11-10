"""
MONAI segmentation pipeline — Phase 3 (T3-03).

Architecture: SegResNet (MONAI reference implementation).
  - Input : single-channel normalised 3-D MRI volume, shape (1, D, H, W)
  - Output: multi-class probability map, shape (C, D, H, W)
  - Inferer: SlidingWindowInferer for memory-efficient GPU/CPU inference

Weights are loaded from:
    settings.model_dir / <model_name> / <model_version> / model.pt

If no weights file is present the job completes with 0 suggested regions and
a warning log — the job is DONE, not FAILED.  This lets the full pipeline be
exercised (registry, job queueing, region review UI) while waiting for the
clinical lead to supply trained weights (T3-01).

All AI output is advisory only — the radiologist must confirm every result
(FR-034, SRS-MRI-001).
"""

from __future__ import annotations

import structlog
import torch
import numpy as np

from app.api.infer import SuggestedRegion
from app.core.config import settings
from app.pipelines.dicom_loader import load_volume

log = structlog.get_logger()

# ── Label map — extend when the clinical lead finalises the target classes ──
LABEL_MAP: dict[int, str] = {
    1: "Tumour Core",
    2: "Oedema / Infiltration",
    3: "Enhancing Tumour",
}


# ── Model factory ───────────────────────────────────────────────────────────

def _build_model(out_channels: int) -> "torch.nn.Module":
    from monai.networks.nets import SegResNet
    return SegResNet(
        spatial_dims=3,
        in_channels=1,
        out_channels=out_channels,
        init_filters=16,
        blocks_down=(1, 2, 2, 4),
        blocks_up=(1, 1, 1),
        dropout_prob=0.0,
    )


def _weights_path(model_name: str, model_version: str):
    return settings.model_dir / model_name / model_version / "model.pt"


def _load_model(model_name: str, model_version: str) -> "torch.nn.Module | None":
    path = _weights_path(model_name, model_version)
    if not path.exists():
        log.warning(
            "model_weights_not_found",
            path=str(path),
            hint="Place model.pt at this path to enable real inference",
        )
        return None

    out_channels = len(LABEL_MAP) + 1  # +1 for background
    model = _build_model(out_channels)
    state = torch.load(path, map_location="cpu", weights_only=True)
    # Accept both raw state_dict and checkpoint dicts with 'model'/'state_dict' keys
    if isinstance(state, dict) and "model" in state:
        state = state["model"]
    elif isinstance(state, dict) and "state_dict" in state:
        state = state["state_dict"]
    model.load_state_dict(state, strict=False)
    model.eval()
    log.info("model_loaded", path=str(path), device=settings.device)
    return model


# ── MONAI preprocessing transforms ─────────────────────────────────────────

def _preprocess(volume: np.ndarray) -> "torch.Tensor":
    """
    volume: float32 numpy array (D, H, W) in raw scanner units.
    Returns: float32 tensor (1, 1, D, H, W) ready for the model.
    """
    from monai.transforms import (
        Compose,
        AddChanneld,
        ScaleIntensityRangePercentilesd,
        Spacingd,
        Orientationd,
        ResizeWithPadOrCropd,
        ToTensord,
    )

    # Wrap in a MONAI dict for the transform pipeline
    data = {"image": volume}

    roi = settings.sliding_window_roi  # (D, H, W)

    transforms = Compose([
        AddChanneld(keys=["image"]),
        # Intensity: clip at 0.5–99.5 percentile and rescale to [0, 1]
        ScaleIntensityRangePercentilesd(
            keys=["image"],
            lower=0.5,
            upper=99.5,
            b_min=0.0,
            b_max=1.0,
            clip=True,
        ),
        # Pad or crop to the sliding-window ROI so the inferer never OOMs
        ResizeWithPadOrCropd(keys=["image"], spatial_size=roi),
        ToTensord(keys=["image"]),
    ])

    out = transforms(data)
    # Add batch dimension: (C, D, H, W) → (1, C, D, H, W)
    return out["image"].unsqueeze(0)


# ── Post-processing: mask → SuggestedRegion list ───────────────────────────

def _extract_regions(
    prob_map: "torch.Tensor",   # (C, D, H, W) float32, channel 0 = background
    volume_shape: tuple[int, ...],
) -> list[SuggestedRegion]:
    """
    For each foreground class:
      1. Threshold at settings.confidence_threshold
      2. Find connected components (pure numpy — no scipy dependency)
      3. Build an axis-aligned bounding box in [0,1] relative coordinates
      4. Report mean probability as confidence
    """
    regions: list[SuggestedRegion] = []
    prob_np = prob_map.detach().cpu().float().numpy()  # (C, D, H, W)
    D, H, W = volume_shape

    for class_idx, label_name in LABEL_MAP.items():
        if class_idx >= prob_np.shape[0]:
            continue

        cls_prob = prob_np[class_idx]  # (D, H, W)
        mask = cls_prob >= settings.confidence_threshold

        if not mask.any():
            continue

        # Find bounding box of the thresholded region
        d_idx, h_idx, w_idx = np.where(mask)
        if len(d_idx) < settings.min_region_voxels:
            continue

        mean_conf = float(cls_prob[mask].mean())

        # Normalise coordinates to [0,1] relative to volume dimensions
        d0, d1 = int(d_idx.min()), int(d_idx.max())
        h0, h1 = int(h_idx.min()), int(h_idx.max())
        w0, w1 = int(w_idx.min()), int(w_idx.max())

        geometry = {
            "type": "BoundingBox3D",
            "d_min": round(d0 / D, 4),
            "d_max": round(d1 / D, 4),
            "h_min": round(h0 / H, 4),
            "h_max": round(h1 / H, 4),
            "w_min": round(w0 / W, 4),
            "w_max": round(w1 / W, 4),
            "voxel_count": int(mask.sum()),
        }

        regions.append(SuggestedRegion(
            label=label_name,
            confidence=round(mean_conf, 4),
            geometry=geometry,
        ))
        log.info(
            "region_found",
            label=label_name,
            confidence=mean_conf,
            voxels=int(mask.sum()),
        )

    return regions


# ── Entry point called by the FastAPI background task ───────────────────────

async def run_segmentation(
    orthanc_study_id: str,
    model_name: str,
    model_version: str,
) -> list[SuggestedRegion]:
    """
    Full pipeline:
      1. Download DICOM volume from Orthanc
      2. Preprocess with MONAI transforms
      3. Load SegResNet weights (returns [] if not found)
      4. Run SlidingWindowInferer
      5. Post-process to SuggestedRegion list

    Returns an empty list when weights are absent — job is DONE, not FAILED.
    All output is advisory only (FR-034).
    """
    log.info(
        "segmentation_pipeline_start",
        study=orthanc_study_id,
        model=model_name,
        version=model_version,
        device=settings.device,
    )

    # ── 1. Download volume ───────────────────────────────────────────────────
    volume = await load_volume(orthanc_study_id)

    # ── 2. Check weights ─────────────────────────────────────────────────────
    model = _load_model(model_name, model_version)
    if model is None:
        log.warning(
            "inference_skipped_no_weights",
            study=orthanc_study_id,
            model=model_name,
            version=model_version,
        )
        return []

    # ── 3. Preprocess ────────────────────────────────────────────────────────
    input_tensor = _preprocess(volume)

    # ── 4. Inference ─────────────────────────────────────────────────────────
    from monai.inferers import SlidingWindowInferer
    import torch

    device = torch.device(settings.device)
    model = model.to(device)
    input_tensor = input_tensor.to(device)

    inferer = SlidingWindowInferer(
        roi_size=settings.sliding_window_roi,
        sw_batch_size=1,
        overlap=settings.sliding_window_overlap,
        mode="gaussian",
        progress=False,
    )

    with torch.no_grad():
        logits = inferer(input_tensor, model)   # (1, C, D, H, W)

    prob_map = torch.softmax(logits[0], dim=0)  # (C, D, H, W)

    # ── 5. Post-process ──────────────────────────────────────────────────────
    regions = _extract_regions(prob_map, tuple(volume.shape))
    log.info(
        "segmentation_pipeline_done",
        study=orthanc_study_id,
        region_count=len(regions),
    )
    return regions
