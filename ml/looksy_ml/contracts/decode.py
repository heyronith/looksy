from __future__ import annotations

import math

from pydantic import BaseModel, Field, field_validator, model_validator


def _require_finite(name: str, value: float) -> float:
    if not math.isfinite(value):
        raise ValueError(f"{name} must be finite")
    return value


class DecodeCandidateV1(BaseModel):
    text: str = Field(min_length=1)
    score: float

    @field_validator("score")
    @classmethod
    def _finite_score(cls, value: float) -> float:
        return _require_finite("score", value)


class DecodeResultV1(BaseModel):
    """Decoder output. Candidates do not imply automatic text commitment."""

    schema_version: int
    candidates: list[DecodeCandidateV1] = Field(default_factory=list)
    confidence: float | None = None
    abstain: bool = False
    abstain_reason: str | None = None
    committed: bool = False
    committed_text: str | None = None

    @field_validator("schema_version")
    @classmethod
    def _schema_v1(cls, value: int) -> int:
        if value != 1:
            raise ValueError("schema_version must be 1")
        return value

    @field_validator("confidence")
    @classmethod
    def _finite_confidence(cls, value: float | None) -> float | None:
        if value is None:
            return value
        return _require_finite("confidence", value)

    @model_validator(mode="after")
    def _consistency(self) -> DecodeResultV1:
        if self.confidence is not None and not (0.0 <= self.confidence <= 1.0):
            raise ValueError("confidence must be in [0, 1]")
        if self.abstain and self.committed:
            raise ValueError("cannot abstain and commit in the same result")
        if self.committed and not self.committed_text:
            raise ValueError("committed_text required when committed is true")
        return self
