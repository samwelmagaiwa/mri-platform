#!/usr/bin/env python3 -I
"""
Dice score evaluation for MONAI brain tumour segmentation.

Usage
-----
  python scripts/evaluate.py \\
      --study-dir  data/held_out/studies \\
      --pred-dir   data/held_out/predictions \\
      --output     results/dice_scores.json

Each study directory must contain:
  - A single DICOM series (all .dcm files)
  - A corresponding prediction NIfTI mask in --pred-dir named <study_uid>.nii.gz
    (the MONAI inference service writes these on export)

The reference masks are expected at:
  <study-dir>/<study_uid>/reference.nii.gz

The script computes per-class Dice and overall mean Dice, writes a JSON report,
and exits with a non-zero code if mean Dice < --threshold (default 0.70).
"""

import argparse
import json
import sys
from pathlib import Path

try:
    import numpy as np
except ImportError:
    sys.exit("numpy is required: pip install numpy")

try:
    import nibabel as nib
except ImportError:
    sys.exit("nibabel is required: pip install nibabel")


# SegResNet 4-class output: background + 3 tumour sub-regions (BraTS convention)
CLASS_NAMES = {
    0: "background",
    1: "necrotic_core",
    2: "peritumoral_oedema",
    3: "enhancing_tumour",
}


def dice_coefficient(pred: np.ndarray, ref: np.ndarray, label: int) -> float:
    """Binary Dice for one label value."""
    p = (pred == label).astype(np.uint8)
    r = (ref  == label).astype(np.uint8)
    intersection = int((p & r).sum())
    union = int(p.sum()) + int(r.sum())
    if union == 0:
        return 1.0  # both empty: perfect agreement by convention
    return 2.0 * intersection / union


def evaluate_study(study_uid: str, pred_path: Path, ref_path: Path) -> dict:
    pred_img = nib.load(str(pred_path))
    ref_img  = nib.load(str(ref_path))

    pred = np.asarray(pred_img.dataobj, dtype=np.int32)
    ref  = np.asarray(ref_img.dataobj,  dtype=np.int32)

    if pred.shape != ref.shape:
        return {
            "study_uid": study_uid,
            "error": f"shape mismatch: pred {pred.shape} vs ref {ref.shape}",
        }

    scores = {}
    for label, name in CLASS_NAMES.items():
        if label == 0:
            continue  # skip background
        scores[name] = round(dice_coefficient(pred, ref, label), 4)

    tumour_scores = [v for k, v in scores.items() if k != "background"]
    mean_dice = round(float(np.mean(tumour_scores)), 4) if tumour_scores else 0.0

    return {
        "study_uid": study_uid,
        "per_class": scores,
        "mean_dice": mean_dice,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate MONAI segmentation Dice scores")
    parser.add_argument("--study-dir",  required=True, type=Path,
                        help="Root directory containing one sub-directory per study")
    parser.add_argument("--pred-dir",   required=True, type=Path,
                        help="Directory with <study_uid>.nii.gz prediction masks")
    parser.add_argument("--output",     default="dice_scores.json", type=Path,
                        help="Output JSON report path (default: dice_scores.json)")
    parser.add_argument("--threshold",  default=0.70, type=float,
                        help="Minimum acceptable mean Dice (exit 1 if below; default: 0.70)")
    parser.add_argument("--verbose",    action="store_true")
    args = parser.parse_args()

    study_dir: Path = args.study_dir
    pred_dir:  Path = args.pred_dir

    if not study_dir.is_dir():
        sys.exit(f"--study-dir not found: {study_dir}")
    if not pred_dir.is_dir():
        sys.exit(f"--pred-dir not found: {pred_dir}")

    results = []
    for study_path in sorted(study_dir.iterdir()):
        if not study_path.is_dir():
            continue
        study_uid = study_path.name
        pred_path = pred_dir / f"{study_uid}.nii.gz"
        ref_path  = study_path / "reference.nii.gz"

        if not pred_path.exists():
            results.append({"study_uid": study_uid, "error": "prediction mask not found"})
            continue
        if not ref_path.exists():
            results.append({"study_uid": study_uid, "error": "reference mask not found"})
            continue

        result = evaluate_study(study_uid, pred_path, ref_path)
        results.append(result)
        if args.verbose:
            print(f"{study_uid}: mean Dice = {result.get('mean_dice', 'ERROR')}")

    valid = [r for r in results if "mean_dice" in r]
    errors = [r for r in results if "error" in r]

    overall_mean = round(float(np.mean([r["mean_dice"] for r in valid])), 4) if valid else 0.0

    report = {
        "summary": {
            "studies_evaluated": len(valid),
            "studies_errored": len(errors),
            "overall_mean_dice": overall_mean,
            "threshold": args.threshold,
            "passed": overall_mean >= args.threshold,
        },
        "per_study": results,
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2))

    print(f"Evaluated {len(valid)} studies — overall mean Dice: {overall_mean:.4f} "
          f"({'PASS' if report['summary']['passed'] else 'FAIL'}, threshold={args.threshold})")
    if errors:
        print(f"WARNING: {len(errors)} study(ies) could not be evaluated — see {args.output}")

    sys.exit(0 if report["summary"]["passed"] else 1)


if __name__ == "__main__":
    main()
