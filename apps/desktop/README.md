# Looksy desktop

Tauri 2 + React + TypeScript shell for Looksy.

## Windows

| Label | Purpose |
|-------|---------|
| `main` | Settings / diagnostics / demo preview |
| `keyboard` | Floating always-on-top gaze keyboard shell |

Hash routes: `#/` (settings), `#/keyboard`.

## Commands

```bash
npm install
npm run typecheck
npm run lint
npm run build
npm run tauri dev
```

Task 01 does not implement eye tracking, caret docking, or OS text injection.
