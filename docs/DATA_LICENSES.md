# Data and Model Licenses

Original Looksy source code is licensed under **Apache-2.0** (see `LICENSE`).

Third-party datasets, pretrained weights, fonts, icons, and other assets remain under **their own license terms**. Do not assume Apache-2.0 covers them.

## Current status

| Asset | Status | License / terms |
|-------|--------|-----------------|
| Source code (this repo) | Present | Apache-2.0 |
| Contract fixtures (`fixtures/contracts/v1`) | Synthetic, project-authored | Apache-2.0 |
| `@mediapipe/tasks-vision` 0.10.21 (JS/WASM) | Bundled under `apps/desktop/public/mediapipe/wasm` and `apps/collector/public/mediapipe/wasm` | Apache-2.0 ([npm](https://www.npmjs.com/package/@mediapipe/tasks-vision)) |
| MediaPipe Face Landmarker float16 model (`face_landmarker.task`) | Bundled (desktop + collector) | Apache-2.0 model card / MediaPipe model distribution ([source](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task)) |
| MacKenzie & Soukoreff (2003) phrase subset (10 phrases) | Embedded in `apps/collector/src/words/phrasesMackenzie.ts` | Paper © ACM; short evaluation phrases redistributed for research text-entry evaluation only — see collector README |
| SCOWL word lists (lexicon vocabulary) | Used offline to build `ml/data/lexicon_en_v{1,2}.tsv` | See `ml/data/LEXICON_NOTICE.md` (Kevin Atkinson / SCOWL copyrights) |
| Google Books Ngram English 1-grams (lexicon frequencies) | Used offline: v1=`eng-fiction-all`, v2=`eng-all` (owner-approved) | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); see `ml/data/LEXICON_NOTICE.md` |
| WebEyeTrack TypeScript port (`apps/desktop/src/vendor/webeyetrack`; collector uses TF-free eye-patch subset) | Vendored | MIT (upstream WebEyeTrack) |
| Looksy collector static app (`apps/collector`) | Present | Apache-2.0 app code; no BlazeGaze weights; no uploads |
| BlazeGaze weights (`apps/desktop/public/models/blazegaze`) | Bundled | Distributed under MIT by upstream; trained on MPIIFaceGaze / GazeCapture / EyeDiap / EOTT — **commercial status unresolved** (roadmap Task 07.2) |
| Gaze datasets | Not included | — |
| GazeSwipeNet-G / ONNX weights | Not included | — |

### MediaPipe redistribution notes

- Looksy vendors the WASM glue/binaries from the npm package version pinned in `PACKAGE_VERSION`.
- The `.task` model is downloaded at **asset setup / build time** (or committed after setup) and served locally at runtime.
- SHA-256 digests are recorded in `apps/desktop/public/mediapipe/SHA256SUMS`.
- Users of Looksy binaries receive these third-party components under their Apache-2.0 terms; retain notices when redistributing.

### Lexicon redistribution notes

- `ml/data/lexicon_en_v1.tsv` (reference) and `lexicon_en_v2.tsv` (default) are aggregate word→count tables. Rebuild with `ml/scripts/build_lexicon.py` (offline only; CI must never download corpora).
- Retain `ml/data/LEXICON_NOTICE.md` when redistributing either lexicon.
- Task 05.3 bundles a copy for the desktop decoder worker at `apps/desktop/public/decoder/lexicon_en_v2.tsv` (+ `LEXICON_NOTICE.md`). Same license chain; no network fetch at runtime.

### WebEyeTrack / BlazeGaze notes

- WebEyeTrack code is MIT-licensed upstream; Looksy’s vendored copy keeps that license.
- BlazeGaze weights are redistributed under MIT by the WebEyeTrack project, but training corpora include datasets whose commercial terms are not fully resolved for Looksy’s shipping app — tracked in roadmap Task 07.2.

## Before adding data or weights

1. Record the source URL and license in this file.
2. Confirm redistribution is allowed for an open-source desktop app.
3. Prefer datasets and weights that can be publicly released.
4. Do not add automatic downloaders that pull restricted corpora in CI.
5. Keep large binaries documented with hashes; prefer reproducible setup scripts.

## Future GazeSwipeNet-G weights

When custom weights are trained, document:

- Training data license chain
- Checkpoint license for redistribution
- Whether ONNX exports are publicly releasable
