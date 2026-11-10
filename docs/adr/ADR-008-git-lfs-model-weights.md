# ADR-008: Git LFS for model weights

**Status:** Accepted  
**Date:** 2026-11-10

## Context

MONAI model weights (`*.pt`, `*.pth`, `*.onnx`) can be hundreds of megabytes. Storing them in regular Git history would bloat the repository.

## Decision

Track model weight files using **Git LFS**. Only `.pt`, `.pth`, and `.onnx` files are tracked via LFS (see `.gitattributes`).

## Consequences

**Good:**
- Repository stays fast to clone
- Weights are versioned alongside the code that uses them
- Checksum verification is straightforward

**Bad / risks:**
- Requires Git LFS installed on every developer machine
- LFS storage costs money on some Git hosts — confirm quota with ICT
- Patient data must NEVER go through Git or LFS regardless — enforced by pre-commit hooks

## Note

Model metadata (version, checksum, training data description, evaluation metrics) is stored in `services/inference/weights/README.md` and in the `model_versions` database table.
