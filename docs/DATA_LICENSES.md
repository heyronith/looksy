# Data and Model Licenses

Original Looksy source code is licensed under **Apache-2.0** (see `LICENSE`).

Third-party datasets, pretrained weights, fonts, icons, and other assets remain under **their own license terms**. Do not assume Apache-2.0 covers them.

## Current status (Task 01)

| Asset | Status | License |
|-------|--------|---------|
| Source code (this repo) | Present | Apache-2.0 |
| Contract fixtures (`fixtures/contracts/v1`) | Synthetic, project-authored | Apache-2.0 |
| Gaze datasets | Not included | — |
| Model checkpoints / ONNX weights | Not included | — |

## Before adding data or weights

1. Record the source URL and license in this file.
2. Confirm redistribution is allowed for an open-source desktop app.
3. Prefer datasets and weights that can be publicly released.
4. Do not add automatic downloaders that pull restricted corpora in CI.
5. Keep large binaries out of git when possible; document fetch steps instead.

## Future GazeSwipeNet-G weights

When custom weights are trained, document:

- Training data license chain
- Checkpoint license for redistribution
- Whether ONNX exports are publicly releasable
