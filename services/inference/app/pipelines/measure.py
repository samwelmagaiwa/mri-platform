"""
Turn model output (masks / boxes in a voxel grid with a known RAS affine)
into report-ready findings with real-world measurements.

Conventions
-----------
* Volumes are in the MONAI/NIfTI RAS+ world: +x = patient RIGHT,
  +y = ANTERIOR, +z = SUPERIOR, units = mm.
* Laterality is judged against the patient's own midline (x-centroid of the
  body/head outline), not the scanner origin.
* Every finding keeps the legacy normalised box fields (d_min … w_max) so older
  clients keep working, plus measurement fields used by the report generator.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from app.api.infer import SuggestedRegion


def voxel_volume_ml(affine: np.ndarray) -> float:
    """Volume of one voxel in millilitres (1 mL = 1000 mm³)."""
    return float(abs(np.linalg.det(np.asarray(affine, dtype=float)[:3, :3]))) / 1000.0


def spacing_mm(affine: np.ndarray) -> np.ndarray:
    a = np.asarray(affine, dtype=float)[:3, :3]
    return np.sqrt((a**2).sum(axis=0))


def to_world(affine: np.ndarray, ijk: np.ndarray) -> np.ndarray:
    a = np.asarray(affine, dtype=float)
    ijk = np.atleast_2d(np.asarray(ijk, dtype=float))
    return (a[:3, :3] @ ijk.T).T + a[:3, 3]


def body_midline_x(image: np.ndarray, affine: np.ndarray, threshold: float) -> float:
    """World x (mm) of the body outline's centroid — the patient's midline."""
    mask = image > threshold
    if not mask.any():
        centre = (np.array(image.shape[:3]) - 1) / 2.0
        return float(to_world(affine, centre)[0, 0])
    idx = np.argwhere(mask)
    if len(idx) > 200_000:  # subsample for speed; centroid is unaffected
        idx = idx[np.random.default_rng(0).choice(len(idx), 200_000, replace=False)]
    return float(to_world(affine, idx.mean(axis=0))[0, 0])


def laterality(centre_x: float, midline_x: float, tol_mm: float = 5.0) -> str:
    """'right' | 'left' | 'midline' (RAS+: larger x = patient's right)."""
    d = centre_x - midline_x
    if abs(d) <= tol_mm:
        return "midline"
    return "right" if d > 0 else "left"


def components(mask: np.ndarray, min_voxels: int) -> list[np.ndarray]:
    """Connected components (26-connectivity) larger than min_voxels, biggest first."""
    from scipy import ndimage

    labels, n = ndimage.label(mask, structure=np.ones((3, 3, 3), dtype=bool))
    if n == 0:
        return []
    sizes = ndimage.sum(mask, labels, index=np.arange(1, n + 1))
    keep = [i + 1 for i in np.argsort(sizes)[::-1] if sizes[i] >= min_voxels]
    return [labels == k for k in keep]


def mask_measurements(comp: np.ndarray, affine: np.ndarray, midline_x: float) -> dict[str, Any]:
    """Size, volume, centre and side for one connected mask component."""
    idx = np.argwhere(comp)
    lo, hi = idx.min(axis=0), idx.max(axis=0)
    # World box through the outer voxel faces (±0.5 voxel), any orientation
    corners = np.array(
        [
            [x, y, z]
            for x in (lo[0] - 0.5, hi[0] + 0.5)
            for y in (lo[1] - 0.5, hi[1] + 0.5)
            for z in (lo[2] - 0.5, hi[2] + 0.5)
        ]
    )
    world = to_world(affine, corners)
    world_lo, world_hi = world.min(axis=0), world.max(axis=0)
    size_rl, size_ap, size_si = (float(v) for v in (world_hi - world_lo))
    centre = to_world(affine, idx.mean(axis=0))[0]
    shape = np.array(comp.shape[:3], dtype=float)
    crosses = bool(world_lo[0] < midline_x - 5 and world_hi[0] > midline_x + 5)
    return {
        "volume_ml": round(float(comp.sum()) * voxel_volume_ml(affine), 2),
        "size_mm": {"rl": round(size_rl, 1), "ap": round(size_ap, 1), "si": round(size_si, 1)},
        "max_diameter_mm": round(max(size_rl, size_ap, size_si), 1),
        "centre_ras_mm": [round(float(c), 1) for c in centre],
        "bounds_ras_mm": {
            "min": [round(float(v), 1) for v in world_lo],
            "max": [round(float(v), 1) for v in world_hi],
        },
        "side": laterality(float(centre[0]), midline_x),
        "crosses_midline": crosses,
        # legacy normalised box (array axes 0/1/2 → d/h/w)
        "d_min": round(float(lo[0] / shape[0]), 4),
        "d_max": round(float(hi[0] / shape[0]), 4),
        "h_min": round(float(lo[1] / shape[1]), 4),
        "h_max": round(float(hi[1] / shape[1]), 4),
        "w_min": round(float(lo[2] / shape[2]), 4),
        "w_max": round(float(hi[2] / shape[2]), 4),
        "voxel_count": int(comp.sum()),
    }


def region(
    label: str, confidence: float, finding: str, provenance: dict[str, Any], **measures: Any
) -> SuggestedRegion:
    """Build a SuggestedRegion with a self-describing geometry payload."""
    geometry = {"type": "BoundingBox3D", "finding": finding, **provenance, **measures}
    return SuggestedRegion(
        label=label[:100],
        confidence=round(float(min(max(confidence, 0.0), 1.0)), 4),
        geometry=geometry,
    )
