"""Fixation-aware decoder v2: SHARK² prune + DP fixation alignment."""

from __future__ import annotations

from dataclasses import dataclass

from .fixation_align import AlignParams, align_word
from .fixations import detect_fixations_from_trace
from .geometry import KeyCentreDegrees, letter_key_centres_deg
from .lexicon import Lexicon
from .shark import SharkDecoder, SharkParams
from .simulate import GazeTrace, collapse_duplicate_letters


@dataclass(frozen=True)
class DecoderV2Params:
    """Blend of fixation alignment, v1 score, and language model."""

    a_align: float = 0.45
    b_v1: float = 1.0
    lambda_lm: float = 0.12
    dispersion_deg: float = 5.0
    min_duration_ms: float = 100.0
    smooth_samples: int = 5
    align: AlignParams = AlignParams()
    v1_pool: int = 300
    top_k: int = 5
    shark: SharkParams = SharkParams()


@dataclass(frozen=True)
class DecoderV2Candidate:
    word: str
    score: float
    align_cost: float
    v1_score: float
    neg_log_prob: float


class DecoderV2:
    def __init__(
        self,
        lexicon: Lexicon,
        *,
        params: DecoderV2Params | None = None,
        keys: dict[str, KeyCentreDegrees] | None = None,
        candidate_words: list[str] | None = None,
        shark: SharkDecoder | None = None,
    ):
        self.lexicon = lexicon
        self.params = params or DecoderV2Params()
        self.keys = keys or letter_key_centres_deg()
        self.shark = shark or SharkDecoder(
            lexicon,
            params=self.params.shark,
            keys=self.keys,
            candidate_words=candidate_words,
        )

    def decode_trace(self, trace: GazeTrace) -> list[DecoderV2Candidate]:
        p = self.params
        # Widen v1 prune: take best `v1_pool` by geometric score.
        v1 = self.shark.decode_trace_topk(trace, top_k=p.v1_pool)
        if not v1:
            return []
        fixations = detect_fixations_from_trace(
            trace,
            min_duration_ms=p.min_duration_ms,
            dispersion_deg=p.dispersion_deg,
            smooth_samples=p.smooth_samples,
        )
        scored: list[DecoderV2Candidate] = []
        for c in v1:
            nlp = -self.lexicon.log_prob(c.word)
            n_keys = max(1, len(collapse_duplicate_letters(c.word)))
            if not fixations:
                # No usable dwells — fall back to v1 (LM already inside v1 score).
                align_cost = 0.0
                score = p.b_v1 * c.score
            else:
                ar = align_word(
                    fixations,
                    c.word,
                    self.keys,
                    params=p.align,
                    refine_bias=True,
                )
                # Length-normalize so under-detection does not prefer short words.
                align_cost = ar.cost / float(n_keys)
                score = p.a_align * align_cost + p.b_v1 * c.score + p.lambda_lm * nlp
            scored.append(
                DecoderV2Candidate(
                    word=c.word,
                    score=score,
                    align_cost=align_cost,
                    v1_score=c.score,
                    neg_log_prob=nlp,
                )
            )
        scored.sort(key=lambda x: x.score)
        return scored[: p.top_k]
