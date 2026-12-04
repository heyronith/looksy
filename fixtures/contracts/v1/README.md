# Contract fixtures v1

Canonical JSON examples for Looksy shared contracts. Rust (`looksy-core`) and Python (`looksy_ml`) tests both load these files.

## Conventions

| Topic | Rule |
|-------|------|
| Versioning | `schema_version: 1` on every document. Breaking changes require `v2` files + types. |
| Coordinates | Keyboard plane, origin top-left, `x` right, `y` down, values in `[0, 1]`. |
| Timing | `timestamp_ms` is session-monotonic milliseconds, not necessarily Unix epoch. |
| Missing values | Omit optional fields or use JSON `null`. Do not invent uncertainty/fixation. |
| Decode commitment | Candidates never imply auto-commit. `committed` stays false unless UX/policy sets it. |

## Files

- `gaze_sample_v1.json`
- `keyboard_layout_v1.json`
- `decode_result_v1.json`
- `decode_result_abstain_v1.json`
