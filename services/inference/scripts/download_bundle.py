"""
Download the MONAI Model Zoo bundle to services/inference/bundles/.

Run once from the repo root (or from services/inference/) before building
the Docker image.  Requires internet access — run on the host, not inside
a container.

    python services/inference/scripts/download_bundle.py

The bundle (~200 MB) will land at:
    services/inference/bundles/brain_tumor_mri_segmentation/

Large binary files (.pt, .pth, .ts) are listed in .gitignore so they are
NOT committed to the repo.  Re-run this script after a fresh clone or
when you want to pick up a newer bundle version.
"""

import sys
from pathlib import Path

BUNDLE_NAME = "brats_mri_segmentation"
# Always store relative to this script's grandparent (services/inference/)
BUNDLE_DIR = Path(__file__).resolve().parent.parent / "bundles"


def main() -> None:
    try:
        from monai.bundle import download as monai_download
    except ImportError:
        print("ERROR: monai is not installed in this Python environment.")
        print("  pip install monai")
        sys.exit(1)

    BUNDLE_DIR.mkdir(parents=True, exist_ok=True)

    model_pt = BUNDLE_DIR / BUNDLE_NAME / "models" / "model.pt"
    if model_pt.exists():
        print(f"Bundle already present at {model_pt}. Nothing to do.")
        return

    print(f"Downloading {BUNDLE_NAME} → {BUNDLE_DIR} ...")
    monai_download(BUNDLE_NAME, bundle_dir=str(BUNDLE_DIR), source="monaihosting", version="0.5.2")

    if model_pt.exists():
        size_mb = model_pt.stat().st_size / 1_048_576
        print(f"Done. model.pt: {size_mb:.1f} MB at {model_pt}")
    else:
        print("WARNING: download completed but model.pt not found — check the bundle directory.")
        sys.exit(1)


if __name__ == "__main__":
    main()
