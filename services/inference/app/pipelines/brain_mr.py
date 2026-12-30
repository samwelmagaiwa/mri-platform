"""
Brain MRI tumour segmentation — MONAI brats_mri_segmentation (SegResNet).

The model was trained on BraTS data: four co-registered sequences in the
order T1c, T1, T2, FLAIR, resampled to 1 mm isotropic, RAS orientation.

What this pipeline does
  1. Uses the study's real T1c / T1 / T2 / FLAIR series where they exist.
     A missing sequence is filled with the closest available one and the
     substitution is recorded in every finding (``channels_substituted``).
  2. Reorients to RAS and resamples to 1 mm; every sequence is resampled onto
     the first one's grid (scanner coordinates, no registration).
  3. Runs the bundle's network with the bundle's sliding-window size.
  4. Reports each connected lesion (whole-tumour extent) with its volume,
     size in mm, side, and the tumour-core / enhancing volumes inside it.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import structlog
import torch

from app.api.infer import SuggestedRegion
from app.core.config import settings
from app.pipelines import bundles, measure
from app.pipelines.dicom_loader import SeriesInfo
from app.pipelines.overlay import COLORS, SNOMED, Segment, SeriesOverlay
from app.pipelines.routing import BRAIN_MR, classify_mr_sequence

log = structlog.get_logger()

CHANNEL_ORDER = ["T1C", "T1", "T2", "FLAIR"]
# What to use when a sequence is missing (closest contrast first)
FALLBACK = {
    "T1C": ["T1", "FLAIR", "T2"],
    "T1": ["T1C", "FLAIR", "T2"],
    "T2": ["FLAIR", "T1", "T1C"],
    "FLAIR": ["T2", "T1", "T1C"],
}


def assign_channels(
    series: list[SeriesInfo], files: dict[str, Path]
) -> tuple[list[Path], dict[str, str]]:
    """Return 4 NIfTI paths in BraTS order and a map of substituted channels.
    paths[0] is also the reference grid (and the series the overlay is drawn on)."""
    by_seq: dict[str, Path] = {}
    for s in series:
        seq = classify_mr_sequence(s)
        if seq and s.orthanc_id in files:
            by_seq.setdefault(seq, files[s.orthanc_id])
    if not by_seq:
        raise RuntimeError("No usable brain MRI sequence after conversion")
    paths: list[Path] = []
    substituted: dict[str, str] = {}
    for ch in CHANNEL_ORDER:
        if ch in by_seq:
            paths.append(by_seq[ch])
            continue
        src = next((f for f in FALLBACK[ch] if f in by_seq), next(iter(by_seq)))
        paths.append(by_seq[src])
        substituted[ch] = src
    return paths, substituted


def _preprocess(paths: list[Path]):
    """Load 4 channels → RAS, 1 mm, common grid → (4, X, Y, Z) MetaTensor."""
    from monai.transforms import (
        Compose,
        ConcatItemsd,
        EnsureChannelFirstd,
        EnsureTyped,
        LoadImaged,
        NormalizeIntensityd,
        Orientationd,
        ResampleToMatchd,
        Spacingd,
    )

    keys = [f"c{i}" for i in range(4)]
    ref = keys[0]
    pipeline = Compose(
        [
            LoadImaged(keys=keys, image_only=True),
            EnsureChannelFirstd(keys=keys),
            EnsureTyped(keys=keys, dtype=torch.float32),
            Orientationd(keys=ref, axcodes="RAS"),
            Spacingd(keys=ref, pixdim=(1.0, 1.0, 1.0), mode="bilinear"),
            ResampleToMatchd(keys=keys[1:], key_dst=ref, mode="bilinear"),
            ConcatItemsd(keys=keys, name="image", dim=0),
            NormalizeIntensityd(keys="image", nonzero=True, channel_wise=True),
        ]
    )
    data = pipeline({k: str(p) for k, p in zip(keys, paths, strict=False)})
    return data["image"]


def run(
    series: list[SeriesInfo], files: dict[str, Path]
) -> tuple[list[SuggestedRegion], list[SeriesOverlay]]:
    from monai.inferers import SlidingWindowInferer

    bundle = bundles.load(BRAIN_MR)
    paths, substituted = assign_channels(series, files)
    image = _preprocess(paths)  # (4, X, Y, Z), 1 mm RAS
    affine = np.asarray(image.affine)
    log.info("brain_mr_preprocessed", shape=list(image.shape), substituted=substituted)

    inferer = SlidingWindowInferer(
        roi_size=settings.sliding_window_roi,
        sw_batch_size=1,
        overlap=settings.sliding_window_overlap,
        mode="gaussian",
    )
    with torch.no_grad():
        logits = inferer(image.unsqueeze(0).to(settings.device), bundle.network)
    prob = torch.sigmoid(logits[0]).cpu().numpy()  # (3, X, Y, Z): TC, WT, ET

    # Head outline: non-zero voxels of the first channel (background stays 0 after nonzero z-scoring)
    head = np.asarray(image[0])
    midline = measure.body_midline_x(np.abs(head), affine, threshold=1e-3)

    thr = settings.confidence_threshold
    tc, wt, et = prob[0] >= thr, prob[1] >= thr, prob[2] >= thr
    wt = wt | tc | et  # BraTS labels are nested
    vox_ml = measure.voxel_volume_ml(affine)
    min_vox = max(settings.min_region_voxels, int(settings.min_lesion_ml / vox_ml))

    provenance = {
        **bundle.provenance,
        "modality": "MR",
        "body_region": "brain",
        "series": [s.series_description or s.orthanc_id for s in series],
        "channels_substituted": substituted,
        "grid_mm": [1.0, 1.0, 1.0],
    }

    regions: list[SuggestedRegion] = []
    kept = np.zeros(wt.shape, dtype=bool)
    for n, comp in enumerate(measure.components(wt, min_vox), start=1):
        kept |= comp
        m = measure.mask_measurements(comp, affine, midline)
        core_ml = round(float((comp & tc).sum()) * vox_ml, 2)
        enh_ml = round(float((comp & et).sum()) * vox_ml, 2)
        conf = float(prob[1][comp].mean())
        regions.append(
            measure.region(
                label=f"Brain lesion {n} (whole tumour extent)",
                confidence=conf,
                finding="brain_tumour",
                provenance=provenance,
                lesion_index=n,
                tumour_core_ml=core_ml,
                enhancing_ml=enh_ml,
                oedema_ml=round(max(m["volume_ml"] - core_ml, 0.0), 2),
                **m,
            )
        )
    log.info("brain_mr_done", lesions=len(regions))

    # Overlay on the reference sequence: enhancing / non-enhancing core / oedema
    ref_series = next(sid for sid, p in files.items() if p == paths[0])
    tissues = [
        ("Enhancing tumour", "enhancing", kept & et),
        ("Necrotic / non-enhancing core", "core", kept & tc & ~et),
        ("Peritumoural oedema", "oedema", kept & ~tc & ~et),
    ]
    overlay = SeriesOverlay(
        series_id=ref_series,
        window=None,
        segments=[
            Segment(
                name=name,
                color=COLORS[key],
                mask=mask,
                affine=affine,
                category="lesion",
                snomed=SNOMED[key],
                model=bundle.name,
                model_version=bundle.version,
            )
            for name, key, mask in tissues
            if mask.any()
        ],
    )
    return regions, ([overlay] if overlay.segments else [])
