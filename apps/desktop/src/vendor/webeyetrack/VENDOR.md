Upstream: https://github.com/RedForestAI/WebEyeTrack
Vendored commit: 75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c
Imported path: js/src

## Allowed Looksy behavioural changes (Task 04.0)

- Removed upstream files for network/worker/webcam paths:
  - FaceLandmarkerClient.ts
  - WebEyeTrackProxy.ts
  - WebEyeTrackWorker.ts
  - WebcamClient.ts
  - typings/worker-loader.d.ts
- Kept MIT LICENSE in this folder.
- Rewired `WebEyeTrack` to use app-supplied `FaceLandmarkerResult` via:
  - `stepWithLandmarks(frame, result, timestampMs)`
  - no internal landmarker initialization or network fetches
- Removed click-based adaptation hooks and click TTL behavior
  (`handleClick`, `clickTTL`, `latestMouseClick`, `ptType: 'click'` pruning).
- Added `normPogRaw` to gaze result (post-affine, pre-Kalman) while preserving
  `normPog` (Kalman-smoothed).
- Added `normPogModel` = BlazeGaze output before the affine matrix (pre-affine,
  pre-Kalman), for offline mapping / fusion analysis.
- Added `getAffineMatrixFlat()` returning the fitted 2×3 affine as 6 numbers.
- Added runtime backend capture (`webgl` then `cpu` fallback) on `initialize`.
- Made `maxPoints` constructor-configurable (spike protocol uses 9 for adapt;
  25-point calib still shows record-only dots without calling adapt).
- `pruneCalibData` disposes tensors dropped beyond `maxPoints` (upstream leaked them).
- Changed BlazeGaze model loading path to local offline path:
  - `/models/blazegaze/model.json`
- Removed URL comments from vendored files to satisfy offline no-network checks.
- Added `dispose()` for Looksy lifecycle cleanup of calib/affine tensors.
- Extracted `buildCalibSupportBatch` / `disposeCalibSupportBatch` so adapt only
  disposes tensors created by `tf.concat` in that call (never stored `calibData`).
  Upstream never disposed concat batches; Looksy disposes concat-only to avoid leaks
  without the earlier mistaken dispose-of-stored-tensors bug.
- Restored upstream Adam inner fine-tuning loop in `adapt()` (defaults
  `stepsInner=1`, `innerLR=1e-5`, `tf.train.adam(innerLR, 0.85, 0.9, 1e-8)`),
  without the upstream `console.log` of loss; optimizer is disposed after use.

## Task 04.3a — crop-offset `stepWithLandmarks` (minimal)

- `prepareInput` / `stepWithLandmarks` accept optional
  `{ fullWidth, fullHeight, offsetX, offsetY }` when `frame` is an eye-region
  crop rather than the full camera buffer.
- Intrinsics + perspective use **full** frame dimensions; `obtainEyePatch`
  samples the crop with landmarks converted to crop-local pixels
  (`fullPx - offset`).
- `computeFaceOrigin3D` takes explicit full width/height (no longer reads
  `frame.width` / `frame.height` for reconstruction).
- BlazeGaze outputs use `await tensor.array()` instead of `arraySync()` so the
  WebEyeTrack module worker does not block on `dataSync`.
- `intrinsicsMatrixSet` is set `true` after the first full-frame intrinsics
  build (upstream left the flag false and rebuilt every frame; Looksy keeps
  full-frame intrinsics stable across crop frames).

## Full behavioural deviation list vs upstream 75fbd2f

### WebEyeTrack.ts
| Topic | Upstream | Vendored |
| --- | --- | --- |
| Face landmarker | Internal `FaceLandmarkerClient` in `step()` | App-supplied result via `stepWithLandmarks` |
| Clicks | `handleClick` + click TTL prune | Removed |
| `normPogRaw` | Absent | Present (post-affine, pre-Kalman) |
| `normPogModel` | Absent | Present (pre-affine BlazeGaze output) |
| `getAffineMatrixFlat` | Absent | Present (6 numbers or null) |
| Backend | Implicit tfjs default | Explicit webgl→cpu + `backend` field |
| `maxPoints` / `clickTTL` | Both constructor args | `maxPoints` only |
| Model init arg | `baseUrl` for landmarker+model | Offline `modelPath` for BlazeGaze only |
| `adapt` inner loop | Adam + `variableGrads` | Same (restored); no loss `console.log`; `opt.dispose()` |
| `adapt` tensor dispose | Does not dispose concat tensors | Disposes **concat-only** via helper; never stored calibData |
| `dispose()` | Absent | Present (Looksy cleanup) |
| `intrinsicsMatrixSet` | Flag never set true (recreates each frame) | Same as upstream (flag not set) |

### BlazeGaze.ts
| Topic | Upstream | Vendored |
| --- | --- | --- |
| Load path | `${origin}/web/model.json` | `/models/blazegaze/model.json` |
| console load logs | Present | Removed |
| Predict / freeze cnn_encoder | Same behaviour | Same |

### utils/*
| File | Difference |
| --- | --- |
| mathUtils.ts | Comment URL stripped; unused `pseudoInverse` / `ORIGIN_POINT_LOCATION` / `N` / `z` locals omitted; `refineDepthByRadialMagnitude` keeps unused `_alpha=0.5` for call-site parity; prefer-const style on euler destructure — **no numeric behaviour change** |
| safeSVD.ts | `any[]` → `unknown[]` typing only |
| filter.ts / misc.ts / vis.ts | Identical behaviour |

### types.ts / index.ts / FacemeshDatas.ts
| File | Difference |
| --- | --- |
| types.ts | Adds `normPogRaw`; drops unused FaceLandmarkerResult import |
| index.ts | Exports only WebEyeTrack + BlazeGaze (+ GazeResult type) |
| FacemeshDatas.ts | URL comments rewritten; data unchanged |

### Deleted upstream modules
FaceLandmarkerClient, WebEyeTrackProxy, WebEyeTrackWorker, WebcamClient, worker-loader typings — not used offline.
