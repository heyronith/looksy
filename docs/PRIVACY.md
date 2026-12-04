# Privacy

Looksy is designed to keep sensing and inference on the user’s machine.

## Guarantees we aim to uphold

- **No camera or gaze telemetry uploads** in the desktop application.
- **No mandatory cloud APIs** for typing or decoding.
- **No background analytics** SDKs in the Task 01 codebase.
- **No embedded credentials** in source control.
- Webcam frames and derived gaze data are processed **locally** (when those features exist).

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
