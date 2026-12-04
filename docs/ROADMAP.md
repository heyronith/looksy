# Roadmap

High-level phases. Task 03 (calibration) is the current feature branch.

## Task 01 — Foundation (merged)

- Monorepo: Tauri desktop shell, Rust core, Python research package
- Dual-window UI shell (settings + floating keyboard)
- Versioned shared contracts + fixtures + CI
- Privacy, cost, license, and architecture documentation

## Task 02 — Webcam + landmarks (merged)

- Offline webcam capture and MediaPipe Face Landmarker diagnostics
- Bundled WASM/model assets; no runtime CDN

## Task 03 — Gaze calibration (this work)

- Feature extraction from `FaceFeaturesV1`
- Guided 9-point (+ optional) calibration with held-out validation
- Ridge / polynomial mapping → calibration plane → keyboard-plane `GazeSampleV1`
- Live diagnostic preview; local opt-in save; Mac hardware checklist

## Task 04+ (not started)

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
