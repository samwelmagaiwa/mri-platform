"""Application settings loaded from environment variables."""

from pathlib import Path

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    model_dir: Path = Path("/app/weights")
    # MONAI Model Zoo bundles are pre-downloaded on the host by
    # scripts/download_bundle.py and copied into the image at /app/bundles.
    bundle_dir: Path = Path("/app/bundles")
    # Scratch space for DICOM → NIfTI conversion (deleted after every job)
    work_dir: Path = Path("/tmp/mri-inference")
    device: str = "cpu"
    log_level: str = "INFO"
    disable_docs: bool = True

    # Orthanc internal base URL — reachable only within the Docker network
    orthanc_url: str = "http://orthanc:8042"
    # Orthanc REST credentials (set via env; leave empty if auth is disabled)
    orthanc_user: str = ""
    orthanc_password: str = ""

    # ── Brain MRI (brats_mri_segmentation) ──────────────────────────────────
    sliding_window_roi: tuple[int, int, int] = (240, 240, 160)
    sliding_window_overlap: float = 0.5
    confidence_threshold: float = 0.5   # min probability for a voxel to count as lesion
    min_region_voxels: int = 50          # discard tiny false-positive specks
    min_lesion_ml: float = 0.1           # ignore segmented lesions smaller than this

    # ── Chest CT (lung_nodule_ct_detection) ─────────────────────────────────
    nodule_score_threshold: float = 0.5  # detector score needed to report a nodule
    max_nodules_reported: int = 10

    # ── Abdomen CT (pancreas_ct_dints_segmentation + wholeBody_ct_segmentation)
    # The 1.5 mm whole-body model needs ~27 GB RAM for a 300-slice CT; the
    # 3 mm model is the bundle's documented low-memory option and is used on CPU.
    wholebody_highres: bool = False
    # A "pancreatic lesion" is only plausible next to a segmented pancreas: the
    # tumour label alone (e.g. bowel, vessels) is a known DiNTS false positive.
    # A normal adult pancreas is ~60–100 mL; 10 mL tolerates atrophy and partial scans.
    # Analyses allowed to run at the same time (each uses all cores and several GB).
    max_concurrent_jobs: int = 1
    min_pancreas_ml: float = 10.0
    pancreas_lesion_margin_mm: float = 10.0

    # Store coloured AI findings back in the study (DICOM SEG + colour overlay series)
    write_overlays: bool = True

    # Smallest series accepted for volumetric AI (localisers/scouts are excluded)
    min_series_slices: int = 20

    class Config:
        env_file = ".env"
        case_sensitive = False


settings = Settings()
