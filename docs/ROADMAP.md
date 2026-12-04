# Roadmap

High-level phases. Only Task 01 is in scope for the current PR.

## Task 01 — Foundation (this work)

- Monorepo: Tauri desktop shell, Rust core, Python research package
- Dual-window UI shell (settings + floating keyboard)
- Versioned shared contracts + fixtures + CI
- Privacy, cost, license, and architecture documentation

## Task 02+ (not started)

- Local webcam capture path (still offline, no uploads)
- Gaze estimation prototypes and calibration UX
- Uncertainty / drift modeling hooks
- Synthetic gaze generation in `ml/looksy_ml/synth`
- Geometric baseline decoder
- TCN and Conformer-lite experiments (authorized training only)
- ONNX export and local inference wiring
- Platform caret positioning + text injection adapters
- Systemwide shortcut registration
- Packaged installers for Windows / macOS / Linux

## Explicit non-goals for early tasks

- Web application or browser extension
- Cloud inference
- Automatic paid GPU usage
- Claiming production-ready accessibility until validated with users
