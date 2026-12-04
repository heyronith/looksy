# Contributing to Looksy

Thanks for helping build an offline-first gaze keyboard.

## Principles

1. **Offline at runtime.** Do not add mandatory network calls to the desktop app.
2. **No secret or paid surprise.** Never commit credentials. Never trigger paid GPU jobs without explicit authorization.
3. **Contracts first.** Shared schemas in `fixtures/contracts/v1/` are the source of truth for Rust/Python interoperability.
4. **Honest UX.** Do not claim eye tracking, decoding, or system typing works until it does.
5. **Keep it light.** Avoid premature abstractions and heavyweight dependencies (including ONNX Runtime) until needed.

## Development workflow

1. Branch from `main` with a descriptive name (`feat/…`, `fix/…`, `docs/…`).
2. Implement and run the relevant checks locally.
3. Open a pull request. Do not enable auto-merge.
4. Wait for CI and research-lead review before merging.

## Required checks (as applicable)

| Area | Commands |
|------|----------|
| Rust | `cargo fmt --check`, `cargo clippy -p looksy-core -- -D warnings`, `cargo test -p looksy-core` |
| TypeScript | `cd apps/desktop && npm ci && npm run lint && npm run build` |
| Python | `cd ml && ruff check . && pytest` |

CI runs a minimal Linux validation workflow on pull requests and `workflow_dispatch`.

## Dual-window notes

Looksy uses two Tauri windows (`main` settings + `keyboard` floating shell). Prefer extending the window-management interfaces in `apps/desktop/src-tauri` rather than restructuring the React UI when adding platform adapters later.

## License

By contributing, you agree that your contributions are licensed under Apache-2.0 unless stated otherwise.
