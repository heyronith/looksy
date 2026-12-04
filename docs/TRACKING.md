# Tracking (Task 02)

## Pipeline today

```text
Webcam (getUserMedia, video-only)
  → Local preview (object-fit: cover + mirror)
  → Delivered-frame clock (requestVideoFrameCallback / currentTime fallback)
  → MediaPipe Face Landmarker (CPU, bundled WASM + .task)
  → FaceFeaturesV1 (landmarks / eyes / iris / openness / head pose*)
  → Settings diagnostics UI
```

\* Head-pose Euler angles (Task 03.10) are **experimental proxies** from the facial
  transformation matrix using corrected YXZ labelling (yaw=turn, pitch=nod,
  roll=tilt). Not calibrated optical-gaze measurements. The matrix is MediaPipe’s
  flat **column-major** 4×4 (`@mediapipe/tasks-vision@0.10.21`).

**Not yet:** calibrated keyboard-plane gaze (`GazeSampleV1`), GazeSwipeNet-G, or system typing.

## Metrics

| Metric | Meaning |
|--------|---------|
| Camera FPS | Count of **newly delivered** media frames in the last ~1s via `requestVideoFrameCallback` (`presentedFrames`) when available; otherwise advances of `video.currentTime`. **Not** `requestAnimationFrame` ticks. |
| Inference FPS | Count of MediaPipe `detectForVideo` calls in the last ~1s (throttled; skips when no new frame). |
| Inference latency | Synchronous wall time of one `detectForVideo` call (ms). |

Duplicate / unchanged frames are not inferred again.

## Preview geometry

The preview uses CSS `object-fit: cover` and horizontal mirroring. Landmark overlay points are mapped with the same cover-fit scale/crop (`previewGeometry.ts`) and then mirrored, so 4:3 and 16:9 cameras stay aligned when the box aspect differs from the frame.

## Offline assets

Bundled under `apps/desktop/public/mediapipe/`:

- `@mediapipe/tasks-vision@0.10.21` WASM (`wasm/`)
- `face_landmarker.task` (float16 Face Landmarker)
- `SHA256SUMS` + `PACKAGE_VERSION`

Runtime loads `/mediapipe/...` from the app origin only. No CDN. No remote inference.

Refresh: `cd apps/desktop && npm run mediapipe:setup`

## Permissions

- Camera requested only when the user clicks **Start tracking** in Settings (`main` window)
- Microphone is never requested
- Tauri: `main` webview may allow `PermissionKind::Camera` only; floating `keyboard` webview **denies all** media permissions
- Label check (`webview.label() == "main"`) is an extra guard; this is not a full remote-origin ACL (the app does not load untrusted URLs)
- macOS: `NSCameraUsageDescription` in `src-tauri/Info.plist`

### Platform notes

| Platform | Notes |
|----------|--------|
| macOS | WKWebView media capture permission + Info.plist; grant via system prompt on first Start |
| Windows | WebView2 `PermissionRequested`; main-only handler applies |
| Linux | WebKitGTK permission-request; main-only handler applies |

## Lifecycle / cancellation

`TrackingController` uses a monotonic `runId`. Stop/Dispose increments it so late `landmarker.init()`, `getUserMedia`, or device enumeration cannot resume tracking. Late MediaStreams are stopped immediately.

Unexpected webcam loss is detected via the video track’s `ended` event (not only inside a frame callback). Intentional Stop/Dispose detaches that listener before `track.stop()`, so teardown does not surface a false `device_error`.

## Manual smoke checklist

1. Launch Looksy Settings; click **Start tracking**; grant camera.
2. Confirm live video + face/eye/iris landmarks.
3. Note Camera FPS, Inference FPS, Inference latency (should be plausible, not a flat 60 from rAF).
4. Move head / blink; landmarks and eye openness should respond. Use **Orientation
   check**: nod→pitch, turn→yaw, tilt→roll (camera-space signs; preview is mirrored).
5. **Stop**; confirm OS camera-in-use indicator clears.
6. **Start** again successfully.
7. Deny permission (or reset OS privacy) and confirm a clear error state.
8. Disconnect network and repeat Start (bundled assets only).

## Architecture notes

`TrackingController` owns camera + landmarker lifecycle and can later run while only the floating keyboard is visible. Settings hosts diagnostics; it is not a permanent runtime dependency for capture. The keyboard window still must not receive camera permission by default.

## Calibration hook (Task 03)

Raw `FaceFeaturesV1` feeds `extractGazeFeatures` (using the same camera frame
width/height as live inference when available) → settle/spaced fixation sampling →
ridge calibration → same-window Settings keyboard-plane `GazeSampleV1` when mapped
(see `docs/CALIBRATION.md`). Floating-keyboard / desktop-global mapping is unsupported.
Uncertainty is null until held-out estimates exist. Do not treat raw iris centers as screen gaze.
