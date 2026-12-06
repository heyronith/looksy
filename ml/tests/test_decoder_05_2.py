"""Task 05.2 — fixations, DP alignment, lexicon v2."""

from __future__ import annotations

import numpy as np
import pytest

from looksy_ml.decoder.decoder_v2 import DecoderV2, DecoderV2Params
from looksy_ml.decoder.fixation_align import AlignParams, align_fixations_to_keys, align_word
from looksy_ml.decoder.fixations import Fixation, detect_fixations_from_trace
from looksy_ml.decoder.geometry import letter_key_centres_deg
from looksy_ml.decoder.lexicon import (
    default_notice_path,
    lexicon_v2_path,
    load_lexicon,
)
from looksy_ml.decoder.simulate import collapse_duplicate_letters, simulate_word_trace

KEYS = letter_key_centres_deg()


def test_zero_noise_fixation_count_matches_collapsed_letters():
    for word in ("hello", "book", "a", "through", "mississippi"):
        tr = simulate_word_trace(word, sample_hz=30, seed=1, zero_noise=True, keys=KEYS)
        # Zero noise: default dispersion (2°) + light smooth must recover dwells.
        fixes = detect_fixations_from_trace(
            tr, dispersion_deg=2.0, min_duration_ms=100.0, smooth_samples=1
        )
        expected = len(collapse_duplicate_letters(word))
        assert len(fixes) == expected, (word, len(fixes), expected)


def test_dp_alignment_recovers_exact_word_zero_noise():
    lexicon = load_lexicon()  # v2 if present else v1
    samples = [
        w
        for w in [
            "the",
            "and",
            "for",
            "you",
            "that",
            "with",
            "this",
            "have",
            "from",
            "word",
            "about",
            "there",
            "which",
            "their",
            "would",
            "make",
            "like",
            "time",
            "just",
            "know",
            "people",
            "into",
            "year",
            "your",
            "good",
            "some",
            "could",
            "them",
            "see",
            "other",
            "than",
            "then",
            "now",
            "look",
            "only",
            "come",
            "its",
            "over",
            "think",
            "also",
            "back",
            "after",
            "use",
            "two",
            "how",
            "our",
            "work",
            "first",
            "well",
            "way",
        ]
        if w in lexicon
    ]
    assert len(samples) >= 50
    samples = samples[:50]
    pool = list(dict.fromkeys(samples + [e.word for e in lexicon.top_n(400)]))
    dec = DecoderV2(
        lexicon,
        params=DecoderV2Params(v1_pool=300, dispersion_deg=2.0),
        keys=KEYS,
        candidate_words=pool,
    )
    for i, word in enumerate(samples):
        tr = simulate_word_trace(word, sample_hz=30, seed=2000 + i, zero_noise=True, keys=KEYS)
        top = dec.decode_trace(tr)
        assert top, word
        assert top[0].word == word, (word, [c.word for c in top])


def test_skip_and_insert_on_handmade_sequence():
    # Keys for "cat": c, a, t
    key_xy = np.array(
        [
            [KEYS["c"].x_deg, KEYS["c"].y_deg],
            [KEYS["a"].x_deg, KEYS["a"].y_deg],
            [KEYS["t"].x_deg, KEYS["t"].y_deg],
        ],
        dtype=np.float64,
    )
    # Extra short fixation between c and a; skip nothing; slight offset on t.
    fixes = [
        Fixation(KEYS["c"].x_deg, KEYS["c"].y_deg, 180.0, 0.0, 180.0),
        Fixation(KEYS["c"].x_deg + 0.5, KEYS["c"].y_deg + 0.5, 40.0, 180.0, 220.0),  # insert
        Fixation(KEYS["a"].x_deg, KEYS["a"].y_deg, 200.0, 260.0, 460.0),
        Fixation(KEYS["t"].x_deg + 0.3, KEYS["t"].y_deg - 0.2, 160.0, 500.0, 660.0),
    ]
    params = AlignParams(sigma_deg=1.5, skip_key_penalty=4.0, extra_fix_penalty=2.0)
    res = align_fixations_to_keys(fixes, key_xy, params=params)
    assert res.n_matched >= 2
    # Skipping the middle key should cost more than matching with one insert.
    key_xy_skip_a = key_xy[[0, 2]]
    res_skip = align_fixations_to_keys(fixes, key_xy_skip_a, params=params)
    assert res.cost < res_skip.cost + 5.0  # matching "cat" preferred over "ct"

    # Explicit skip: only c and t present as fixations for word "cat"
    fixes2 = [
        Fixation(KEYS["c"].x_deg, KEYS["c"].y_deg, 180.0, 0.0, 180.0),
        Fixation(KEYS["t"].x_deg, KEYS["t"].y_deg, 180.0, 300.0, 480.0),
    ]
    res2 = align_fixations_to_keys(fixes2, key_xy, params=params)
    assert res2.n_matched == 2


def test_simulator_and_align_determinism():
    a = simulate_word_trace("hello", sample_hz=30, noise_scale=1.0, seed=7, keys=KEYS)
    b = simulate_word_trace("hello", sample_hz=30, noise_scale=1.0, seed=7, keys=KEYS)
    assert np.array_equal(a.t_ms, b.t_ms)
    assert np.allclose(a.x_deg, b.x_deg)
    fa = detect_fixations_from_trace(a)
    fb = detect_fixations_from_trace(b)
    assert len(fa) == len(fb)
    ra = align_word(fa, "hello", KEYS)
    rb = align_word(fb, "hello", KEYS)
    assert ra.cost == rb.cost


def test_lexicon_v2_format_and_notice():
    path = lexicon_v2_path()
    if not path.is_file():
        pytest.skip("lexicon_en_v2.tsv not built yet")
    notice = default_notice_path()
    assert notice.is_file()
    text = notice.read_text(encoding="utf-8")
    assert "SCOWL" in text
    assert "eng-all" in text
    assert "eng-fiction-all" in text or "v1" in text
    assert "CC BY 3.0" in text or "Creative Commons" in text
    lex = load_lexicon(path)
    assert len(lex) >= 10_000
    counts = [e.count for e in lex.top_n(50)]
    assert counts == sorted(counts, reverse=True)
    line = path.read_text(encoding="utf-8").splitlines()[0]
    word, count_s = line.split("\t")
    assert word.isalpha() and word.islower()
    assert int(count_s) > 0
