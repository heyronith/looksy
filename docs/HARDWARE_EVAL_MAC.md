# Mac hardware evaluation checklist (Task 03 / 03.5 / 03.6 / 03.7)

Repeatable manual protocol. CI uses synthetic fixtures only — this checklist is
required before claiming real-webcam feasibility. **Do not invent numbers.**
Keep **synthetic** and **real-webcam** results in separate rows / reports.

Prior real-Mac gate (Task 03.6 still failed):
- Run A median **138.0 px** / p90 **181.8 px**
- Run B median **163.9 px** / p90 **226.1 px**
- Feasibility gate **failed**. **Do not** run another λ sweep — use Task 03.7
  signal audit next.

## Setup (lock seating and lighting)

1. Single display (no extended desktop).
2. From repo root: `cd apps/desktop && npm run tauri -- dev`
3. Sit ~50–70 cm from the camera; face lit from the front.
4. Note chair height, desk distance, and lamp position — **reuse for Run B**.
5. **Start tracking**; grant camera; confirm live video + landmarks.

## Run A — baseline calibration (current default model)

1. Scroll so the calibration plane and Settings keyboard are both visible, then
   **do not move/resize** the window or panel during the run.
2. Start **9-point calibration** (default polynomial ridge).
3. For each target: wait for **Settle …s** (~0.6s), then hold fixation until
   `Fixate · n/needed` completes. Do not rush during settle. If the plane moves,
   the session should invalidate — restart after keeping layout still.
4. Complete dashed **validation** targets the same way.
5. Record the accuracy report **verbatim**:
   - Calibration plane size (CSS px)
   - Validation n / rejected
   - Median & p90 (plane units and px)
   - Key-width line (`unavailable` or numeric)
   - Baseline center median
   - Inference FPS / latency
6. In **Accuracy diagnostics**, record:
   - Per-target bias / dispersion highlights
   - Best geometry hypothesis (if any Δ < −5 px)
   - Model-compare table (affine + λ sweep medians)
   - Feature ablation (iris / head / combined) CV vs held-out
   - Target-grouped CV median for combined
   - Smoothing probe: raw vs smoothed median + theoretical lag
   - Confirm **rejected** count is non-zero if any frames were rejected during collection
7. Optional: **Export diagnostics JSON** (numerical only). Do not attach video.
8. Optional: enable **Extra fit points**, recalibrate, note differences.
9. **Save locally** only if desired; confirm **Clear saved** works.

## Task 03.7 — Signal audit (preferred after 03.6 failure)

Do **not** pick a new λ from model-compare. Instead:

1. Start tracking; confirm camera WxH is shown.
2. Click **Start signal audit** (keeps seating/lighting locked).
3. Complete all targets including dotted **revisits** and dashed **validation**.
4. Record estimator medians / |dx| / |dy| / signed bias / baseline for:
   - v1 legacy pipeline
   - v1 features + v2 regression
   - v2 features + v2 regression
   - minimal iris eyelid-v vs eye-width-v
5. Note weak-axis / defect-hypothesis lines.
6. **Export signal audit JSON** (aggregate only).

## Task 03.8 — Stable gaze (after 03.7 findings)

1. Start tracking; confirm camera WxH is shown.
2. Click **Start stable gaze** (same seating/lighting lock).
3. Complete early block, mid revisits, late block, then validation.
4. Record held-out medians for legacy control, eye-width independent-axis, and
   eye-width standardized affine; note early→late prediction deltas and
   head/eyelid covariate correlations.
5. **Export stable-gaze JSON** (aggregate only). Do not start Task 04 / NN / cloud.

## Task 03.9 — Head-pose compensation

1. Start tracking; confirm camera WxH is shown. Optionally verify **Orientation check**
   (nod→pitch, turn→yaw, tilt→roll) after Task 03.10.
2. Click **Start head-pose** and follow neutral, pose-diverse train, then independent test cues.
3. Record held-out medians / matched pose shifts for pose-trained UV vs UV+yaw/pitch;
   confirm train pose coverage is sufficient before interpreting.
4. **Export head-pose JSON** (aggregate only). No Task 04 / NN / cloud.
   Re-run after Task 03.10 — pre-03.10 axis labels were wrong.

## Task 03.10 — Head-pose geometry smoke

1. Start tracking; face the camera near-neutral.
2. Nod (chin up/down) — pitch should dominate Orientation check.
3. Turn left/right — yaw should dominate.
4. Tilt ear to shoulder — roll should dominate.
5. Confirm no cloud calls; offline assets only.

## Task 03.11 — Fullscreen gaze feasibility

1. Measure display W/H (mm), viewing distance, optional key width; check **Confirm**.
2. Start tracking; **Start fullscreen feasibility** (native fullscreen only).
3. Wait for prepare→freeze; use in-overlay Cancel/Retry; hold ≥10s jitter (5 sites).
4. **Signed smoke:** confirm chin up/down and yaw left/right match Orientation
   check signs (chin up → −pitch, chin down → +pitch; turn left → +yaw, turn
   right → −yaw). Hardware-verified 2026-12-04 on M4 MacBook Air. Remap if
   mirrored before the full trial.
5. Export aggregate JSON. Confirm restore after invalidate/cancel. No Task 04 / NN.

## Run B — second Mac evaluation (same conditions)

Purpose: compare baseline vs a **candidate** basis/λ chosen from Run A’s
exploratory model-compare table under **identical** lighting and seating. Do not
change room lights, chair, or camera angle between runs.

**Important:** Run A model-compare scores are *exploratory model selection* on
that split. They are **not** an independent generalization estimate. Evaluate the
chosen candidate on a **fresh** Run B 4-target validation trial.

1. Keep the same machine, display, distance (~50–70 cm), and lamp setup as Run A.
2. Clear or overwrite the previous local model if needed so results are not mixed.
3. In the Settings calibration panel, set **Basis** and **Ridge λ** to the
   candidate from Run A (default remains polynomial λ=0.08). Confirm the label
   matches before starting.
4. Recalibrate fully (new fit + new held-out validation). Document the selected
   config (also shown in the accuracy report and diagnostics export).
5. Fill a **second** record table from Run B’s fresh validation metrics only.
6. Compare Run A vs Run B median / p90 / key-width / baseline — report only
   measured deltas. If nothing improved on real webcam, say so explicitly.
   Do **not** quote the Run A model-compare score as the Run B result.

## Mapping sanity (same-window only)

1. Confirm live preview lavender marker moves with gaze on the calibration plane.
2. Confirm keyboard-plane outline mapping uses the Settings `.keyboard-plane`
   (keys), not empty wrapper chrome.
3. Confirm UI copy states floating-keyboard / desktop-global mapping is unsupported.
4. Resize and scroll the Settings window; confirm markers still track (bounds refresh).

## Head movement

1. After a successful calibration, lean ~5–10 cm left/right while watching preview.
2. Note qualitative degradation only if observed — no fabricated metrics.

## Privacy / lifecycle

1. **Stop** tracking; confirm OS camera indicator clears.
2. No video/landmark upload expected.
3. Diagnostics export must remain aggregate statistics only (no frames,
   landmarks, or sample-level predicted coordinates).

## Record table — Run A (fill only with measured values)

| Metric | Value |
|--------|-------|
| Date / machine | |
| Camera | |
| Seating / lighting notes | |
| Validation n / rejected | |
| Median (plane / px / keys) | |
| p90 (plane / px / keys) | |
| Baseline center median | |
| Inference FPS / latency | |
| Best geometry hypothesis / Δ px | |
| Fit config used (basis / λ) | |
| Best exploratory model-compare row (selection only) | |
| Smoothing raw → smoothed / theoretical lag | |
| Head-move note | |
| Quality label | |

## Record table — Run B (same conditions; fresh validation of candidate)

| Metric | Value |
|--------|-------|
| Date / machine | |
| Fit config used (basis / λ) | |
| Validation n / rejected | |
| Median (plane / px / keys) | |
| p90 (plane / px / keys) | |
| Baseline center median | |
| Δ median vs Run A (px / keys) | |
| Inference FPS / latency | |
| Notes (do not reuse Run A selection score) | |
