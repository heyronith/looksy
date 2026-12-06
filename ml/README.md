# looksy-ml

Lightweight Python package for Looksy research experiments.

## Included

- Configuration loading, seeds, contract parsing (`fixtures/contracts/v1`)
- Task 05.1 / 05.2 geometric decoder track:
  - Lexicons: `data/lexicon_en_v1.tsv` (reference) and `data/lexicon_en_v2.tsv` (default)
  - Keyboard geometry in visual degrees (`looksy_ml.decoder.geometry`)
  - Gaze-swipe simulator (`looksy_ml.decoder.simulate`)
  - SHARK²-style decoder v1 (`looksy_ml.decoder.shark`)
  - Fixation I-DT + DP aligner decoder v2 (`looksy_ml.decoder.fixations`,
    `fixation_align`, `decoder_v2`)
  - Eval reports under `reports/`

## Explicitly not included

- PyTorch / training loops
- Automatic corpus downloads in CI (lexicon rebuild is offline-only)
- Paid Modal / Colab jobs
- ONNX Runtime

## Lexicon rebuild (offline only — never in CI)

```bash
cd ml
# v1 (Task 05.1): eng-all probed at ~4.791 GB (>3 GB gate) → used eng-fiction-all
uv run python scripts/build_lexicon.py --corpus eng-fiction-all --version 1

# v2 (Task 05.2): full eng-all with owner approval to exceed 3 GB
uv run python scripts/build_lexicon.py --corpus eng-all --version 2 --allow-over-budget
```

See `data/LEXICON_NOTICE.md` for SCOWL + Google Books CC BY 3.0 notices.

## Decoder eval

```bash
cd ml
uv run python scripts/eval_decoder.py   # v1 vs v2 on lexicon v2
```

Product target for gaze processing is **30 Hz** (engine work is Task 04.3).
Gate G3 (revised): primary top-1 ≥ 85% and top-3 ≥ 95% at 1× / 30 Hz;
secondary top-3 ≥ 90% at 1× / 15 Hz.

## Usage

```bash
cd ml
uv sync --extra dev
uv run pytest
uv run ruff check .
```
