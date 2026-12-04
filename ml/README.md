# looksy-ml

Lightweight Python package for Looksy research experiments.

## Included (Task 01)

- Configuration loading
- Dataset / experiment interfaces (stubs)
- Deterministic seeding utilities
- Shared contract parsing (Pydantic), compatible with `fixtures/contracts/v1`
- Experiment metadata schema for future checkpoints/results
- Placeholder package for synthetic gaze generation (`looksy_ml.synth`)

## Explicitly not included

- PyTorch / training loops
- Dataset downloads
- Paid Modal / Colab jobs
- ONNX Runtime

## Planned model track

```text
Webcam → Local Gaze Estimation → Uncertainty/Drift → GazeSwipeNet-G
      → Geometry-Aware Decoder → Text Output
```

Candidates: **TCN**, **Conformer-lite**, evaluated against a **geometric baseline**. None is selected yet.

## Usage

```bash
cd ml
uv sync --extra dev
uv run pytest
uv run ruff check .
```
