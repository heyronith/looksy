#!/usr/bin/env python3
"""Evaluate SHARK² decoder v1; write aggregate JSON + markdown under ml/reports/."""

from __future__ import annotations

import json
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np

from looksy_ml.decoder.geometry import letter_key_centres_deg
from looksy_ml.decoder.lexicon import load_lexicon
from looksy_ml.decoder.shark import SharkDecoder, SharkParams
from looksy_ml.decoder.simulate import simulate_word_trace

DEV_SEED = 0xA11CE
TEST_SEED = 0x7E57A
SIM_SEED_BASE = 0x510000

DEV_N = 1000
TEST_N = 2000
TOP_POOL = 20_000
NOISE_LEVELS = (1.0, 1.5, 2.0)
SAMPLE_HZS = (15, 30)
LAMBDA_GRID = (0.1, 0.15, 0.2)
W_SHAPE_GRID = (1.5, 2.2, 2.8)
PRUNE_GRID = (10.0, 12.0, 14.0)


def ml_root() -> Path:
    return Path(__file__).resolve().parents[1]


def length_bucket(word: str) -> str:
    n = len(word)
    if n <= 3:
        return "1-3"
    if n <= 6:
        return "4-6"
    return "7+"


def decode_metrics(
    decoder: SharkDecoder,
    words: list[str],
    *,
    sample_hz: int,
    noise_scale: float,
    seed_base: int,
) -> dict:
    top1 = top3 = 0
    by_len: dict[str, dict[str, int]] = defaultdict(lambda: {"n": 0, "top1": 0, "top3": 0})
    runtimes: list[float] = []
    keys = decoder.keys
    for i, word in enumerate(words):
        trace = simulate_word_trace(
            word,
            sample_hz=sample_hz,
            noise_scale=noise_scale,
            seed=seed_base + i * 9973,
            keys=keys,
        )
        t0 = time.perf_counter()
        cands = decoder.decode_trace(trace)
        dt = time.perf_counter() - t0
        runtimes.append(dt)
        ranked = [c.word for c in cands]
        hit1 = bool(ranked) and ranked[0] == word
        hit3 = word in ranked[:3]
        top1 += int(hit1)
        top3 += int(hit3)
        b = length_bucket(word)
        by_len[b]["n"] += 1
        by_len[b]["top1"] += int(hit1)
        by_len[b]["top3"] += int(hit3)
    n = len(words)
    rt = np.asarray(runtimes, dtype=np.float64) * 1000.0
    return {
        "n": n,
        "top1": top1 / n,
        "top3": top3 / n,
        "runtime_ms": {
            "median": float(np.median(rt)),
            "p95": float(np.percentile(rt, 95)),
        },
        "by_length": {
            k: {
                "n": v["n"],
                "top1": v["top1"] / max(1, v["n"]),
                "top3": v["top3"] / max(1, v["n"]),
            }
            for k, v in sorted(by_len.items())
        },
    }


def tune_params(lexicon, keys, pool_words: list[str], dev_words: list[str]) -> SharkParams:
    # Grid search on a fixed 200-word slice of dev; reuse one template index.
    tune_words = dev_words[:200]
    best: tuple[tuple[float, float], SharkParams] | None = None
    dec = SharkDecoder(
        lexicon,
        params=SharkParams(),
        keys=keys,
        candidate_words=pool_words,
    )
    for lam in LAMBDA_GRID:
        for w_shape in W_SHAPE_GRID:
            for prune in PRUNE_GRID:
                params = SharkParams(
                    lambda_lm=lam,
                    w_location=1.0,
                    w_shape=w_shape,
                    prune_first_last_deg=prune,
                )
                dec.params = params
                m = decode_metrics(
                    dec,
                    tune_words,
                    sample_hz=15,
                    noise_scale=1.0,
                    seed_base=SIM_SEED_BASE + 17,
                )
                score = (m["top1"], m["top3"])
                if best is None or score > best[0]:
                    best = (score, params)
                print(
                    f"  tune λ={lam} w_shape={w_shape} prune={prune} "
                    f"→ top1={m['top1']:.3f} top3={m['top3']:.3f}",
                    flush=True,
                )
    assert best is not None
    return best[1]


def markdown_table(report: dict) -> str:
    lines = [
        "# Decoder v1 evaluation (Task 05.1)",
        "",
        f"Tuned params (dev @ 1× / 15 Hz): `{report['params']}`",
        "",
        f"Dev n={report['dev_n']}, test n={report['test_n']}, "
        f"candidate pool=top {report['pool_n']} lexicon words.",
        "",
        "## Test accuracy",
        "",
        "| noise | Hz | top-1 | top-3 | med ms | p95 ms |",
        "|------:|---:|------:|------:|-------:|-------:|",
    ]
    for row in report["test_rows"]:
        lines.append(
            f"| {row['noise_scale']}x | {row['sample_hz']} | "
            f"{row['top1'] * 100:.1f}% | {row['top3'] * 100:.1f}% | "
            f"{row['runtime_ms']['median']:.2f} | {row['runtime_ms']['p95']:.2f} |"
        )
    lines.extend(
        [
            "",
            "## By word length (test, 1× / 15 Hz)",
            "",
            "| bucket | n | top-1 | top-3 |",
            "|--------|--:|------:|------:|",
        ]
    )
    for bucket, stats in report["length_1x_15hz"].items():
        lines.append(
            f"| {bucket} | {stats['n']} | {stats['top1'] * 100:.1f}% | "
            f"{stats['top3'] * 100:.1f}% |"
        )
    g3 = report["gate_g3"]
    lines.extend(
        [
            "",
            "## Gate G3 (provisional)",
            "",
            "- Criterion: top-1 ≥ 85% **and** top-3 ≥ 95% at 1× noise, 15 Hz",
            f"- Observed: top-1={g3['top1'] * 100:.1f}%, top-3={g3['top3'] * 100:.1f}%",
            f"- Result: **{'PASS' if g3['pass'] else 'FAIL'}**",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    lexicon = load_lexicon()
    keys = letter_key_centres_deg()
    top = lexicon.top_n(TOP_POOL)
    pool_words = [e.word for e in top]
    counts = [e.count for e in top]

    probs = np.asarray(counts, dtype=np.float64)
    probs /= probs.sum()
    all_idx = np.arange(len(pool_words))
    rng_dev = np.random.default_rng(DEV_SEED)
    draw = rng_dev.choice(all_idx, size=DEV_N + TEST_N, replace=False, p=probs)
    rng_split = np.random.default_rng(TEST_SEED)
    order = rng_split.permutation(draw)
    dev_words = [pool_words[i] for i in order[:DEV_N]]
    test_words = [pool_words[i] for i in order[DEV_N : DEV_N + TEST_N]]
    assert len(set(dev_words) & set(test_words)) == 0

    print("Tuning on dev…", flush=True)
    params = tune_params(lexicon, keys, pool_words, dev_words)
    print(f"Selected params: {params}", flush=True)

    decoder = SharkDecoder(lexicon, params=params, keys=keys, candidate_words=pool_words)

    test_rows = []
    length_1x_15 = None
    g3_metrics = None
    for noise in NOISE_LEVELS:
        for hz in SAMPLE_HZS:
            print(f"Evaluating noise={noise}x hz={hz}…", flush=True)
            m = decode_metrics(
                decoder,
                test_words,
                sample_hz=hz,
                noise_scale=noise,
                seed_base=SIM_SEED_BASE + int(noise * 10) * 1000 + hz,
            )
            row = {
                "noise_scale": noise,
                "sample_hz": hz,
                "top1": m["top1"],
                "top3": m["top3"],
                "runtime_ms": m["runtime_ms"],
                "by_length": m["by_length"],
            }
            test_rows.append(row)
            if noise == 1.0 and hz == 15:
                length_1x_15 = m["by_length"]
                g3_metrics = m

    assert g3_metrics is not None and length_1x_15 is not None
    gate = {
        "top1": g3_metrics["top1"],
        "top3": g3_metrics["top3"],
        "pass": g3_metrics["top1"] >= 0.85 and g3_metrics["top3"] >= 0.95,
    }
    report = {
        "schema_version": 1,
        "task": "05.1",
        "params": {
            "lambda_lm": params.lambda_lm,
            "w_location": params.w_location,
            "w_shape": params.w_shape,
            "prune_first_last_deg": params.prune_first_last_deg,
        },
        "dev_n": DEV_N,
        "test_n": TEST_N,
        "pool_n": TOP_POOL,
        "seeds": {
            "dev": DEV_SEED,
            "test": TEST_SEED,
            "sim_base": SIM_SEED_BASE,
        },
        "test_rows": test_rows,
        "length_1x_15hz": length_1x_15,
        "gate_g3": gate,
        "lexicon_words": len(lexicon),
    }

    reports = ml_root() / "reports"
    reports.mkdir(parents=True, exist_ok=True)
    json_path = reports / "decoder_v1_eval.json"
    md_path = reports / "decoder_v1_eval.md"
    json_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    md_path.write_text(markdown_table(report), encoding="utf-8")
    print(f"Wrote {json_path}", flush=True)
    print(f"Wrote {md_path}", flush=True)
    print(markdown_table(report), flush=True)
    return 0 if gate["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
