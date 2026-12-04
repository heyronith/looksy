# Gaze calibration (Task 03)

## What this is

Per-user **personalization** that maps MediaPipe-derived eye/face geometry to a
normalized **calibration plane**, then optionally into the keyboard plane.

It uses **ridge regression with a polynomial feature basis** on the CPU. That is
routine numerical fitting — **not** neural-network training, and not an excuse to
claim production gaze typing from a cursor demo.

## Observed vs inferred measurements

| Signal | Kind | Notes |
|--------|------|-------|
| Face / eye / iris landmark positions | Observed | From bundled Face Landmarker |
| Inter-ocular distance (image plane) | Observed | Scale proxy; not metric depth |
| Eye openness | Heuristic | `1 - eyeBlink*` blendshapes |
| Iris position inside eye corners (`u,v`) | Inferred geometry | Ratio along the eye segment — not an optical axis |
| Head pose yaw/pitch/roll | Inferred / experimental | From facial transform matrix |
| Predicted screen gaze | Inferred | Output of the fitted mapping |
| Heuristic quality score | Heuristic | Derived from validation error bands — **not** a calibrated probability |

## Pipeline

```text
FaceFeaturesV1
  → extractGazeFeatures (reject blink / no face / missing iris)
  → expandBasis (bias + linear + iris squares + selected crosses)
  → ridgeRegression → CalibrationModelV1
  → estimateGaze → calibration-plane point
  → screen CSS via plane bounds
  → keyboard-plane GazeSampleV1 (may leave [0,1]; never clamped into a key)
```

## Protocol

1. **Fit targets:** 9-point grid (optional 4 extras). Multiple valid samples per point.
2. **Validation targets:** 4 held-out points (`val-*`) — **not** used for fitting.
3. Report median / p90 error in normalized plane units, CSS pixels, and mean key-width units.
4. Compare against a **constant-center** baseline on the same validation samples.
5. Local save is **opt-in** (`localStorage`); video/landmarks are never uploaded.

## Display policy

Task 03 documents **single-display** behavior. If `screen.isExtended` is true or
the screen origin looks multi-monitor, calibration refuses rather than silently
using the wrong coordinate space.

## Limitations

- Webcam iris geometry is weakly related to true optical gaze.
- Head movement, glasses, lighting, and camera FOV dominate error.
- Affine maps are not assumed sufficient; the polynomial basis still cannot invent
  information the webcam does not capture.
- A visually pleasing cursor is **not** evidence of usable swipe typing.
