# Repository structure notes

Task 01 follows the requested monorepo layout with these intentional deviations:

1. **Tauri convention:** The desktop frontend and Rust host live together under `apps/desktop/` with nested `src-tauri/`, matching `create-tauri-app` conventions instead of splitting UI and host into sibling packages.
2. **Cargo workspace root:** `Cargo.toml` at the repo root members `crates/looksy-core` and `apps/desktop/src-tauri` so shared contracts compile with the shell.
3. **Single frontend bundle, dual windows:** Both the settings and floating keyboard windows load the same Vite build and select UI via hash routes (`#/`, `#/keyboard`).
4. **No ONNX / PyTorch / opener plugin:** Heavyweight or network-oriented dependencies are deferred until required.
5. **CI is Linux-only** initially to conserve private-repo minutes; Windows/macOS packaging is not claimed as CI-verified.
6. **Canonical keyboard geometry** lives in `fixtures/contracts/v1/qwerty_us_layout_v1.json` and is consumed by Rust (`include_str!`), TypeScript (Vite alias `@looksy-fixtures`), and Python tests — the UI must not invent a second QWERTY layout.
