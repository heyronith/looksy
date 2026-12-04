from __future__ import annotations

import math

from pydantic import BaseModel, Field, ValidationInfo, field_validator, model_validator


def _require_finite(name: str, value: float) -> float:
    if not math.isfinite(value):
        raise ValueError(f"{name} must be finite")
    return value


class CoordinateSystemV1(BaseModel):
    space: str
    min: float
    max: float

    @field_validator("min", "max")
    @classmethod
    def _finite(cls, value: float, info: ValidationInfo) -> float:
        return _require_finite(str(info.field_name), value)

    @model_validator(mode="after")
    def _check(self) -> CoordinateSystemV1:
        if self.space != "normalized_top_left":
            raise ValueError("space must be 'normalized_top_left' for v1")
        if self.min >= self.max:
            raise ValueError("min must be < max")
        if self.min != 0.0 or self.max != 1.0:
            raise ValueError("coordinate_system for v1 must be [min=0.0, max=1.0]")
        return self


class KeyDefV1(BaseModel):
    id: str = Field(min_length=1)
    label: str
    x: float
    y: float
    width: float
    height: float

    @field_validator("x", "y", "width", "height")
    @classmethod
    def _finite(cls, value: float, info: ValidationInfo) -> float:
        return _require_finite(str(info.field_name), value)

    @model_validator(mode="after")
    def _positive_size(self) -> KeyDefV1:
        if self.width <= 0.0 or self.height <= 0.0:
            raise ValueError("width/height must be > 0")
        return self


class KeyboardLayoutV1(BaseModel):
    schema_version: int
    layout_id: str = Field(min_length=1)
    layout_version: int = Field(ge=1)
    coordinate_system: CoordinateSystemV1
    keys: list[KeyDefV1] = Field(min_length=1)

    @field_validator("schema_version")
    @classmethod
    def _schema_v1(cls, value: int) -> int:
        if value != 1:
            raise ValueError("schema_version must be 1")
        return value

    @model_validator(mode="after")
    def _unique_and_bounds(self) -> KeyboardLayoutV1:
        seen: set[str] = set()
        coord = self.coordinate_system
        for key in self.keys:
            if key.id in seen:
                raise ValueError(f"duplicate key id: {key.id}")
            seen.add(key.id)
            half_w = key.width / 2.0
            half_h = key.height / 2.0
            if key.x - half_w < coord.min or key.x + half_w > coord.max:
                raise ValueError(f"key {key.id} extends outside x bounds")
            if key.y - half_h < coord.min or key.y + half_h > coord.max:
                raise ValueError(f"key {key.id} extends outside y bounds")
        return self
