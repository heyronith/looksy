"""Task 05.1 — geometry, simulator, decoder, lexicon tests."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from looksy_ml.decoder.geometry import letter_key_centres_deg, norm_to_degrees
from looksy_ml.decoder.lexicon import default_lexicon_path, default_notice_path, load_lexicon
from looksy_ml.decoder.shark import SharkDecoder, SharkParams
from looksy_ml.decoder.simulate import (
    collapse_duplicate_letters,
    simulate_word_trace,
)

ML_ROOT = Path(__file__).resolve().parents[1]


def test_key_centre_degrees_for_known_key():
    keys = letter_key_centres_deg()
    # Q is top-leftish; centre norm (0.085, 0.16) → negative x, negative y vs screen centre.
    q = keys["q"]
    x_deg, y_deg = norm_to_degrees(0.085, 0.16)
    assert abs(q.x_deg - x_deg) < 1e-9
    assert abs(q.y_deg - y_deg) < 1e-9
    assert q.x_deg < 0
    assert q.y_deg < 0
    # F is near home-row left of centre.
    assert keys["f"].x_deg < 0
    assert keys["j"].x_deg > 0


def test_simulator_determinism_with_seed():
    a = simulate_word_trace("hello", sample_hz=15, noise_scale=1.0, seed=42)
    b = simulate_word_trace("hello", sample_hz=15, noise_scale=1.0, seed=42)
    c = simulate_word_trace("hello", sample_hz=15, noise_scale=1.0, seed=43)
    assert np.allclose(a.x_deg, b.x_deg)
    assert np.allclose(a.y_deg, b.y_deg)
    assert np.array_equal(a.t_ms, b.t_ms)
    # Different seeds change dwell draws and/or blink masks (length or values).
    assert a.t_ms.shape != c.t_ms.shape or not np.allclose(a.x_deg, c.x_deg)


def test_duplicate_letter_collapse():
    assert collapse_duplicate_letters("bookkeeper") == "bokeper"
    assert collapse_duplicate_letters("hello") == "helo"
    assert collapse_duplicate_letters("a") == "a"


def test_decoder_exact_on_zero_noise_sample_words():
    lexicon = load_lexicon()
    # Prefer frequent short/medium words that exist in the lexicon.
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
        ]
        if w in lexicon
    ]
    assert len(samples) == 20
    # Restrict candidates to a manageable set containing the samples.
    pool = list(dict.fromkeys(samples + [e.word for e in lexicon.top_n(500)]))
    decoder = SharkDecoder(
        lexicon,
        params=SharkParams(lambda_lm=0.1, prune_first_last_deg=12.0),
        candidate_words=pool,
    )
    for i, word in enumerate(samples):
        trace = simulate_word_trace(
            word,
            sample_hz=30,
            seed=1000 + i,
            zero_noise=True,
        )
        top = decoder.decode_trace(trace)
        assert top, f"no candidates for {word}"
        assert top[0].word == word, f"expected {word}, got {[c.word for c in top]}"


def test_lexicon_file_format_and_notice_present():
    path = default_lexicon_path()
    notice = default_notice_path()
    assert path.is_file()
    assert notice.is_file()
    text = notice.read_text(encoding="utf-8")
    assert "SCOWL" in text
    assert "Creative Commons" in text or "CC BY 3.0" in text
    lexicon = load_lexicon(path)
    assert len(lexicon) >= 10_000
    # Sorted by count descending.
    counts = [e.count for e in lexicon.top_n(100)]
    assert counts == sorted(counts, reverse=True)
    # Spot-check TSV lines.
    lines = path.read_text(encoding="utf-8").splitlines()[:5]
    for line in lines:
        word, count_s = line.split("\t")
        assert word.isalpha() and word.islower()
        assert int(count_s) > 0
