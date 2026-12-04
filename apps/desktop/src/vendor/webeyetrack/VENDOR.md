Upstream: https://github.com/RedForestAI/WebEyeTrack
Vendored commit: 75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c
Imported path: js/src

Local changes in Looksy (Task 04.0):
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
- Removed click-based adaptation hooks and click TTL behavior.
- Added `normPogRaw` to gaze result (post-affine, pre-Kalman) while preserving `normPog` (Kalman-smoothed).
- Added runtime backend capture (`webgl` then `cpu` fallback).
- Made `maxPoints` constructor-configurable and used by spike protocol as 9.
- Changed model loading path to local offline path:
  - `/models/blazegaze/model.json`
- Removed URL comments from vendored files to satisfy offline no-network checks.

