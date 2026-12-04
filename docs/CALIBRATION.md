# Gaze calibration (Task 03)

## What this is

Per-user **personalization** that maps MediaPipe-derived eye/face geometry to a
normalized **calibration plane**, then optionally into the Settings-window
keyboard plane.

It uses **ridge regression with a polynomial feature basis** on the CPU. That is
routine numerical fitting — **not** neural-network training, and not an excuse to
claim production gaze typing from a cursor demo.

## Sampling protocol

Timing uses a **single monotonic clock** (`performance.now` / `monotonicNow`).
Never mix with `Date.now()`.

For every fit and validation target:

1. Target becomes visible → `notifyTargetDisplayed` (UI after paint).
2. **Settling interval** (default 600 ms) — no samples accepted; snapshots report
   remaining settle time from the same clock.
3. Collect **unique**, timestamp-ordered observations with **minimum spacing**.
4. Reject blinks / missing face / missing iris / **stale frames** /
   **pre-settle capture timestamps** / **unstable** iris motion.
5. Retry resets settle; cancel clears the session without a model.

## Calibration-plane freeze

At session start the calibration-plane CSS bounds are **frozen**. Meaningful
move/resize during collection **invalidates** the run. After fitting, a later
plane drift only sets a warning — refreshing `getBoundingClientRect` does **not**
preserve physical gaze calibration. Recalibrate after moving the panel.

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
| `GazeSampleV1.uncertainty` | Reserved | **null** until held-out axis-wise estimates exist (train RMSE is not used) |

## Coordinate frames

| Frame | Status |
|-------|--------|
| Settings-window-local (viewport CSS / `getBoundingClientRect`) | Supported for research mapping |
| Desktop-global display pixels | **Unsupported** |
| Floating keyboard Tauri webview | **Unsupported** — Settings rects do not locate that window |

Keyboard geometry must use the active **`.keyboard-plane`** element (not a wrapper).
Bounds refresh on resize **and** scroll.

## Accuracy reporting

- Pixel errors: Δx/Δy in **calibration-plane CSS pixels** (norm × plane width/height).
- Key-width errors: pixel error ÷ **mean key width in Settings CSS pixels**
  (`mean(key.width) * keyboardPlane.width`). If that measurement is missing →
  **unavailable** (never invent a nominal normalized key width).

## Task 03.7 — Gaze signal audit

After Task 03.6 failed real-webcam feasibility, use **Start signal audit** (not
another λ sweep):

1. Start tracking so camera WxH is known — audit **freezes** that frame size.
2. Complete the interleaved randomized plan (fit + revisits + validation).
3. Review estimator rows: legacy v1 pipeline, v1-vs-v2 under the same regression,
   minimal iris (eyelid vs eye-width vertical), constant-center baseline,
   median/P90 in px and key widths, signed H/V bias.
4. Export aggregate signal-audit JSON (no biometrics). Raw FaceFeatures stay
   volatile and are cleared after analysis/cancel/fail.
5. Use defect-hypothesis notes to separate protocol defects from landmark limits.

`revisit-*` and `val-*` never enter fitting or featureNorm.

## Task 03.8 — Stable gaze estimator

After Task 03.7 (strong iris correlations; large V2 / revisit errors), use
**Start stable gaze**:

1. Start tracking so camera WxH is known — session freezes that frame size.
2. Complete early fit block → mid revisits → late block (same locations, later)
   → untouched `val-*`.
3. Compare: legacy v1 control vs eye-width UV + train-only z-score with
   independent-axis linear and standardized minimal affine (no poly / λ sweep).
4. Review early→late repeatability and head/eyelid drift covariates.
5. Export aggregate stable-gaze JSON only. Raw FaceFeatures cleared after analysis.

`late-*`, `revisit-*`, and `val-*` never enter fitting or UV standardization.

## Task 03.9 — Head-pose compensation

After Task 03.8 (better median, poor temporal stability), use **Start head-pose**:

1. Start tracking so camera WxH is known — session freezes that frame size.
2. Complete neutral train (`cal-*`), pose-diverse **train** blocks (`train-*` pitch±/yaw±), independent **test** blocks (`test-*`), late neutral repeat, then untouched `val-*`.
3. Follow on-screen head cues (operator prompts only). Achieved yaw/pitch is measured and reported; insufficient train pose span flags compensation as uninterpretable.
4. Compare UV-only vs UV+yaw/pitch affine trained on the **same** pose-diverse train set (neutral-only UV is a labeled diagnostic, not the primary control).
5. Review held-out accuracy, matched neutral→pose prediction shifts vs within-visit dispersion, and fixation-level sensitivity.
6. Export aggregate head-pose JSON only. Raw FaceFeatures cleared after analysis.

`test-*`, `late-*`, `revisit-*`, and `val-*` never enter fitting or feature norm.
No λ sweep and no adaptive correction from validation labels.

## Task 03.11 — Full-screen gaze feasibility

Use **Start fullscreen feasibility** after measuring and **confirming** physical
display width/height (mm), viewing distance (mm), and optional key width (mm):

1. Start tracking so camera WxH is known.
2. Native borderless fullscreen only (no browser fake fullscreen). Geometry is
   frozen only after confirmed fullscreen + a plane that fills the viewport.
3. Freeze: outer/inner size, decorations, DPR, camera — any change invalidates
   and restores the prior window. Cancel/retry/pose status live in the overlay.
4. Complete ≥10s iris jitter/drift at five positions (center + H/V), then
   pose-diverse train/test with matched-location neutral baselines and
   geometry-derived pitch signs (chin up → negative pitch), late neutral, and
   expanded held-out `val-*`.
5. Review UV-only vs UV+yaw/pitch (same train), ray-based degrees when geometry
   is supported, gain, repeatability, and matched pose shifts. Export aggregate
   JSON only.

**Signed pose smoke (required before a full trial):** with Orientation check
visible, from neutral verify each cue anatomically — chin up → negative pitch,
chin down → positive pitch, turn left → +yaw, turn right → −yaw
(YXZ / face toward camera). Hardware sign check 2026-12-04 (M4 MacBook Air):
chin up → −pitch, chin down → +pitch, turn left → +yaw, turn right → −yaw.
If a live sign is mirrored vs the cue table, stop and remap cues to the measured
sign before collecting; do not rely on axis-magnitude alone.

Exports include `poseConventionVersion` and `angularGeometry.quality`.
No λ sweep / neural training / Task 04.

## Task 03.10 — Head-pose geometry correction

Corrected Euler extraction from MediaPipe’s column-major facial transformation
matrix (`YXZ`: yaw=turn about Y, pitch=nod about X, roll=tilt about Z).

**Impact on previous experiments**

- Task 03.8 drift covariates that summarized `head_pose` yaw/pitch/roll used the
  pre-03.10 cyclic mislabeling (pure turn reported as pitch, etc.). Treat those
  head-pose covariate correlations as **invalid for axis-specific claims**.
- Task 03.9 head-pose compensation trained/evaluated on the same mislabeled
  channels. Aggregate exports remain historically useful for protocol/UV metrics,
  but **axis-specific compensation conclusions must be re-run** after 03.10.
- Saved calibrations with featureSchemaVersion below 3 are wiped on load (head-pose
  terms feed `yaw_norm` / `pitch_norm` / `roll_norm` in the feature vector).

Settings → Tracking shows a live **Orientation check** (nod / turn / tilt).

## Task 03.6 — Gaze feature correction

- **Gaze-centric iris u/v:** both eyes use image-relative axes (+u right, +v down)
  so conjugate movements agree in sign. These are **not** physical screen-gaze /
  optical-axis angles.
- **Camera aspect:** when tracking metrics expose frame width/height, eye geometry
  is computed in **pixel-equivalent** coordinates (isotropic). Absent frame size
  uses an explicit per-axis normalized convention (never `hypot` across mixed
  axes). Partial eyelid closure floors vertical scale vs eye width; degenerate
  lids fall back without amplifying noise.
- **Basis standardization:** expanded ridge features are z-scored from **train
  rows only**; stats persist on the model; near-zero variance uses an eps floor.
- **CV selection:** basis / λ / feature subset are ranked by leave-one-fit-target-out
  CV only. Incomplete candidates (failed/skipped folds) are ineligible. Final
  `val-*` held-out is never used for selection (exploratory label only). The best
  eligible candidate is exposed as `selectedCandidate` for the Run B selector.
- **Feature subset:** iris / head / combined persist on the model and are applied
  consistently at fit and prediction time.
- **Feature schema v3:** incompatible saved calibrations are invalidated on load
  (v2 and earlier cleared — head-pose Euler labelling changed in Task 03.10).
- **Rejection accounting:** session-tracked rejects (not only invalid stored rows)
  appear in accuracy reports and `rejectedSampleCount`.

## Task 03.5 — Accuracy diagnostics

Before starting, choose **basis**, **ridge λ**, and **feature subset** in the
Settings panel (default **polynomial · λ=0.08 · combined**). That configuration is
applied to the **actual** session fit and is labeled in the accuracy report,
diagnostics bundle, and export.

After a calibration completes, the Settings panel shows a **diagnostics** section
built only from held-out validation residuals (no camera frames recorded):

1. **Per-target summaries** — median error, signed H/V bias, prediction dispersion.
2. **Scatter** — intended fixation points vs predicted points (SVG; in-memory only).
3. **Geometry / feature hypotheses** — probes for axis swap, mirroring, iris sign
   flips, and left/right eye swaps. A winning hypothesis is a diagnostic signal,
   not an automatic fix.
4. **Model comparison** — affine vs polynomial × λ × subset grid scored by
   **fit-target CV** (eligible folds only). Held-out medians are exploratory labels.
   Apply an eligible candidate via the selector, then evaluate on a **fresh Run B**
   validation trial.
5. **Feature ablation / target-grouped CV** — iris/head/combined with fold
   success/attempt counts; exported in the aggregate JSON.
6. **Temporal smoothing probe** — per-target causal moving-average (history resets
   at target boundaries). `theoreticalLagMs` ≈ window/2 is filter lag theory, not
   measured processing delay. Fixation-only gains often **do not** transfer to
   continuous swipe decoding.
7. **Opt-in export** — native macOS Save dialog (Settings window only) writes
   aggregate statistics including `featureSchemaVersion`, `featureAblation`,
   `targetGroupedCv`, `selectedCandidate`, and CV model-compare rows. Success is
   shown only after the file is written. No video, landmarks, feature vectors,
   coefficients, normalization parameters, or sample-level `predictions` arrays.

`dataSource` on the diagnostic bundle is either `session_held_out` (real run) or
`synthetic_fixture` (CI). Never treat synthetic fixture wins as real-webcam
accuracy.

## Protocol targets

1. **Fit:** 9-point grid (optional 4 extras).
2. **Validation:** 4 held-out `val-*` points — not used for fitting.
3. Compare against a **constant-center** baseline on the same validation samples.
4. Local save is **opt-in**; video/landmarks are never uploaded.

## Limitations

- Webcam iris geometry is weakly related to true optical gaze.
- Real Mac webcam accuracy is **not** established by synthetic CI tests.
- A visually pleasing cursor is **not** evidence of usable swipe typing.
