"""
Rebuild the service's two dependency locks from pyproject.toml.

    python scripts/lock_dependencies.py                            after editing pyproject.toml
    python scripts/lock_dependencies.py --upgrade-package pillow   take a newer release of one package
    python scripts/lock_dependencies.py --upgrade                  take the newest allowed releases

requirements.txt is what the image installs. requirements-ci.txt is that same set plus the dev tools,
so CI tests the versions that ship. Pinned versions stay as they are unless an --upgrade option says
otherwise. Needs uv (https://docs.astral.sh/uv/). tests/test_dependency_locks.py fails when the two
locks differ, or no longer follow pyproject.toml.
"""

import subprocess
import sys
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parents[1]

COMPILE = [
    "uv",
    "pip",
    "compile",
    "pyproject.toml",
    "--quiet",
    "--python-version=3.11",
    "--python-platform=x86_64-unknown-linux-gnu",
    "--torch-backend=cpu",
    "--generate-hashes",
    "--custom-compile-command=python scripts/lock_dependencies.py",
]

# Order matters: the CI lock is held to the runtime lock, so shared packages cannot differ.
LOCKS = (
    ("requirements.txt", []),
    ("requirements-ci.txt", ["--extra=dev", "--constraints=requirements.txt"]),
)


def main() -> None:
    for output, options in LOCKS:
        command = [*COMPILE, *options, *sys.argv[1:], f"--output-file={output}"]
        subprocess.run(command, cwd=SERVICE_DIR, check=True)


if __name__ == "__main__":
    main()
