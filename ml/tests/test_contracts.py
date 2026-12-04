from __future__ import annotations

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
    assert 0.0 <= sample.x <= 1.0
    assert sample.uncertainty is not None


def test_keyboard_layout_fixture() -> None:
    layout = load_contract_json(KeyboardLayoutV1, "keyboard_layout_v1.json")
    assert layout.layout_id == "qwerty_us"
    assert layout.keys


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
