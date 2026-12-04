from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from .config import ExperimentConfig


class ExperimentMetadata(BaseModel):
    """Metadata schema for checkpoints and experiment results."""

    experiment_name: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    seed: int
    git_commit: str | None = None
    model_family: str | None = Field(
        default=None,
        description="e.g. tcn, conformer_lite, geometric_baseline — unset until selected",
    )
    dataset_id: str | None = None
    metrics: dict[str, float] = Field(default_factory=dict)
    checkpoint_path: Path | None = None
    notes: str | None = None
    paid_compute_authorized: bool = False
    tags: list[str] = Field(default_factory=list)


class Experiment(ABC):
    """Experiment interface. Implementations must not auto-launch paid jobs."""

    def __init__(self, config: ExperimentConfig) -> None:
        self.config = config

    @abstractmethod
    def run(self) -> ExperimentMetadata:
        raise NotImplementedError


class NoOpExperiment(Experiment):
    """Records metadata only — used to prove the interface without training."""

    def run(self) -> ExperimentMetadata:
        if self.config.allow_paid_training:
            raise RuntimeError(
                "Paid training is disabled in Task 01. "
                "Unset allow_paid_training and obtain authorization before enabling."
            )
        return ExperimentMetadata(
            experiment_name=self.config.name,
            seed=self.config.seed,
            notes=self.config.notes,
            tags=list(self.config.tags),
            paid_compute_authorized=False,
            metrics={},
        )


def metadata_to_jsonable(meta: ExperimentMetadata) -> dict[str, Any]:
    return meta.model_dump(mode="json")
