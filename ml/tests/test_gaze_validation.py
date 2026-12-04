from __future__ import annotations

import math

import pytest
from pydantic import ValidationError

from looksy_ml.contracts import GazeSampleV1


def test_accepts_overshoot_coordinates() -> None:
    sample = GazeSampleV1(
        schema_version=1,
        timestamp_ms=1,
        x=-0.08,
        y=1.15,
        confidence=0.55,
    )
    assert sample.x < 0.0
    assert sample.y > 1.0


def test_rejects_non_finite_coordinates() -> None:
    with pytest.raises(ValidationError):
        GazeSampleV1(
            schema_version=1,
            timestamp_ms=1,
            x=math.nan,
            y=0.5,
            confidence=0.5,
        )
    with pytest.raises(ValidationError):
        GazeSampleV1(
            schema_version=1,
            timestamp_ms=1,
            x=0.5,
            y=math.inf,
            confidence=0.5,
        )


def test_rejects_bad_confidence_and_uncertainty() -> None:
    with pytest.raises(ValidationError):
        GazeSampleV1(
            schema_version=1,
            timestamp_ms=1,
            x=0.5,
            y=0.5,
            confidence=1.2,
        )
    with pytest.raises(ValidationError):
        GazeSampleV1(
            schema_version=1,
            timestamp_ms=1,
            x=0.5,
            y=0.5,
            confidence=0.5,
            uncertainty={"sigma_x": math.nan, "sigma_y": 0.1},
        )
