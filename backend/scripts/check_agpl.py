#!/usr/bin/env python3
"""AGPL-containment assertion for the production image (SPEC §10.1/§10.5-4).

The `prod` target must never contain pyswisseph (Swiss Ephemeris, AGPLv3).
This script runs the prod image's own Python with the network disabled and
asserts that:

1. ``import swisseph`` FAILS with ModuleNotFoundError (the oracle is absent),
2. ``import astrolabio.api.app`` SUCCEEDS (the image is otherwise sane).

Usage:
    python backend/scripts/check_agpl.py [IMAGE]

IMAGE defaults to ``astrolabio/web:latest`` (or $ASTROLABIO_PROD_IMAGE).
The container CLI defaults to ``docker`` (override with $DOCKER, e.g. podman).
Exit codes: 0 = containment holds, 1 = violation, 2 = tooling error.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys

DEFAULT_IMAGE = "astrolabio/web:latest"


def _run(docker: str, image: str, code: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [
            docker,
            "run",
            "--rm",
            "--network=none",
            "--entrypoint",
            "python",
            image,
            "-c",
            code,
        ],
        capture_output=True,
        text=True,
        check=False,
    )


def main() -> int:
    image = (
        sys.argv[1]
        if len(sys.argv) > 1
        else os.environ.get("ASTROLABIO_PROD_IMAGE", DEFAULT_IMAGE)
    )
    docker = os.environ.get("DOCKER", "docker")
    if shutil.which(docker) is None:
        print(f"ERROR: container CLI '{docker}' not found", file=sys.stderr)
        return 2

    probe = _run(docker, image, "import swisseph")
    if probe.returncode == 0:
        print(
            f"FAIL: AGPL violation — 'import swisseph' succeeded in {image}",
            file=sys.stderr,
        )
        return 1
    combined = probe.stderr + probe.stdout
    if "No module named" not in combined:
        print(
            f"FAIL: 'import swisseph' failed for an unexpected reason in {image}:\n"
            f"{combined.strip()}",
            file=sys.stderr,
        )
        return 1

    sanity = _run(docker, image, "import astrolabio.api.app; print('astrolabio-ok')")
    if sanity.returncode != 0 or "astrolabio-ok" not in sanity.stdout:
        print(
            f"FAIL: prod image sanity import failed in {image}:\n"
            f"{(sanity.stderr + sanity.stdout).strip()}",
            file=sys.stderr,
        )
        return 1

    print(f"OK: {image} cannot import swisseph (AGPL containment holds)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
