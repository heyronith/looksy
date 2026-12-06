# looksy-ml

Lightweight Python package for Looksy research experiments.

## Included

- Configuration loading, seeds, contract parsing (`fixtures/contracts/v1`)
- Task 05.1 geometric decoder track:
  - Committed lexicon `data/lexicon_en_v1.tsv` (+ `LEXICON_NOTICE.md`)
  - Keyboard geometry in visual degrees (`looksy_ml.decoder.geometry`)
  - Gaze-swipe simulator (`looksy_ml.decoder.simulate`)
  - SHARK²-style decoder v1 (`looksy_ml.decoder.shark`)
  - Offline eval reports under `reports/`

## Explicitly not included

- PyTorch / training loops
- Automatic corpus downloads in CI (lexicon rebuild is offline-only)
- Paid Modal / Colab jobs
- ONNX Runtime

## Lexicon rebuild (offline only — never in CI)

```bash
cd ml
uv run python scripts/build_lexicon.py --corpus eng-all
# If eng-all exceeds the 3 GB gate (~4.8 GB), use fiction shards:
uv run python scripts/build_lexicon.py --corpus eng-fiction-all
```

## Decoder eval

```bash
cd ml
uv run python scripts/eval_decoder.py
```

## Usage

```bash
cd ml
uv sync --extra dev
uv run pytest
uv run ruff check .
```
