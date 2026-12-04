from __future__ import annotations

from pydantic import BaseModel, Field, field_validator, model_validator


class PositionalUncertaintyV1(BaseModel):
    sigma_x: float = Field(ge=0.0)
    sigma_y: float = Field(ge=0.0)


class FixationInfoV1(BaseModel):
    is_fixation: bool
    duration_ms: int | None = Field(default=None, ge=0)


class GazeSampleV1(BaseModel):
    """Gaze point on the normalized keyboard plane (top-left origin)."""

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

    @model_validator(mode="after")
    def _bounds(self) -> GazeSampleV1:
        for name, value in (("x", self.x), ("y", self.y), ("confidence", self.confidence)):
            if not (0.0 <= value <= 1.0):
                raise ValueError(f"{name} must be in [0, 1]")
        return self
