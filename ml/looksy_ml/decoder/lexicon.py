"""Committed lexicon loader (word → count / log-probability)."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path


def ml_root() -> Path:
    return Path(__file__).resolve().parents[2]


def default_lexicon_path() -> Path:
    """Prefer v2 (full eng-all); fall back to v1 for older checkouts."""
    v2 = ml_root() / "data" / "lexicon_en_v2.tsv"
    if v2.is_file():
        return v2
    return ml_root() / "data" / "lexicon_en_v1.tsv"


def lexicon_v1_path() -> Path:
    return ml_root() / "data" / "lexicon_en_v1.tsv"


def lexicon_v2_path() -> Path:
    return ml_root() / "data" / "lexicon_en_v2.tsv"


def default_notice_path() -> Path:
    return ml_root() / "data" / "LEXICON_NOTICE.md"


@dataclass(frozen=True)
class LexiconEntry:
    word: str
    count: int
    log_prob: float


class Lexicon:
    def __init__(self, entries: list[LexiconEntry]):
        if not entries:
            raise ValueError("lexicon is empty")
        self._entries = entries
        self._by_word = {e.word: e for e in entries}
        self.total_count = sum(e.count for e in entries)

    def __len__(self) -> int:
        return len(self._entries)

    def __contains__(self, word: str) -> bool:
        return word in self._by_word

    def get(self, word: str) -> LexiconEntry | None:
        return self._by_word.get(word)

    def log_prob(self, word: str) -> float:
        e = self._by_word.get(word)
        if e is None:
            return -50.0
        return e.log_prob

    def top_n(self, n: int) -> list[LexiconEntry]:
        return self._entries[:n]

    def words(self) -> list[str]:
        return [e.word for e in self._entries]


def load_lexicon(path: Path | None = None) -> Lexicon:
    path = path or default_lexicon_path()
    entries: list[LexiconEntry] = []
    with path.open(encoding="utf-8") as f:
        for line_no, line in enumerate(f, start=1):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) != 2:
                raise ValueError(f"{path}:{line_no}: expected word<TAB>count")
            word, count_s = parts
            if not word.isalpha() or word != word.lower():
                raise ValueError(f"{path}:{line_no}: word must be lowercase a–z")
            count = int(count_s)
            if count <= 0:
                raise ValueError(f"{path}:{line_no}: count must be positive")
            entries.append(LexiconEntry(word=word, count=count, log_prob=0.0))
    total = float(sum(e.count for e in entries))
    entries = [
        LexiconEntry(word=e.word, count=e.count, log_prob=math.log(e.count / total))
        for e in entries
    ]
    return Lexicon(entries)
