# Privacy

Looksy is designed to keep sensing and inference on the user’s machine.

## Guarantees we aim to uphold

- **No camera or gaze telemetry uploads** in the desktop application.
- **No mandatory cloud APIs** for typing, tracking, or decoding.
- **No background analytics** SDKs.
- **No embedded credentials** in source control.
- Webcam frames and landmarks are processed **locally** with bundled MediaPipe assets.
- Camera access is **user-initiated** (Start tracking). Capture stops on Stop / dispose.
- **No default persistence** of biometric landmarks or video.
- Calibration coefficients may be stored in **local** browser storage **only** after an explicit Save action. Clearing is user-initiated. No upload of video, landmarks, or calibration blobs.
- **Eye-swipe keyboard calibration** (Task 05.3i) may also be stored as a JSON file in the Tauri **app-data** directory after a successful in-keyboard G/Q/M check. That file contains only: the 6-number wet_refit affine, plane bounds, physical display mm, camera resolution, app version, timestamps, and aggregate median errors (refresh / G/Q/M). It does **not** store images, eye patches, landmarks, or per-frame gaze. Users can delete it from Settings.
- **Swipe lab export** (Task 05.4) is aggregate by default (per-word ranks, top-1/top-3, latencies, affine snapshots, medians). An optional checkbox, **Include swipe gaze traces (screen points only)** (off by default), adds each swipe’s smoothed gaze points as `{ tMs, xDeg, yDeg }` plus the target word — nothing else. Opt-in traces never include frames, landmarks, eye patches, or head data. The aggregate export guard still bans biometric field names.
- **Swipe lab v2 export** (Task 05.6) is aggregate by default (measured/default variant top-1/top-3 by length, glance-check σ/bias, heat-map off/on splits, per-word duration/fixation/rank). An optional checkbox adds screen-point traces `{ tMs, xDeg, yDeg }` only — no frames, landmarks, eye crops, or head pose. The same aggregate export guard applies.
- **Glance lab export** (Task 05.5 / 05.5a) is aggregate by default (bias, robust σ, nearest-key rates, bias maps, distance stats, camera resolution, calibration median, median render delay, arrival-curve bin medians). An optional checkbox, **Include per-glance records** (off by default), adds each glance’s `{ targetKey, dxDeg, dyDeg, nearestKey, distanceMm, block, widthMode }` plus optional `arrivalBins` — no camera frames, face mesh, eye crops, iris landmarks, or head pose. The same aggregate export guard applies.
- Opt-in **diagnostics export** uses a native Save dialog from the trusted
  Settings window only (not the floating keyboard). It writes aggregate
  calibration statistics only (counts, median errors, biases, dispersion,
  model-compare rows, hypothesis scores). It does **not** include video frames,
  raw landmark streams, feature vectors, or sample-level predicted gaze
  coordinates. Scatter points used in the UI stay in volatile memory and are
  stripped before serialization. Success feedback appears only after the file is
  actually written.
- Microphone access is **never** requested.

## Training vs production

| Activity | Where it runs | Network |
|----------|---------------|---------|
| Production inference | User device | Not required after install |
| Model training / experiments | Modal or free Google Colab only | Training-time only; not part of the desktop app |

Modal and Colab are **training-only** services. They must not be wired into the shipped keyboard path.

## Data handling notes

- Contract fixtures under `fixtures/` are synthetic and contain no personal data.
- Future datasets must be documented in `DATA_LICENSES.md` before inclusion.
- Do not add automatic dataset downloads to CI or app startup.

## Reporting concerns

If you discover a privacy regression (unexpected network call, telemetry, credential leak), open an issue or PR with reproduction steps and treat it as high priority.
