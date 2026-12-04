# Looksy

**Looksy** is an open-source, offline-first, AI-powered gaze-swipe keyboard for desktop.

Type by moving your eyes across an on-screen keyboard using an ordinary webcam. All webcam processing and inference run locally after installation. There is no web app and no browser extension.

> **Status:** Task 03 adds optional webcam gaze calibration and held-out accuracy reporting. AI swipe decoding and systemwide typing are **not** implemented. A calibration cursor is not proof of usable gaze typing.

## Features (planned)

- Windows, macOS, and Linux desktop support via [Tauri 2](https://tauri.app/)
- Dual-window UI: settings/calibration + floating gaze keyboard
- Local-only camera and model inference (ONNX Runtime later)
- Custom GazeSwipeNet-G decoder research track
- GPU training only via Modal or free Google Colab (never required on the user machine)

## Repository layout

```text
looksy/
├── apps/desktop/          # Tauri 2 + React + TypeScript shell
├── crates/looksy-core/    # Shared Rust contracts & keyboard logic
├── ml/                    # Python research / training package
├── fixtures/contracts/v1/ # Versioned JSON contract fixtures
├── docs/                  # Architecture, privacy, cost, roadmap
└── .github/workflows/     # CI validation
```

## Quick start (development)

### Prerequisites

- Node.js 20+
- Rust stable (1.77+)
- Python 3.10+ (3.11 recommended) with [`uv`](https://github.com/astral-sh/uv) or pip
- Platform deps for [Tauri](https://v2.tauri.app/start/prerequisites/)

### Desktop app

```bash
cd apps/desktop
npm install
npm run mediapipe:setup   # ensure local WASM + Face Landmarker model
npm run build             # frontend production build
npm run tauri dev         # launch desktop shell (dev)
```

Tracking uses the Settings window **Start tracking** control. Camera permission is requested only then; inference assets are bundled under `public/mediapipe/` (no CDN).

### Rust contracts

```bash
cargo test -p looksy-core
cargo fmt --check
cargo clippy -p looksy-core -- -D warnings
```

### Python research package

```bash
cd ml
uv sync --extra dev    # or: python -m pip install -e ".[dev]"
uv run ruff check .
uv run pytest
```

## Privacy & cost

- No camera/gaze telemetry uploads
- No mandatory cloud APIs at runtime
- Absolute project spending ceiling: **$100**
- Paid GPU training requires explicit authorization

See [docs/PRIVACY.md](docs/PRIVACY.md) and [docs/COST_POLICY.md](docs/COST_POLICY.md).

## License

Original Looksy code is licensed under [Apache-2.0](LICENSE). Third-party assets, datasets, and model weights remain under their own terms — see [docs/DATA_LICENSES.md](docs/DATA_LICENSES.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
