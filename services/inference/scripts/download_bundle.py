"""
Download the MONAI Model Zoo bundles used by the inference service into
services/inference/bundles/.

Run once on the HOST (Docker Desktop's build network cannot reach NVIDIA /
GitHub), from the repo root or from services/inference/:

    pip install "monai[fire]>=1.3" requests pyyaml
    python services/inference/scripts/download_bundle.py            # all bundles
    python services/inference/scripts/download_bundle.py lung_nodule_ct_detection

Then rebuild the image:   docker compose up -d --build inference

Bundles (MR brain, CT chest, CT abdomen):
    brats_mri_segmentation          ~ 40 MB   brain tumour (MRI)
    lung_nodule_ct_detection        ~160 MB   pulmonary nodules (chest CT)
    pancreas_ct_dints_segmentation  ~ 60 MB   pancreas + tumour (abdominal CT)
    wholeBody_ct_segmentation       ~ 80 MB   104 organs (3 mm + 1.5 mm weights)

Large binary files (.pt, .ts) are git-ignored — re-run after a fresh clone.
"""

from __future__ import annotations

import sys
from pathlib import Path

BUNDLE_DIR = Path(__file__).resolve().parent.parent / "bundles"

# name → pinned RELEASED version, as listed in the MONAI Model Zoo release index
# (github.com/Project-MONAI/model-zoo  models/model_info.json).  Versions in the
# repository's development branch can be ahead of what has been released.
BUNDLES: dict[str, str] = {
    "brats_mri_segmentation": "0.5.2",  # newest release: 0.5.4
    "lung_nodule_ct_detection": "0.6.10",
    "pancreas_ct_dints_segmentation": "0.5.2",
    "wholeBody_ct_segmentation": "0.2.7",
}

# Files the service needs from each bundle (beyond configs/)
REQUIRED: dict[str, list[str]] = {
    "brats_mri_segmentation": ["models/model.pt"],
    "lung_nodule_ct_detection": ["models/model.pt"],
    "pancreas_ct_dints_segmentation": ["models/model.pt", "models/search_code_18590.pt"],
    # model_lowres.pt (3 mm) is what the CPU service uses; model.pt is the 1.5 mm model
    "wholeBody_ct_segmentation": ["models/model_lowres.pt"],
}


def _missing(name: str) -> list[str]:
    root = BUNDLE_DIR / name
    return [f for f in REQUIRED[name] if not (root / f).exists()]


def fetch(name: str, version: str) -> bool:
    from monai.bundle import download as monai_download

    if not _missing(name):
        print(f"✔ {name}: already present")
        return True

    root = BUNDLE_DIR / name
    if not (root / "configs").exists():
        for source in ("monaihosting", "github"):
            try:
                print(f"↓ {name} {version} from {source} …")
                monai_download(name, bundle_dir=str(BUNDLE_DIR), source=source, version=version)
                break
            except Exception as exc:  # noqa: BLE001 — try the next source
                print(f"  {source} failed: {exc}")

    # Weights listed in large_files.yml (e.g. wholeBody's model_lowres.pt) are
    # not always inside the zip — fetch them explicitly.
    has_manifest = (root / "large_files.yml").exists() or (root / "large_files.yaml").exists()
    if _missing(name) and has_manifest:
        try:
            from monai.bundle.scripts import download_large_files

            print(f"↓ {name}: large files …")
            download_large_files(bundle_path=str(root))
        except Exception as exc:  # noqa: BLE001
            print(f"  large-file download failed: {exc}")

    still = _missing(name)
    if still:
        print(f"✘ {name}: missing {', '.join(still)}")
        return False
    print(f"✔ {name}: ready")
    return True


def main() -> None:
    try:
        import monai  # noqa: F401
    except ImportError:
        print('ERROR: monai is not installed.  pip install "monai[fire]>=1.3" requests pyyaml')
        sys.exit(1)

    BUNDLE_DIR.mkdir(parents=True, exist_ok=True)
    wanted = sys.argv[1:] or list(BUNDLES)
    unknown = [w for w in wanted if w not in BUNDLES]
    if unknown:
        print(f"Unknown bundle(s): {', '.join(unknown)}.  Choose from: {', '.join(BUNDLES)}")
        sys.exit(2)

    ok = all([fetch(n, BUNDLES[n]) for n in wanted])
    print(
        "\nAll bundles ready — rebuild with:  docker compose up -d --build inference"
        if ok
        else "\nSome bundles are incomplete — see messages above."
    )
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
