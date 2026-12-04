from __future__ import annotations

from pydantic import BaseModel, Field, field_validator, model_validator


class DecodeCandidateV1(BaseModel):
    text: str = Field(min_length=1)
    score: float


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

    @model_validator(mode="after")
    def _consistency(self) -> DecodeResultV1:
        if self.confidence is not None and not (0.0 <= self.confidence <= 1.0):
            raise ValueError("confidence must be in [0, 1]")
        if self.abstain and self.committed:
            raise ValueError("cannot abstain and commit in the same result")
        if self.committed and not self.committed_text:
            raise ValueError("committed_text required when committed is true")
        return self
