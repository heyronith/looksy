from __future__ import annotations

import math

import pytest
from pydantic import ValidationError

from looksy_ml.contracts import (
    DecodeResultV1,
    GazeSampleV1,
    KeyboardLayoutV1,
    load_contract_json,
)


def test_gaze_sample_fixture() -> None:
    sample = load_contract_json(GazeSampleV1, "gaze_sample_v1.json")
    assert sample.schema_version == 1
    assert sample.uncertainty is not None


def test_gaze_overshoot_fixture() -> None:
    sample = load_contract_json(GazeSampleV1, "gaze_sample_overshoot_v1.json")
    assert sample.x < 0.0
    assert sample.y > 1.0


def test_keyboard_layout_fixture() -> None:
    layout = load_contract_json(KeyboardLayoutV1, "keyboard_layout_v1.json")
    assert layout.layout_id == "qwerty_us"
    assert layout.coordinate_system.space == "normalized_top_left"
    assert layout.keys


def test_canonical_qwerty_layout_fixture() -> None:
    layout = load_contract_json(KeyboardLayoutV1, "qwerty_us_layout_v1.json")
    assert layout.schema_version == 1
    assert layout.layout_id == "qwerty_us"
    assert layout.coordinate_system.min == 0.0
    assert layout.coordinate_system.max == 1.0
    assert len(layout.keys) >= 30
    q = next(k for k in layout.keys if k.id == "key_q")
    assert q.width > 0
    assert math.isfinite(q.x)


def test_rejects_non_unit_coordinate_bounds() -> None:
    with pytest.raises(ValidationError):
        KeyboardLayoutV1(
            schema_version=1,
            layout_id="bad",
            layout_version=1,
            coordinate_system={"space": "normalized_top_left", "min": -1.0, "max": 1.0},
            keys=[
                {
                    "id": "a",
                    "label": "A",
                    "x": 0.5,
                    "y": 0.5,
                    "width": 0.1,
                    "height": 0.1,
                }
            ],
        )


def test_decode_result_fixture() -> None:
    result = load_contract_json(DecodeResultV1, "decode_result_v1.json")
    assert result.committed is False
    assert result.candidates[0].text == "hello"


def test_decode_abstain_fixture() -> None:
    result = load_contract_json(DecodeResultV1, "decode_result_abstain_v1.json")
    assert result.abstain is True
    assert result.candidates == []


def test_rejects_auto_commit_with_abstain() -> None:
    with pytest.raises(ValidationError):
        DecodeResultV1(
            schema_version=1,
            candidates=[],
            abstain=True,
            committed=True,
            committed_text="nope",
        )


def test_rejects_non_finite_decode_score() -> None:
    with pytest.raises(ValidationError):
        DecodeResultV1(
            schema_version=1,
            candidates=[{"text": "hi", "score": math.nan}],
            abstain=False,
            committed=False,
        )
