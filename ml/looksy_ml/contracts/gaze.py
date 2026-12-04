from __future__ import annotations

import math

from pydantic import BaseModel, Field, ValidationInfo, field_validator, model_validator


def _require_finite(name: str, value: float) -> float:
    if not math.isfinite(value):
        raise ValueError(f"{name} must be finite")
    return value


class PositionalUncertaintyV1(BaseModel):
    sigma_x: float = Field(ge=0.0)
    sigma_y: float = Field(ge=0.0)

    @field_validator("sigma_x", "sigma_y")
    @classmethod
    def _finite(cls, value: float, info: ValidationInfo) -> float:
        return _require_finite(str(info.field_name), value)


class FixationInfoV1(BaseModel):
    is_fixation: bool
    duration_ms: int | None = Field(default=None, ge=0)


class GazeSampleV1(BaseModel):
    """Gaze point on the normalized keyboard plane (top-left origin).

    ``x``/``y`` must be finite and may fall outside ``[0, 1]`` (overshoot/drift).
    They are never silently clamped. ``confidence`` stays in ``[0, 1]``.
    """

    schema_version: int
    timestamp_ms: int = Field(ge=0)
    x: float
    y: float
    confidence: float
    uncertainty: PositionalUncertaintyV1 | None = None
    fixation: FixationInfoV1 | None = None

    @field_validator("schema_version")
    @classmethod
    def _schema_v1(cls, value: int) -> int:
        if value != 1:
            raise ValueError("schema_version must be 1")
        return value

    @field_validator("x", "y", "confidence")
    @classmethod
    def _finite_fields(cls, value: float, info: ValidationInfo) -> float:
        return _require_finite(str(info.field_name), value)

    @model_validator(mode="after")
    def _confidence_bounds(self) -> GazeSampleV1:
        if not (0.0 <= self.confidence <= 1.0):
            raise ValueError("confidence must be in [0, 1]")
        return self
