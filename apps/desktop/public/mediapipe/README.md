# Bundled MediaPipe Face Landmarker assets

These files are loaded **locally** by the Looksy desktop app. Runtime inference never uses a CDN or remote model URL.

| File | Role |
|------|------|
| `PACKAGE_VERSION` | Exact `@mediapipe/tasks-vision` version the WASM was copied from |
| `wasm/` | MediaPipe Vision WASM + JS glue |
| `face_landmarker.task` | Face Landmarker float16 model |
| `SHA256SUMS` | SHA-256 digests of bundled binaries |

Refresh with:

```bash
cd apps/desktop
npm install
node scripts/setup-mediapipe.mjs
```

See `docs/DATA_LICENSES.md` and `docs/TRACKING.md` for license and redistribution notes.
