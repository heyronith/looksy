# Tracking (Task 02)

## Pipeline today

```text
Webcam (getUserMedia, video-only)
  → Local preview
  → MediaPipe Face Landmarker (CPU, bundled WASM + .task)
  → FaceFeaturesV1 (landmarks / eyes / iris / openness / head pose)
  → Settings diagnostics UI
```

**Not yet:** calibrated keyboard-plane gaze (`GazeSampleV1`), GazeSwipeNet-G, or system typing.

## Offline assets

Bundled under `apps/desktop/public/mediapipe/`:

- `@mediapipe/tasks-vision@0.10.21` WASM (`wasm/`)
- `face_landmarker.task` (float16 Face Landmarker)
- `SHA256SUMS` + `PACKAGE_VERSION`

Runtime loads `/mediapipe/...` from the app origin only. No CDN. No remote inference.

Refresh: `cd apps/desktop && npm run mediapipe:setup`

## Permissions

- Camera requested only when the user clicks **Start tracking**
- Microphone is never requested
- Tauri WebView permission handler allows `Camera` only; denies microphone and other kinds
- macOS: `NSCameraUsageDescription` in `src-tauri/Info.plist`

## Architecture notes

`TrackingController` owns camera + landmarker lifecycle and can later run while only the floating keyboard is visible. Settings hosts diagnostics; it is not a permanent runtime dependency for capture.

## Future calibration hook

Raw `FaceFeaturesV1` (image-normalized landmarks) will feed Task 03 calibration, which produces keyboard-plane `GazeSampleV1` estimates. Do not treat iris centers as screen gaze.
