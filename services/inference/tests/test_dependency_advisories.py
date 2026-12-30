"""A dependency advisory without a fixed release is acceptable only while the feature it needs stays unused.

osv-scanner.toml tells the dependency scan to skip it; these tests keep the reason true. If one fails, assess the
advisory it names before changing the test.
"""

import importlib.util
from pathlib import Path

SERVICE = Path(__file__).resolve().parents[1]

# Libraries the service calls that can hand an image to Pillow.
IMAGING_LIBRARIES = ("highdicom", "monai", "nibabel", "pydicom", "torch")


def _package_dir(name: str) -> Path:
    spec = importlib.util.find_spec(name)
    assert spec and spec.origin, f"{name} is not installed"
    return Path(spec.origin).parent


# GHSA-rr9w-vmjp-9cg9 (Pillow): an ImageMath divide or modulo on a crafted image can crash the process.
def test_nothing_that_handles_images_uses_image_math():
    roots = [SERVICE / "app", SERVICE / "bundles", *map(_package_dir, IMAGING_LIBRARIES)]
    sources = [path for root in roots for path in root.rglob("*.py")]
    assert SERVICE / "app" / "pipelines" / "overlay.py" in sources  # the scan reached the service

    users = [
        str(path)
        for path in sources
        if "ImageMath" in path.read_text(encoding="utf-8", errors="ignore")
    ]

    assert users == []
