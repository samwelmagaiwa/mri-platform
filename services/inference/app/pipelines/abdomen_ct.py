"""
Abdominal CT — two MONAI bundles, each run with its own published preprocessing:

* pancreas_ct_dints_segmentation (DiNTS): pancreas + pancreatic tumour.
  Each connected tumour component becomes a finding (volume, size, side).
* wholeBody_ct_segmentation (SegResNet, 104 structures): organ volumetry.
  Reported as ONE finding listing key organ volumes (liver, spleen, kidneys,
  pancreas, gallbladder …) — measurements, not a diagnosis.

Measurements are taken in each model's resampled RAS grid (1 mm for pancreas,
3 mm or 1.5 mm for whole body), whose affine gives true millimetres.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import structlog
import torch

from app.api.infer import SuggestedRegion
from app.core.config import settings
from app.pipelines import bundles, measure
from app.pipelines.dicom_loader import SeriesInfo
from app.pipelines.overlay import COLORS, CT_WINDOWS, SNOMED, Segment, SeriesOverlay
from app.pipelines.routing import PANCREAS, WHOLEBODY

log = structlog.get_logger()

# Organs summarised in the volumetry finding (whole-body label names)
KEY_ORGANS = [
    "liver",
    "spleen",
    "kidney_right",
    "kidney_left",
    "pancreas",
    "gallbladder",
    "stomach",
    "adrenal_gland_right",
    "adrenal_gland_left",
    "urinary_bladder",
    "heart",
    "aorta",
]


def _run_segmentation(bundle: bundles.LoadedBundle, nifti: Path, overlap: float):
    """Bundle preprocessing → sliding window → softmax, all in the model grid."""
    from monai.inferers import SlidingWindowInferer

    p = bundle.parser
    pre = p.get_parsed_content("preprocessing", instantiate=True)
    data = pre({"image": str(nifti)})
    image = data["image"]  # (1, X, Y, Z) MetaTensor
    roi = p.config["inferer"]["roi_size"]
    inferer = SlidingWindowInferer(
        roi_size=roi, sw_batch_size=1, overlap=overlap, mode="gaussian", padding_mode="replicate"
    )
    with torch.no_grad():
        logits = inferer(image.unsqueeze(0).to(settings.device), bundle.network)
    prob = torch.softmax(logits[0].float(), dim=0)
    labels = torch.argmax(prob, dim=0).cpu().numpy().astype(np.int16)
    return image, prob, labels, np.asarray(image.affine)


def _midline(nifti: Path) -> tuple[float, np.ndarray]:
    import nibabel as nib

    img = nib.load(str(nifti))
    hu = np.asarray(img.dataobj, dtype=np.float32)
    return measure.body_midline_x(hu, img.affine, threshold=-500.0), img.affine


def _provenance(bundle: bundles.LoadedBundle, s: SeriesInfo, grid: list[float]) -> dict:
    return {
        **bundle.provenance,
        "modality": "CT",
        "body_region": "abdomen",
        "series": [s.series_description or s.orthanc_id],
        "grid_mm": grid,
    }


def _plausible_pancreatic_lesions(
    candidates: list[np.ndarray],
    pancreas: np.ndarray,
    pancreas_ml: float,
    spacing: np.ndarray,
) -> list[np.ndarray]:
    """
    Keep tumour components that lie within ``pancreas_lesion_margin_mm`` of a
    segmented pancreas of at least ``min_pancreas_ml``.

    The DiNTS tumour channel fires on bowel, vessels and other soft tissue when
    the pancreas itself is not found; a "pancreatic lesion" with no pancreas
    around it is reported as a false positive instead of a finding.
    """
    from scipy import ndimage

    if not candidates or pancreas_ml < settings.min_pancreas_ml:
        return []

    margin_mm = settings.pancreas_lesion_margin_mm
    pad = np.ceil(margin_mm / np.asarray(spacing, dtype=float)).astype(int)
    kept = []
    for comp in candidates:
        # Work in the component's bounding box grown by the margin — cheap even on 1 mm grids
        idx = np.argwhere(comp)
        lo = np.maximum(idx.min(axis=0) - pad, 0)
        hi = np.minimum(idx.max(axis=0) + pad + 1, comp.shape)
        box = tuple(slice(a, b) for a, b in zip(lo, hi, strict=False))
        if not pancreas[box].any():
            continue
        dist_mm = ndimage.distance_transform_edt(~comp[box], sampling=spacing)
        if (pancreas[box] & (dist_mm <= margin_mm)).any():
            kept.append(comp)
    return kept


def run_pancreas(
    series: list[SeriesInfo], files: dict[str, Path]
) -> tuple[list[SuggestedRegion], list[SeriesOverlay]]:
    s = series[0]
    bundle = bundles.load(PANCREAS)
    nifti = files[s.orthanc_id]
    _, prob, labels, affine = _run_segmentation(bundle, nifti, overlap=0.25)
    midline, _ = _midline(nifti)

    vox_ml = measure.voxel_volume_ml(affine)
    pancreas = labels == 1
    pancreas_ml = round(float(pancreas.sum()) * vox_ml, 1)
    tumour = labels == 2
    min_vox = max(settings.min_region_voxels, int(settings.min_lesion_ml / vox_ml))
    spacing = measure.spacing_mm(affine)
    grid = [round(float(v), 2) for v in spacing]
    tprob = prob[2].cpu().numpy()

    regions: list[SuggestedRegion] = []
    segments: list[Segment] = []
    if pancreas.sum() >= settings.min_region_voxels:
        segments.append(
            Segment(
                name="Pancreas",
                color=COLORS["pancreas"],
                mask=pancreas,
                affine=affine,
                category="organ",
                snomed=SNOMED["pancreas"],
                model=bundle.name,
                model_version=bundle.version,
                is_lesion=False,
            )
        )

    candidates = measure.components(tumour, min_vox)
    lesions = _plausible_pancreatic_lesions(candidates, pancreas, pancreas_ml, spacing)
    if len(lesions) < len(candidates):
        log.info(
            "pancreatic_lesions_rejected",
            rejected=len(candidates) - len(lesions),
            pancreas_ml=pancreas_ml,
            reason="no segmented pancreas within margin",
        )
    for n, comp in enumerate(lesions, start=1):
        m = measure.mask_measurements(comp, affine, midline)
        regions.append(
            measure.region(
                label=f"Pancreatic lesion {n} (suspected)",
                confidence=float(tprob[comp].mean()),
                finding="pancreatic_lesion",
                provenance=_provenance(bundle, s, grid),
                lesion_index=n,
                pancreas_volume_ml=pancreas_ml,
                **m,
            )
        )
        segments.append(
            Segment(
                name=f"Pancreatic lesion {n}",
                color=COLORS["pancreatic_lesion"],
                mask=comp,
                affine=affine,
                category="lesion",
                snomed=SNOMED["pancreatic_lesion"],
                model=bundle.name,
                model_version=bundle.version,
                region_index=len(regions) - 1,
            )
        )
    log.info("pancreas_done", lesions=len(regions), pancreas_ml=pancreas_ml)
    overlay = SeriesOverlay(series_id=s.orthanc_id, window=CT_WINDOWS["soft"], segments=segments)
    return regions, ([overlay] if segments else [])


def _label_names(bundle: bundles.LoadedBundle) -> dict[int, str]:
    meta = json.loads((bundle.root / "configs" / "metadata.json").read_text())
    chans = meta["network_data_format"]["outputs"]["pred"]["channel_def"]
    return {int(k): v for k, v in chans.items()}


def run_wholebody(
    series: list[SeriesInfo], files: dict[str, Path]
) -> tuple[list[SuggestedRegion], list[SeriesOverlay]]:
    s = series[0]
    bundle = bundles.load(WHOLEBODY)
    nifti = files[s.orthanc_id]
    _, prob, labels, affine = _run_segmentation(bundle, nifti, overlap=0.25)
    midline, _ = _midline(nifti)
    names = _label_names(bundle)
    vox_ml = measure.voxel_volume_ml(affine)
    grid = [round(float(v), 2) for v in measure.spacing_mm(affine)]

    organs = []
    confs = []
    segments: list[Segment] = []
    for idx, name in names.items():
        if name not in KEY_ORGANS:
            continue
        mask = labels == idx
        n_vox = int(mask.sum())
        if n_vox < settings.min_region_voxels:
            continue
        conf = float(prob[idx].cpu().numpy()[mask].mean())
        confs.append(conf)
        # An organ cut by the scan edge is under-measured — flag it
        touches = bool(
            mask[0].any() or mask[-1].any() or mask[:, :, 0].any() or mask[:, :, -1].any()
        )
        organs.append(
            {
                "name": name.replace("_", " "),
                "volume_ml": round(n_vox * vox_ml, 1),
                "confidence": round(conf, 3),
                "partially_in_scan": touches,
            }
        )
        pretty = name.replace("_", " ")
        if name != "pancreas" and pretty in COLORS:  # pancreas is drawn by the pancreas model
            segments.append(
                Segment(
                    name=pretty.capitalize(),
                    color=COLORS[pretty],
                    mask=mask,
                    affine=affine,
                    category="organ",
                    snomed=SNOMED[pretty],
                    model=bundle.name,
                    model_version=bundle.version,
                    region_index=0,
                    is_lesion=False,
                )
            )
    if not organs:
        log.info("wholebody_done", organs=0)
        return [], []

    organs.sort(key=lambda o: KEY_ORGANS.index(o["name"].replace(" ", "_")))
    log.info("wholebody_done", organs=len(organs))
    overlay = SeriesOverlay(series_id=s.orthanc_id, window=CT_WINDOWS["soft"], segments=segments)
    return [
        measure.region(
            label="Abdominal organ volumetry",
            confidence=float(np.mean(confs)),
            finding="organ_volumetry",
            provenance=_provenance(bundle, s, grid),
            organs=organs,
            midline_x_ras_mm=round(midline, 1),
        )
    ], ([overlay] if segments else [])
