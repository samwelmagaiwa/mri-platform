"""
MONAI segmentation pipeline — Phase 3 (T3-03).

Architecture: brats_mri_segmentation bundle from MONAI Model Zoo.
  - Model   : SegResNet, 4-channel input (T1 / T1ce / T2 / FLAIR)
  - Output  : 3-class sigmoid segmentation (TC, WT, ET)
  - Inferer : SlidingWindowInferer

Single-modality adaptation:
  When only one MRI series is available the best series is loaded and
  replicated across all 4 input channels.  This is a known approximation;
  results are advisory only and require radiologist confirmation (FR-034).

Bundle is baked into the Docker image at /app/bundles during build (see
Dockerfile).  If the bundle is absent for any reason the job completes with
0 regions and a warning — it is DONE, not FAILED.

All AI output is advisory only — the radiologist must confirm every result
(FR-034, SRS-MRI-001).
"""

from __future__ import annotations

from pathlib import Path
from typing import Optional

import numpy as np
import structlog
import torch

from app.api.infer import SuggestedRegion
from app.core.config import settings
from app.pipelines.dicom_loader import load_volume

log = structlog.get_logger()

# ── Bundle identity ─────────────────────────────────────────────────────────
# The bundle was renamed from brain_tumor_mri_segmentation to brats_mri_segmentation
# in the MONAI Model Zoo (confirmed in model_info.json, tag dev).
BUNDLE_NAME = "brats_mri_segmentation"

# Maps our DB model names → MONAI Model Zoo bundle names
BUNDLE_REGISTRY: dict[str, str] = {
    "brain-tumour-seg": BUNDLE_NAME,
    "brats_mri_segmentation": BUNDLE_NAME,
    "brain_tumor_mri_segmentation": BUNDLE_NAME,  # legacy alias
}

# ── BraTS output class labels ─────────────────────────────────────────────
# brain_tumor_mri_segmentation bundle outputs 3 sigmoid channels:
#   0 → Tumour Core (TC)
#   1 → Whole Tumour (WT)   [includes TC]
#   2 → Enhancing Tumour (ET)
LABEL_MAP: dict[int, str] = {
    0: "Tumour Core",
    1: "Whole Tumour",
    2: "Enhancing Tumour",
}


# ── Bundle loading ───────────────────────────────────────────────────────────

def _bundle_weights_path(bundle_dir: Path) -> Path:
    return bundle_dir / BUNDLE_NAME / "models" / "model.pt"


def _bundle_config_path(bundle_dir: Path) -> Path:
    return bundle_dir / BUNDLE_NAME / "configs" / "inference.json"


def _load_bundle_model(bundle_dir: Path) -> Optional[torch.nn.Module]:
    """
    Load the SegResNet from the MONAI Model Zoo bundle baked into the image.
    Returns None (with a warning) if the bundle is absent.
    """
    weights_path = _bundle_weights_path(bundle_dir)
    if not weights_path.exists():
        log.warning(
            "bundle_weights_not_found",
            path=str(weights_path),
            hint="Rebuild the Docker image — bundle is downloaded at build time",
        )
        return None

    # Prefer the bundle's own config to get the exact architecture
    config_path = _bundle_config_path(bundle_dir)
    if config_path.exists():
        try:
            from monai.bundle import ConfigParser
            parser = ConfigParser()
            parser.read_config(str(config_path))
            model = parser.get_parsed_content("network_def")
            log.debug("bundle_model_from_config", config=str(config_path))
        except Exception as exc:
            log.warning("bundle_config_parse_failed", error=str(exc), fallback="hardcoded SegResNet")
            model = _build_brats_model()
    else:
        model = _build_brats_model()

    state = torch.load(weights_path, map_location="cpu", weights_only=True)
    # Handle the various checkpoint dict formats used by MONAI bundles
    for key in ("network_weights", "state_dict", "model"):
        if isinstance(state, dict) and key in state:
            state = state[key]
            break

    model.load_state_dict(state, strict=False)
    model.eval()
    log.info("bundle_model_loaded", bundle=BUNDLE_NAME, path=str(weights_path))
    return model


def _build_brats_model() -> torch.nn.Module:
    """Fallback: SegResNet matching the brats_mri_segmentation bundle architecture."""
    from monai.networks.nets import SegResNet
    return SegResNet(
        spatial_dims=3,
        in_channels=4,
        out_channels=3,
        init_filters=16,
        blocks_down=(1, 2, 2, 4),
        blocks_up=(1, 1, 1),
        dropout_prob=0.2,
    )


# ── Preprocessing ────────────────────────────────────────────────────────────

def _preprocess_brats(volume: np.ndarray) -> torch.Tensor:
    """
    volume: float32 numpy array (D, H, W) in raw scanner units.
    Returns: float32 tensor (1, 4, D, H, W) ready for the BraTS SegResNet.

    The bundle expects 4 MRI modalities.  With a single series available
    we replicate it 4× and apply z-score normalisation per channel over
    non-zero voxels (the BraTS standard preprocessing).
    """
    from monai.transforms import (
        Compose,
        EnsureChannelFirstd,
        NormalizeIntensityd,
        ResizeWithPadOrCropd,
        ToTensord,
    )

    roi = settings.sliding_window_roi  # e.g. (240, 240, 160)
    data = {"image": volume}

    transforms = Compose([
        # (D, H, W) → (1, D, H, W)
        EnsureChannelFirstd(keys=["image"], channel_dim="no_channel"),
        # z-score over non-zero voxels — BraTS standard
        NormalizeIntensityd(keys=["image"], nonzero=True, channel_wise=True),
        # Pad / crop to match the sliding window ROI
        ResizeWithPadOrCropd(keys=["image"], spatial_size=roi),
        ToTensord(keys=["image"]),
    ])

    out = transforms(data)
    single = out["image"]          # (1, D, H, W)
    # Replicate to 4 channels → (4, D, H, W) → batch → (1, 4, D, H, W)
    return single.repeat(4, 1, 1, 1).unsqueeze(0)


# ── Post-processing: mask → SuggestedRegion list ────────────────────────────

def _extract_regions(
    prob_map: torch.Tensor,       # (C, D, H, W) float32  [0, 1] per sigmoid channel
    volume_shape: tuple[int, ...],
) -> list[SuggestedRegion]:
    """
    For each BraTS class channel:
      1. Threshold at settings.confidence_threshold
      2. Find the axis-aligned bounding box of the thresholded region
      3. Convert coordinates to [0, 1] relative to volume dimensions
      4. Report mean sigmoid probability as confidence
    """
    regions: list[SuggestedRegion] = []
    prob_np = prob_map.detach().cpu().float().numpy()   # (C, D, H, W)
    D, H, W = volume_shape

    for class_idx, label_name in LABEL_MAP.items():
        if class_idx >= prob_np.shape[0]:
            continue

        cls_prob = prob_np[class_idx]                  # (D, H, W)
        mask = cls_prob >= settings.confidence_threshold

        if not mask.any():
            continue

        d_idx, h_idx, w_idx = np.where(mask)
        if len(d_idx) < settings.min_region_voxels:
            continue

        mean_conf = float(cls_prob[mask].mean())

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


# ── CPU-bound inference (runs in thread pool) ────────────────────────────────

def _run_inference_sync(
    volume: np.ndarray,
    model_name: str,
    model_version: str,
) -> list[SuggestedRegion]:
    """All CPU/GPU-bound work in a single sync function for thread-pool execution."""
    bundle_name = BUNDLE_REGISTRY.get(model_name)

    # ── 1. Load model ────────────────────────────────────────────────────────
    if bundle_name:
        model = _load_bundle_model(settings.bundle_dir)
    else:
        # Fallback: custom weights at model_dir/name/version/model.pt
        custom_path = settings.model_dir / model_name / model_version / "model.pt"
        if not custom_path.exists():
            log.warning("custom_weights_not_found", path=str(custom_path))
            return []
        model = _build_brats_model()
        state = torch.load(custom_path, map_location="cpu", weights_only=True)
        for key in ("state_dict", "model", "network_weights"):
            if isinstance(state, dict) and key in state:
                state = state[key]
                break
        model.load_state_dict(state, strict=False)
        model.eval()

    if model is None:
        return []

    # ── 2. Preprocess ────────────────────────────────────────────────────────
    if bundle_name:
        input_tensor = _preprocess_brats(volume)
    else:
        input_tensor = _preprocess_brats(volume)   # same path for now

    # ── 3. Inference ─────────────────────────────────────────────────────────
    from monai.inferers import SlidingWindowInferer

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

    # BraTS model uses sigmoid per channel (overlapping classes)
    prob_map = torch.sigmoid(logits[0])          # (C, D, H, W)

    # ── 4. Post-process ──────────────────────────────────────────────────────
    return _extract_regions(prob_map, tuple(volume.shape))


# ── Async entry point called by the FastAPI background task ─────────────────

async def run_segmentation(
    orthanc_study_id: str,
    model_name: str,
    model_version: str,
) -> list[SuggestedRegion]:
    """
    Full pipeline:
      1. Download DICOM volume from Orthanc (async)
      2. Run MONAI bundle inference in a thread pool (non-blocking)
      3. Return suggested regions

    Returns [] when the bundle is absent — job is DONE, not FAILED.
    All output is advisory only (FR-034).
    """
    import asyncio

    log.info(
        "segmentation_pipeline_start",
        study=orthanc_study_id,
        model=model_name,
        version=model_version,
        device=settings.device,
        bundle=BUNDLE_REGISTRY.get(model_name, "custom"),
    )

    # ── 1. Download volume (async I/O) ───────────────────────────────────────
    volume = await load_volume(orthanc_study_id)

    # ── 2. Early exit if bundle is missing ──────────────────────────────────
    bundle_name = BUNDLE_REGISTRY.get(model_name)
    if bundle_name and not _bundle_weights_path(settings.bundle_dir).exists():
        log.warning(
            "inference_skipped_no_bundle",
            bundle=bundle_name,
            hint="Rebuild Docker image to download bundle",
        )
        return []

    # ── 3. CPU-bound inference in thread pool ────────────────────────────────
    loop = asyncio.get_event_loop()
    regions = await loop.run_in_executor(
        None, _run_inference_sync, volume, model_name, model_version
    )

    log.info(
        "segmentation_pipeline_done",
        study=orthanc_study_id,
        region_count=len(regions),
    )
    return regions
