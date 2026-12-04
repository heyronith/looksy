from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field


class ExperimentConfig(BaseModel):
    """Lightweight experiment configuration (no training execution)."""

    name: str = Field(min_length=1)
    seed: int = 42
    data_root: Path | None = None
    notes: str | None = None
    tags: list[str] = Field(default_factory=list)
    # Reserved for authorized training backends only; never used by desktop.
    allow_paid_training: bool = False


def load_config(path: Path | str) -> ExperimentConfig:
    config_path = Path(path)
    raw: dict[str, Any] = json.loads(config_path.read_text(encoding="utf-8"))
    return ExperimentConfig.model_validate(raw)


def load_config_mapping(data: dict[str, Any]) -> ExperimentConfig:
    return ExperimentConfig.model_validate(data)
