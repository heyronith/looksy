# Contract fixtures v1

Canonical JSON examples for Looksy shared contracts. Rust (`looksy-core`), Python (`looksy_ml`), and TypeScript (`apps/desktop`) all load these files.

## Conventions

| Topic | Rule |
|-------|------|
| Versioning | `schema_version: 1` on every document. Breaking changes require `v2` files + types. |
| Keyboard plane | Origin top-left, `x` right, `y` down. Keys stay inside `coordinate_system` `[min, max]` (typically `[0, 1]`). |
| Gaze coordinates | Finite normalized plane values; **may leave `[0, 1]`** for overshoot/drift. Never silently clamped. |
| Confidence | Always in `[0, 1]`. |
| Timing | `timestamp_ms` is session-monotonic milliseconds, not necessarily Unix epoch. |
| Missing values | Omit optional fields or use JSON `null`. Do not invent uncertainty/fixation. |
| Decode commitment | Candidates never imply auto-commit. `committed` stays false unless UX/policy sets it. |
| Non-finite numbers | NaN / ±Infinity are rejected for geometric values, uncertainty, confidence, and decode scores. |

See also [docs/COORDINATES.md](../../../docs/COORDINATES.md).

## Files

- `gaze_sample_v1.json` — in-plane sample with uncertainty/fixation
- `gaze_sample_overshoot_v1.json` — finite gaze outside `[0, 1]` (drift/overshoot)
- `keyboard_layout_v1.json` — minimal layout fragment (includes `coordinate_system`)
- `qwerty_us_layout_v1.json` — **canonical** full US QWERTY geometry (single source of truth)
- `decode_result_v1.json`
- `decode_result_abstain_v1.json`
