# Roadmap

High-level phases. Task 03.11 (fullscreen gaze feasibility) is the current feature branch.

## Task 01 — Foundation (merged)

- Monorepo: Tauri desktop shell, Rust core, Python research package
- Dual-window UI shell (settings + floating keyboard)
- Versioned shared contracts + fixtures + CI
- Privacy, cost, license, and architecture documentation

## Task 02 — Webcam + landmarks (merged)

- Offline webcam capture and MediaPipe Face Landmarker diagnostics
- Bundled WASM/model assets; no runtime CDN

## Task 03 — Gaze calibration (merged)

- Feature extraction from `FaceFeaturesV1`
- Guided 9-point (+ optional) calibration with held-out validation
- Ridge / polynomial mapping → calibration plane → keyboard-plane `GazeSampleV1`
- Live diagnostic preview; local opt-in save; Mac hardware checklist

## Task 03.5 — Real-world accuracy diagnostics (merged)

- Per-target H/V bias / dispersion; intended-vs-predicted scatter (no video)
- Geometry / feature-sign hypothesis probes
- Affine vs polynomial + λ sweep on the same held-out protocol
- Optional temporal smoothing probe + latency documentation
- Opt-in statistics-only diagnostic export; second Mac eval protocol

## Task 03.6 — Gaze feature correction (merged)

- Gaze-centric binocular iris u/v (+ eyelid aspect scaling)
- Train-only basis standardization with persisted norms
- Iris / head / combined ablation + target-grouped CV (val held out)
- Feature schema v2 invalidates incompatible saves; fix rejection accounting
- Real-Mac feasibility **failed** — do not λ-sweep again; run signal audit

## Task 03.7 — Gaze signal audit (merged)

- Protocol / mapping / timestamp audit with frozen camera geometry
- Legacy v1 vs v2 features under identical regression; full v1 pipeline reproduction
- Minimal binocular iris affine (eyelid-v vs eye-width-v)
- Randomized interleaved revisits (incl. after validation) for drift
- Frame-level and per-fixation H/V correlations; signed bias; baseline center
- Aggregate-only export; volatile raw FaceFeatures cleared after analysis

## Task 03.8 — Stable gaze estimator (merged)

- Retain legacy v1 pipeline as control
- Eye-width-normalized binocular iris + train-only UV standardization
- Compare independent-axis linear (`x(u)`, `y(v)`) vs standardized minimal affine
- No polynomial expansion / λ sweep
- Time-separated early/late fixation blocks for repeatability
- Head-pose and eyelid openness as drift covariates (aggregates only)
- Untouched `val-*` evaluation; late/revisit never enter fit or norm
- Aggregate-only export; offline; volatile raw cleared after analysis

## Task 03.9 — Head-pose compensation (merged)

- Primary control/candidate: UV-only vs UV+yaw/pitch on identical pose-diverse train
- Pose-diverse `train-*` blocks + independent `test-*` + late neutral + untouched `val-*`
- Measure achieved yaw/pitch coverage; flag insufficient train span as uninterpretable
- Matched neutral→pose shifts vs within-visit dispersion; fixation-level sensitivity
- Preserve Task 03.7 protocol diagnostics; aggregate-only export
- **Pre-03.10 caveat:** Euler yaw/pitch/roll channels were cyclically mislabeled — treat 03.9 head-pose aggregates as provisional until re-run after 03.10

## Task 03.10 — Head-pose geometry correction (merged)

- Correct MediaPipe facial-matrix Euler labelling (YXZ: yaw=turn, pitch=nod, roll=tilt)
- Verify column-major matrix storage against `@mediapipe/tasks-vision@0.10.21`
- Synthetic identity / pure-axis / combined / malformed matrix tests
- Live orientation diagnostic (nod / turn / tilt) in Settings tracking
- Feature schema v3 invalidates incompatible saved calibrations
- Document impact on prior 03.8/03.9 head-pose-dependent results

## Task 03.11 — Full-screen gaze feasibility (this work)

- Borderless fullscreen calibration plane covering the keyboard operating area
- Freeze window position/size, DPR, camera resolution; invalidate on change
- 10s iris jitter/drift fixations at three screen positions
- Operator-entered physical display mm + viewing distance → angular error
- UV-only vs corrected UV+yaw/pitch on identical pose-diverse train
- Achieved-pose verification before accepting controlled-pose samples
- Spatial val + temporal repeatability; px / deg / key-width + per-fixation stats
- Hardened degenerate facial-matrix rejection; `poseConventionVersion` in exports
- Aggregate-only export; offline; held-out isolation
- **Do not** start Task 04 / neural training / paid GPU / polynomial λ sweeps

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
