from __future__ import annotations

import json
from pathlib import Path

from looksy_ml.config import load_config
from looksy_ml.data import EmptyDataset
from looksy_ml.experiments import NoOpExperiment
from looksy_ml.seeds import derive_seeds, seed_python
from looksy_ml.synth import planned_synthetic_pipeline


def test_load_config(tmp_path: Path) -> None:
    path = tmp_path / "exp.json"
    path.write_text(
        json.dumps({"name": "smoke", "seed": 7, "tags": ["unit"]}),
        encoding="utf-8",
    )
    cfg = load_config(path)
    assert cfg.name == "smoke"
    assert cfg.seed == 7
    assert cfg.allow_paid_training is False


def test_seed_bundle_stable() -> None:
    a = derive_seeds(42)
    b = derive_seeds(42)
    assert a == b
    seeded = seed_python(42)
    assert seeded.master == 42


def test_noop_experiment() -> None:
    from looksy_ml.config import ExperimentConfig

    meta = NoOpExperiment(ExperimentConfig(name="noop", seed=1)).run()
    assert meta.experiment_name == "noop"
    assert meta.paid_compute_authorized is False
    assert len(EmptyDataset()) == 0
    assert "emit_GazeSampleV1_sequences" in planned_synthetic_pipeline()
