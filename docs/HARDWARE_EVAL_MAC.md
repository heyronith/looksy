# Mac hardware evaluation checklist (Task 03)

Repeatable manual protocol. CI uses synthetic fixtures only — this checklist is
required before claiming real-webcam feasibility. **Do not invent numbers.**

## Setup

1. Single display (no extended desktop).
2. From repo root: `cd apps/desktop && npm run tauri -- dev`
3. Sit ~50–70 cm from the camera; face lit from the front.
4. **Start tracking**; grant camera; confirm live video + landmarks.

## Calibration (settling-aware)

1. Scroll so the calibration plane and Settings keyboard are both visible, then
   **do not move/resize** the window or panel during the run.
2. Start **9-point calibration**.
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
6. Optional: enable **Extra fit points**, recalibrate, note differences.
7. **Save locally** only if desired; confirm **Clear saved** works.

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

## Record table (fill only with measured values)

| Metric | Value |
|--------|-------|
| Date / machine | |
| Camera | |
| Validation n / rejected | |
| Median (plane / px / keys) | |
| p90 (plane / px / keys) | |
| Baseline center median | |
| Inference FPS / latency | |
| Head-move note | |
| Quality label | |
