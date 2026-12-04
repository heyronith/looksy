# Mac hardware evaluation checklist (Task 03)

Repeatable manual protocol. CI uses synthetic fixtures only — this checklist is
for a real webcam on macOS.

## Setup

1. Single display (disconnect or disable extended desktop).
2. Launch Looksy (`npm run tauri -- dev` from `apps/desktop`).
3. Sit ~50–70 cm from the camera; face lit from the front.
4. Start tracking; grant camera permission; confirm landmarks.

## Calibration

1. Start **9-point calibration**; keep head reasonably still.
2. Fixate each highlighted target until the sample counter finishes.
3. Complete the four **validation** targets (dashed).
4. Record the on-screen accuracy report:
   - Validation median / p90 (plane, px, key-widths)
   - Baseline center median
   - Inference FPS and latency
5. Optionally enable **Extra fit points** and recalibrate; note any change.
6. Click **Save locally** only if you want persistence; confirm Clear works.

## Live preview

1. After calibration, move your gaze across the preview plane.
2. Confirm the lavender marker is **predicted gaze**, distinct from raw iris text readouts.
3. If quality is marginal/insufficient, confirm the warning is visible.

## Head movement

1. Recollect or watch live preview while leaning ~5–10 cm left/right.
2. Note qualitative degradation (do not claim a number you did not measure).

## Privacy / lifecycle

1. Stop tracking; confirm the camera indicator clears.
2. Quit the app; confirm no unexpected network activity for video/landmarks.

## Record

| Metric | Value |
|--------|-------|
| Date / machine | |
| Camera | |
| Validation median (plane / px / keys) | |
| Validation p90 (plane / px / keys) | |
| Baseline center median | |
| Inference FPS / latency | |
| Head-move note | |
| Quality label | |
