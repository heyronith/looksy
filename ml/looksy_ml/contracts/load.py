from __future__ import annotations

import json
from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


def repo_root() -> Path:
    """Return the monorepo root (…/looksy)."""
    return Path(__file__).resolve().parents[3]


def fixtures_dir() -> Path:
    return repo_root() / "fixtures" / "contracts" / "v1"


def load_contract_json(model: type[T], filename: str) -> T:
    path = fixtures_dir() / filename
    data = json.loads(path.read_text(encoding="utf-8"))
    return model.model_validate(data)
