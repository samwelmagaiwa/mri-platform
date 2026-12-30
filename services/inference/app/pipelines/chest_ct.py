"""
Chest CT pulmonary-nodule detection — MONAI lung_nodule_ct_detection (RetinaNet).

Preprocessing follows the bundle's "raw CT" path: RAS orientation, resampling
to 0.703125 × 0.703125 × 1.25 mm, HU window −1024…300 scaled to 0…1.  The
detector returns boxes with a nodule probability; each box above
settings.nodule_score_threshold becomes a finding with its size in mm, an
estimated volume (ellipsoid), side and lobe-level vertical position.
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
from app.pipelines.overlay import COLORS, CT_WINDOWS, SNOMED, Segment, SeriesOverlay
from app.pipelines.routing import LUNG_NODULE

log = structlog.get_logger()

PIXDIM = (0.703125, 0.703125, 1.25)


def _preprocess(path: Path):
    from monai.transforms import (
        Compose,
        EnsureChannelFirstd,
        EnsureTyped,
        LoadImaged,
        Orientationd,
        ScaleIntensityRanged,
        Spacingd,
    )

    pipeline = Compose(
        [
            LoadImaged(keys="image", image_only=True),
            EnsureChannelFirstd(keys="image"),
            EnsureTyped(keys="image", dtype=torch.float32),
            Orientationd(keys="image", axcodes="RAS"),
            Spacingd(keys="image", pixdim=PIXDIM, mode="bilinear"),
        ]
    )
    image = pipeline({"image": str(path)})["image"]
    hu = np.asarray(image[0])
    scaled = ScaleIntensityRanged(
        keys="image", a_min=-1024.0, a_max=300.0, b_min=0.0, b_max=1.0, clip=True
    )({"image": image})["image"]
    return scaled, hu


def _detector(bundle: bundles.LoadedBundle):
    """Build the RetinaNetDetector from the bundle's own anchor/selector settings."""
    from monai.apps.detection.networks.retinanet_detector import RetinaNetDetector

    p = bundle.parser
    detector = RetinaNetDetector(
        network=bundle.network,
        anchor_generator=p.get_parsed_content("anchor_generator"),
        spatial_dims=3,
        num_classes=1,
        size_divisible=p["size_divisible"],
    )
    detector.set_target_keys(box_key="box", label_key="label")
    detector.set_box_selector_parameters(
        score_thresh=0.02, topk_candidates_per_level=1000, nms_thresh=0.22, detections_per_img=300
    )
    detector.set_sliding_window_inferer(
        roi_size=p["infer_patch_size"], overlap=0.25, sw_batch_size=1, mode="constant", device="cpu"
    )
    detector.eval()
    return detector


def run(
    series: list[SeriesInfo], files: dict[str, Path]
) -> tuple[list[SuggestedRegion], list[SeriesOverlay]]:
    s = series[0]
    bundle = bundles.load(LUNG_NODULE)
    image, hu = _preprocess(files[s.orthanc_id])  # (1, X, Y, Z), RAS
    affine = np.asarray(image.affine)
    log.info("chest_ct_preprocessed", shape=list(image.shape))

    detector = _detector(bundle)
    patch = np.prod(bundle.parser["infer_patch_size"])
    use_inferer = bool(np.prod(image.shape[1:]) > patch)
    with torch.no_grad():
        out = detector([image.to(settings.device)], use_inferer=use_inferer)[0]

    boxes = out["box"].cpu().numpy().reshape(-1, 6)  # xyzxyz voxel coords
    scores = out["label_scores"].cpu().numpy().reshape(-1)
    order = np.argsort(scores)[::-1]

    midline = measure.body_midline_x(hu, affine, threshold=-500.0)
    body = np.argwhere(hu > -500.0)
    z_lo = measure.to_world(affine, body.min(axis=0))[0, 2] if len(body) else 0.0
    z_hi = measure.to_world(affine, body.max(axis=0))[0, 2] if len(body) else 1.0

    provenance = {
        **bundle.provenance,
        "modality": "CT",
        "body_region": "chest",
        "series": [s.series_description or s.orthanc_id],
        "grid_mm": list(PIXDIM),
    }
    shape = np.array(image.shape[1:], dtype=float)
    regions: list[SuggestedRegion] = []
    segments: list[Segment] = []
    grid = np.indices(image.shape[1:], sparse=True)
    for i in order:
        if (
            scores[i] < settings.nodule_score_threshold
            or len(regions) >= settings.max_nodules_reported
        ):
            break
        b = boxes[i]
        corners = np.array(
            [[x, y, z] for x in (b[0], b[3]) for y in (b[1], b[4]) for z in (b[2], b[5])]
        )
        world = measure.to_world(affine, corners)
        lo, hi = world.min(axis=0), world.max(axis=0)
        size = hi - lo
        centre = (lo + hi) / 2.0
        mean_d = float((size[0] + size[1]) / 2.0)  # axial mean diameter (Lung-RADS style)
        rel_z = float((centre[2] - z_lo) / max(z_hi - z_lo, 1.0))
        regions.append(
            measure.region(
                label=f"Pulmonary nodule {len(regions) + 1}",
                confidence=float(scores[i]),
                finding="lung_nodule",
                provenance=provenance,
                lesion_index=len(regions) + 1,
                size_mm={
                    "rl": round(float(size[0]), 1),
                    "ap": round(float(size[1]), 1),
                    "si": round(float(size[2]), 1),
                },
                max_diameter_mm=round(float(size.max()), 1),
                mean_axial_diameter_mm=round(mean_d, 1),
                volume_ml=round(float(np.pi / 6.0 * size.prod()) / 1000.0, 3),  # ellipsoid estimate
                volume_is_estimate=True,
                centre_ras_mm=[round(float(c), 1) for c in centre],
                side=measure.laterality(float(centre[0]), midline),
                vertical_zone=(
                    "upper" if rel_z > 2 / 3 else ("middle" if rel_z > 1 / 3 else "lower")
                ),
                d_min=round(float(min(b[0], b[3]) / shape[0]), 4),
                d_max=round(float(max(b[0], b[3]) / shape[0]), 4),
                h_min=round(float(min(b[1], b[4]) / shape[1]), 4),
                h_max=round(float(max(b[1], b[4]) / shape[1]), 4),
                w_min=round(float(min(b[2], b[5]) / shape[2]), 4),
                w_max=round(float(max(b[2], b[5]) / shape[2]), 4),
            )
        )
        # Ellipsoid filling the detection box → coloured spot on the slices
        c = [(b[a] + b[a + 3]) / 2.0 for a in range(3)]
        r = [max(abs(b[a + 3] - b[a]) / 2.0, 1.0) for a in range(3)]
        mask = sum(((grid[a] - c[a]) / r[a]) ** 2 for a in range(3)) <= 1.0
        segments.append(
            Segment(
                name=f"Nodule {len(regions)} ({mean_d:.1f} mm)",
                color=COLORS["nodule"],
                mask=mask,
                affine=affine,
                category="lesion",
                snomed=SNOMED["nodule"],
                model=bundle.name,
                model_version=bundle.version,
                region_index=len(regions) - 1,
            )
        )
    log.info("chest_ct_done", candidates=int(len(scores)), reported=len(regions))
    overlay = SeriesOverlay(series_id=s.orthanc_id, window=CT_WINDOWS["lung"], segments=segments)
    return regions, ([overlay] if segments else [])
