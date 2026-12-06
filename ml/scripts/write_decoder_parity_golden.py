#!/usr/bin/env python3
"""Write the TS decoder-v2 parity golden (Task 05.3).

Simulates seeded gaze swipes, decodes them with the Python DecoderV2 using
the tuned v2_30 / v1_30 parameters from ``ml/reports/decoder_v2_eval.json``,
and writes inputs + Python top-3 to
``apps/desktop/src/decoder/testdata/decoder_parity_golden_v2_30.json``.

Traces are rounded *before* decoding so TS and Python see identical inputs.
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np

from looksy_ml.decoder.decoder_v2 import DecoderV2, DecoderV2Params
from looksy_ml.decoder.fixation_align import AlignParams
from looksy_ml.decoder.geometry import (
    DEFAULT_DISPLAY_HEIGHT_MM,
    DEFAULT_DISPLAY_WIDTH_MM,
    DEFAULT_VIEWING_DISTANCE_MM,
    letter_key_centres_deg,
)
from looksy_ml.decoder.lexicon import lexicon_v2_path, load_lexicon
from looksy_ml.decoder.shark import SharkDecoder, SharkParams
from looksy_ml.decoder.simulate import GazeTrace, simulate_word_trace

SCHEMA_VERSION = 1
GOLDEN_SEED = 0x0503D
SIM_SEED_BASE = 0x530000
N_CASES = 300
SAMPLE_HZ = 30
NOISE_SCALE = 1.0
CANDIDATE_POOL = 20_000  # TOP_POOL in eval_decoder.py
DECIMALS = 6

SHARK_V1_30 = SharkParams(
    lambda_lm=0.1,
    w_location=1.0,
    w_shape=2.8,
    prune_first_last_deg=10.0,
)
ALIGN_V2_30 = AlignParams(
    sigma_deg=1.5,
    skip_key_penalty=3.5,
    extra_fix_penalty=3.0,
)
V2_30 = DecoderV2Params(
    a_align=0.45,
    b_v1=1.2,
    lambda_lm=0.08,
    dispersion_deg=6.0,
    min_duration_ms=100.0,
    smooth_samples=5,
    align=ALIGN_V2_30,
    v1_pool=300,
    top_k=5,
    shark=SHARK_V1_30,
)


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def rounded(a: np.ndarray) -> np.ndarray:
    return np.round(a.astype(np.float64), DECIMALS)


def params_dict() -> dict:
    s = V2_30.shark
    a = V2_30.align
    return {
        "candidatePoolSize": CANDIDATE_POOL,
        "shark": {
            "lambda_lm": s.lambda_lm,
            "w_location": s.w_location,
            "w_shape": s.w_shape,
            "prune_first_last_deg": s.prune_first_last_deg,
        },
        "v2": {
            "a_align": V2_30.a_align,
            "b_v1": V2_30.b_v1,
            "lambda_lm": V2_30.lambda_lm,
            "dispersion_deg": V2_30.dispersion_deg,
            "min_duration_ms": V2_30.min_duration_ms,
            "smooth_samples": V2_30.smooth_samples,
            "sigma_deg": a.sigma_deg,
            "skip_key_penalty": a.skip_key_penalty,
            "extra_fix_penalty": a.extra_fix_penalty,
            "short_fix_ms": a.short_fix_ms,
            "short_extra_scale": a.short_extra_scale,
            "v1_pool": V2_30.v1_pool,
            "top_k": V2_30.top_k,
        },
    }


def main() -> int:
    lex_path = lexicon_v2_path()
    if not lex_path.is_file():
        print(f"Missing {lex_path}", file=sys.stderr)
        return 2
    lexicon = load_lexicon(lex_path)
    keys = letter_key_centres_deg()

    top = [e for e in lexicon.top_n(CANDIDATE_POOL) if e.word.isalpha()]
    pool = [e.word for e in top]
    probs = np.asarray([e.count for e in top], dtype=np.float64)
    probs /= probs.sum()
    rng = np.random.default_rng(GOLDEN_SEED)
    idx = rng.choice(np.arange(len(pool)), size=N_CASES, replace=False, p=probs)
    words = [pool[int(i)] for i in idx]

    shark = SharkDecoder(lexicon, params=V2_30.shark, keys=keys, candidate_words=pool)
    decoder = DecoderV2(lexicon, params=V2_30, keys=keys, candidate_words=pool, shark=shark)

    cases = []
    top1 = top3 = 0
    for i, word in enumerate(words):
        sim = simulate_word_trace(
            word,
            sample_hz=SAMPLE_HZ,
            noise_scale=NOISE_SCALE,
            seed=SIM_SEED_BASE + i * 9973,
            keys=keys,
        )
        trace = GazeTrace(
            word=sim.word,
            sample_hz=sim.sample_hz,
            noise_scale=sim.noise_scale,
            t_ms=rounded(sim.t_ms),
            x_deg=rounded(sim.x_deg),
            y_deg=rounded(sim.y_deg),
        )
        cands = decoder.decode_trace(trace)
        ranked = [c.word for c in cands]
        top1 += int(bool(ranked) and ranked[0] == word)
        top3 += int(word in ranked[:3])
        cases.append(
            {
                "word": word,
                "t_ms": trace.t_ms.tolist(),
                "x_deg": trace.x_deg.tolist(),
                "y_deg": trace.y_deg.tolist(),
                "top3": [
                    {"word": c.word, "score": round(float(c.score), DECIMALS)}
                    for c in cands[:3]
                ],
            }
        )

    lex_bytes = lex_path.read_bytes()
    golden = {
        "schemaVersion": SCHEMA_VERSION,
        "seed": GOLDEN_SEED,
        "simSeedBase": SIM_SEED_BASE,
        "sampleHz": SAMPLE_HZ,
        "noiseScale": NOISE_SCALE,
        "n": len(cases),
        "lexicon": {
            "file": lex_path.name,
            "sha256": hashlib.sha256(lex_bytes).hexdigest(),
            "words": len(lexicon),
        },
        "display": {
            "widthMm": DEFAULT_DISPLAY_WIDTH_MM,
            "heightMm": DEFAULT_DISPLAY_HEIGHT_MM,
            "viewingDistanceMm": DEFAULT_VIEWING_DISTANCE_MM,
        },
        "params": params_dict(),
        "pythonAccuracy": {"top1": top1 / len(cases), "top3": top3 / len(cases)},
        "keys": {
            k: {"x_deg": v.x_deg, "y_deg": v.y_deg, "norm_x": v.norm_x, "norm_y": v.norm_y}
            for k, v in sorted(keys.items())
        },
        "cases": cases,
    }

    out = (
        repo_root()
        / "apps/desktop/src/decoder/testdata/decoder_parity_golden_v2_30.json"
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(golden, separators=(",", ":")) + "\n", encoding="utf-8")
    print(
        f"wrote {out.relative_to(repo_root())} "
        f"({out.stat().st_size / 1024:.0f} KiB; python top1={top1 / len(cases):.3f} "
        f"top3={top3 / len(cases):.3f})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
