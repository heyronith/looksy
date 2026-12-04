# Architecture

Looksy is an offline-first desktop gaze-swipe keyboard. This document describes the Task 01 foundation and the planned processing pipeline.

## High-level pipeline (planned)

```text
Webcam
  → Local Gaze Estimation
  → Uncertainty / Drift Modeling
  → GazeSwipeNet-G (sequence model)
  → Geometry-Aware Decoder
  → Text Output
```

Neural candidates under evaluation (none selected yet):

- **TCN** (temporal convolutional network)
- **Conformer-lite**
- **Geometric baseline** (non-neural reference)

Training GPUs may be used only via Modal or free Google Colab. Production inference must run locally (planned: ONNX Runtime). ONNX is intentionally **not** a Task 01 dependency.

## Monorepo components

| Path | Role |
|------|------|
| `apps/desktop` | Tauri 2 shell + React UI |
| `crates/looksy-core` | Shared contracts, validation, keyboard layout helpers |
| `ml/looksy_ml` | Research package: config, seeds, contract parsing, experiment metadata |
| `fixtures/contracts/v1` | Versioned JSON fixtures shared by Rust and Python tests |

## Dual-window desktop architecture

Looksy is designed around **two** desktop interfaces:

### 1. Main settings window (`label: main`)

Full application surface for:

- Branding and development/demo status
- Calibration / personalization (future)
- Shortcuts, appearance, diagnostics (future)
- Status indicators (camera, calibration, AI decoder)
- Preview text and configuration entry points

Standard desktop window behavior (decorated, taskbar-visible, focusable).

### 2. Floating gaze keyboard (`label: keyboard`)

A separate Tauri window intended to appear beside the currently focused text input:

- Compact, resizable, always-on-top
- Visually consistent with the main app
- Designed to avoid stealing focus from the target application (`focus: false` at creation; show/hide APIs preferred over activation)
- Configurable systemwide shortcut for activation/dismissal (interface reserved; OS hooks later)
- Planned native adapters for caret-relative positioning and text insertion
- Fallback positioning when caret coordinates are unavailable
- Support for larger keys / alternate layouts when webcam accuracy requires them

Task 01 implements the **visual shell** and **window-management interfaces** (`show` / `hide` / `toggle`). It does **not** implement caret detection, systemwide text injection, or eye tracking.

### Frontend routing

A single Vite/React bundle serves both windows via hash routes:

- `#/` or `#/settings` → main settings UI
- `#/keyboard` → floating keyboard UI

This keeps one frontend build while allowing independent window chrome and lifecycle.

### Extensibility for platform adapters

Subsequent tasks should add platform-specific modules behind stable interfaces, for example:

```text
WindowManager        — show/hide/position keyboard window
CaretLocator         — query caret screen coordinates (per OS)
TextInjector         — insert committed text into the focused field
ShortcutRegistrar    — global hotkeys
GazePipeline         — local estimation + decode (offline)
```

Keep adapters out of React components; invoke them through Tauri commands so the UI stays portable.

## Shared data contracts (v1)

Versioned schemas live in Rust (`looksy-core`), Python (`looksy_ml.contracts`), and JSON fixtures:

- **GazeSampleV1** — timestamped normalized gaze point with confidence and optional uncertainty/fixation
- **KeyboardLayoutV1** — layout identity, coordinate system, key geometry
- **DecodeResultV1** — ranked candidates with scores; supports abstention; never auto-commits on a guess alone

Coordinate convention: keyboard plane with origin at the **top-left** of the active keyboard bounds, `x` rightward, `y` downward. For v1, `coordinate_system` **must** be `[0, 1]`. Layout keys remain inside that plane. Gaze samples use the same axes but may leave `[0, 1]` to represent overshoot/drift and must not be silently clamped. Image-space face landmarks (`FaceFeaturesV1`) are a separate coordinate space and are not keyboard gaze. See [COORDINATES.md](COORDINATES.md), [TRACKING.md](TRACKING.md), and `fixtures/contracts/v1/README.md`.

Canonical QWERTY geometry: `fixtures/contracts/v1/qwerty_us_layout_v1.json` (embedded by Rust, imported by TypeScript, validated by Python). The on-screen keyboard renders keys from layout centers/dimensions on a percentage-based plane container so resize preserves geometry.

Contracts intentionally do **not** encode a particular neural architecture.

## Runtime constraints

- Offline after install (no telemetry, no mandatory cloud APIs)
- Webcam frames stay on-device
- Absolute spending ceiling documented in `COST_POLICY.md`
