"""Test configuration: point the service at test bundles and a scratch dir."""

import os
import tempfile

os.environ.setdefault("BUNDLE_DIR", os.environ.get("TEST_BUNDLE_DIR", "/app/bundles"))
os.environ.setdefault("WORK_DIR", tempfile.mkdtemp(prefix="mri-inf-test-"))
