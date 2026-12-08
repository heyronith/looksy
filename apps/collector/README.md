# Looksy collector (Task 06.0)

Public static page for eye-typing data collection. All data stays in the browser until the participant downloads a ZIP. No analytics; no network calls except loading the page and MediaPipe model files.

**Pages URL (after deploy):** https://heyronith.github.io/looksy/

## Consent

See the in-app consent screen (version `06.0`).

## Phrases

Ten phrases from MacKenzie & Soukoreff (2003), *Phrase sets for evaluating text entry techniques* (CHI EA). ACM holds copyright on the paper; the short evaluation phrases are included for research text-entry evaluation only (`src/words/phrasesMackenzie.ts`).

## Develop

```bash
cd apps/collector
npm ci
npm run dev
```

## Test

```bash
npm test                 # geometry, word lists, dry-run ZIP path
COLLECTOR_WRITE_ARTIFACTS=1 npm test
```

Live webcam Hz ≥27 cannot be verified in CI (no camera). The dry-run reports a synthetic `medianFrameHz` field.

## Build / Pages

```bash
GITHUB_PAGES=1 npm run build
```
