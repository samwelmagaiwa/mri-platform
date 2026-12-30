"""
The image installs requirements.txt and CI installs requirements-ci.txt. These fail when the two pin
different things, or no longer follow pyproject.toml. Rebuild both with scripts/lock_dependencies.py.
"""

import re
import tomllib
from pathlib import Path
from typing import NamedTuple

import pytest
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

SERVICE_DIR = Path(__file__).resolve().parents[1]
PROJECT = tomllib.loads((SERVICE_DIR / "pyproject.toml").read_text(encoding="utf-8"))["project"]
RUNTIME_DEPS = PROJECT["dependencies"]
DEV_DEPS = PROJECT["optional-dependencies"]["dev"]


class Pin(NamedTuple):
    version: str
    hashes: frozenset[str]
    direct: bool  # pyproject.toml asks for it by name


def read_lock(filename: str) -> dict[str, Pin]:
    text = (SERVICE_DIR / filename).read_text(encoding="utf-8")
    pins = {}
    # One block per package: the pin, its hashes, then comments naming what needs it
    for block in re.split(r"\n(?=[A-Za-z0-9])", text):
        if match := re.match(r"([A-Za-z0-9_.-]+)==([^\s\\]+)", block):
            pins[canonicalize_name(match[1])] = Pin(
                version=match[2],
                hashes=frozenset(re.findall(r"--hash=([^\s\\]+)", block)),
                direct="(pyproject.toml)" in block,
            )
    return pins


def test_ci_tests_what_the_image_installs():
    image, ci = read_lock("requirements.txt"), read_lock("requirements-ci.txt")
    different = sorted(
        name
        for name, pin in image.items()
        if name not in ci or (ci[name].version, ci[name].hashes) != (pin.version, pin.hashes)
    )
    assert image and not different, f"run scripts/lock_dependencies.py: {different}"


@pytest.mark.parametrize(
    ("filename", "declared"),
    [("requirements.txt", RUNTIME_DEPS), ("requirements-ci.txt", RUNTIME_DEPS + DEV_DEPS)],
)
def test_lock_follows_pyproject(filename, declared):
    lock = read_lock(filename)
    wanted = [Requirement(line) for line in declared]
    names = {canonicalize_name(r.name) for r in wanted}
    # Nothing missing, and nothing left over from a dependency that has been removed
    assert {name for name, pin in lock.items() if pin.direct} == names
    outside = [str(r) for r in wanted if lock[canonicalize_name(r.name)].version not in r.specifier]
    assert not outside, f"run scripts/lock_dependencies.py: {outside}"


def test_image_lock_is_cpu_only():
    lock = read_lock("requirements.txt")
    assert all(lock[name].version.endswith("+cpu") for name in ("torch", "torchvision"))
    assert not [name for name in lock if name.startswith(("nvidia-", "cuda-")) or name == "triton"]
