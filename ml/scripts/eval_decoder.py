#!/usr/bin/env python3
"""Evaluate decoder v1 vs fixation-aware v2 on lexicon v2; write ml/reports/."""

from __future__ import annotations

import json
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from looksy_ml.decoder.decoder_v2 import DecoderV2, DecoderV2Params
from looksy_ml.decoder.fixation_align import AlignParams
from looksy_ml.decoder.fixations import detect_fixations_from_trace
from looksy_ml.decoder.geometry import letter_key_centres_deg
from looksy_ml.decoder.lexicon import lexicon_v2_path, load_lexicon
from looksy_ml.decoder.shark import SharkDecoder, SharkParams
from looksy_ml.decoder.simulate import collapse_duplicate_letters, simulate_word_trace

DEV_SEED = 0xA11CE
TEST_SEED = 0x7E57A
SIM_SEED_BASE = 0x510000

DEV_N = 1000
TEST_N = 2000
TOP_POOL = 20_000
NOISE_LEVELS = (1.0, 1.5, 2.0)
SAMPLE_HZS = (15, 30)

# Coarse grids — tuned separately per Hz on a 200-word dev slice.
V1_LAMBDA = (0.1, 0.15)
V1_WSHAPE = (1.5, 2.8)
V1_PRUNE = (10.0, 12.0)

# Compact v2 grid — dispersion must cover 1× jitter (σ≈1° ⇒ I-DT sum-range ≫ 2°).
V2_GRID = (
    # a, b, lambda, sigma, dispersion, skip, extra
    (0.45, 1.0, 0.12, 1.5, 5.0, 3.0, 2.5),
    (0.35, 1.0, 0.1, 1.5, 6.0, 3.0, 2.5),
    (0.55, 1.0, 0.12, 1.8, 5.0, 2.5, 2.0),
    (0.45, 1.2, 0.08, 1.5, 6.0, 3.5, 3.0),
    (0.3, 1.0, 0.1, 2.0, 8.0, 3.0, 2.0),
    (0.5, 0.8, 0.15, 1.5, 5.0, 3.0, 2.5),
    (0.4, 1.0, 0.12, 1.5, 4.0, 3.0, 2.5),
    (0.45, 1.0, 0.1, 1.2, 6.0, 2.5, 2.0),
)


def ml_root() -> Path:
    return Path(__file__).resolve().parents[1]


def length_bucket(word: str) -> str:
    n = len(word)
    if n <= 3:
        return "1-3"
    if n <= 6:
        return "4-6"
    return "7+"


def seed_for(noise: float, hz: int) -> int:
    return SIM_SEED_BASE + int(noise * 10) * 1000 + hz


def decode_metrics_v1(
    decoder: SharkDecoder,
    words: list[str],
    *,
    sample_hz: int,
    noise_scale: float,
    seed_base: int,
    confusion: Counter[tuple[str, str]] | None = None,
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
        if confusion is not None and ranked and ranked[0] != word:
            confusion[(word, ranked[0])] += 1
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


def decode_metrics_v2(
    decoder: DecoderV2,
    words: list[str],
    *,
    sample_hz: int,
    noise_scale: float,
    seed_base: int,
    confusion: Counter[tuple[str, str]] | None = None,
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
        if confusion is not None and ranked and ranked[0] != word:
            confusion[(word, ranked[0])] += 1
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


def tune_v1(lexicon, keys, pool, tune_words, hz: int) -> SharkParams:
    best: tuple[tuple[float, float], SharkParams] | None = None
    dec = SharkDecoder(lexicon, params=SharkParams(), keys=keys, candidate_words=pool)
    for lam in V1_LAMBDA:
        for ws in V1_WSHAPE:
            for prune in V1_PRUNE:
                params = SharkParams(
                    lambda_lm=lam, w_location=1.0, w_shape=ws, prune_first_last_deg=prune
                )
                dec.params = params
                m = decode_metrics_v1(
                    dec,
                    tune_words,
                    sample_hz=hz,
                    noise_scale=1.0,
                    seed_base=seed_for(1.0, hz) + 17,
                )
                score = (m["top1"], m["top3"])
                if best is None or score > best[0]:
                    best = (score, params)
                print(
                    f"  v1@{hz}Hz λ={lam} ws={ws} pr={prune} "
                    f"→ {m['top1']:.3f}/{m['top3']:.3f}",
                    flush=True,
                )
    assert best is not None
    return best[1]


def tune_v2(
    lexicon, keys, pool, tune_words, hz: int, shark_params: SharkParams
) -> DecoderV2Params:
    best: tuple[tuple[float, float], DecoderV2Params] | None = None
    shark = SharkDecoder(lexicon, params=shark_params, keys=keys, candidate_words=pool)
    for a, b, lam, sigma, disp, skip, extra in V2_GRID:
        params = DecoderV2Params(
            a_align=a,
            b_v1=b,
            lambda_lm=lam,
            dispersion_deg=disp,
            align=AlignParams(
                sigma_deg=sigma,
                skip_key_penalty=skip,
                extra_fix_penalty=extra,
            ),
            shark=shark_params,
        )
        dec = DecoderV2(
            lexicon,
            params=params,
            keys=keys,
            candidate_words=pool,
            shark=shark,
        )
        m = decode_metrics_v2(
            dec,
            tune_words,
            sample_hz=hz,
            noise_scale=1.0,
            seed_base=seed_for(1.0, hz) + 31,
        )
        score = (m["top1"], m["top3"])
        if best is None or score > best[0]:
            best = (score, params)
        print(
            f"  v2@{hz}Hz disp={disp} σ={sigma} a={a} b={b} λ={lam} "
            f"→ {m['top1']:.3f}/{m['top3']:.3f}",
            flush=True,
        )
    assert best is not None
    return best[1]


def fixation_count_error_report(
    words: list[str],
    keys,
    *,
    sample_hz: int,
    noise_scale: float,
    dispersion: float,
    min_duration_ms: float = 100.0,
    smooth_samples: int = 5,
) -> dict:
    errs: list[int] = []
    for i, word in enumerate(words[:500]):
        tr = simulate_word_trace(
            word,
            sample_hz=sample_hz,
            noise_scale=noise_scale,
            seed=SIM_SEED_BASE + 99 + i,
            keys=keys,
        )
        fixes = detect_fixations_from_trace(
            tr,
            dispersion_deg=dispersion,
            min_duration_ms=min_duration_ms,
            smooth_samples=smooth_samples,
        )
        expected = len(collapse_duplicate_letters(word))
        errs.append(len(fixes) - expected)
    arr = np.asarray(errs, dtype=np.int32)
    return {
        "n": int(arr.size),
        "mean": float(arr.mean()),
        "median": float(np.median(arr)),
        "p10": float(np.percentile(arr, 10)),
        "p90": float(np.percentile(arr, 90)),
        "exact": float(np.mean(arr == 0)),
        "abs_le_1": float(np.mean(np.abs(arr) <= 1)),
    }


def markdown_report(report: dict) -> str:
    lines = [
        "# Decoder v1 vs v2 evaluation (Task 05.2)",
        "",
        f"Lexicon: `{report['lexicon']}` ({report['lexicon_words']} words).",
        f"Dev n={report['dev_n']}, test n={report['test_n']}, pool=top {report['pool_n']}.",
        "",
        "## Tuned params",
        "",
        f"- v1 @30 Hz: `{report['params']['v1_30']}`",
        f"- v1 @15 Hz: `{report['params']['v1_15']}`",
        f"- v2 @30 Hz: `{report['params']['v2_30']}`",
        f"- v2 @15 Hz: `{report['params']['v2_15']}`",
        "",
        "## Test accuracy (side by side)",
        "",
        "| noise | Hz | v1 top-1 | v1 top-3 | v2 top-1 | v2 top-3 | "
        "v1 med/p95 ms | v2 med/p95 ms |",
        "|------:|---:|---------:|---------:|---------:|---------:|---------------:|---------------:|",
    ]
    for row in report["test_rows"]:
        lines.append(
            f"| {row['noise_scale']}x | {row['sample_hz']} | "
            f"{row['v1']['top1'] * 100:.1f}% | {row['v1']['top3'] * 100:.1f}% | "
            f"{row['v2']['top1'] * 100:.1f}% | {row['v2']['top3'] * 100:.1f}% | "
            f"{row['v1']['runtime_ms']['median']:.2f}/{row['v1']['runtime_ms']['p95']:.2f} | "
            f"{row['v2']['runtime_ms']['median']:.2f}/{row['v2']['runtime_ms']['p95']:.2f} |"
        )
    lines.extend(
        [
            "",
            "## By word length (1× noise)",
            "",
            "### 30 Hz",
            "",
            "| bucket | n | v1 top-1 | v1 top-3 | v2 top-1 | v2 top-3 |",
            "|--------|--:|---------:|---------:|---------:|---------:|",
        ]
    )
    for bucket, stats in report["length_1x_30hz"].items():
        lines.append(
            f"| {bucket} | {stats['n']} | {stats['v1_top1'] * 100:.1f}% | "
            f"{stats['v1_top3'] * 100:.1f}% | {stats['v2_top1'] * 100:.1f}% | "
            f"{stats['v2_top3'] * 100:.1f}% |"
        )
    lines.extend(
        [
            "",
            "### 15 Hz",
            "",
            "| bucket | n | v1 top-1 | v1 top-3 | v2 top-1 | v2 top-3 |",
            "|--------|--:|---------:|---------:|---------:|---------:|",
        ]
    )
    for bucket, stats in report["length_1x_15hz"].items():
        lines.append(
            f"| {bucket} | {stats['n']} | {stats['v1_top1'] * 100:.1f}% | "
            f"{stats['v1_top3'] * 100:.1f}% | {stats['v2_top1'] * 100:.1f}% | "
            f"{stats['v2_top3'] * 100:.1f}% |"
        )
    lines.extend(
        [
            "",
            "## Fixation-count error @ 1× (first 500 test words)",
            "",
            f"- 30 Hz: `{report['fixation_error_1x_30hz']}`",
            f"- 15 Hz: `{report['fixation_error_1x_15hz']}`",
            "",
            "## Most frequent wrong top-1 pairs (v2, 1× / 30 Hz)",
            "",
            "| truth | predicted | count |",
            "|-------|-----------|------:|",
        ]
    )
    for pair in report["confusion_v2_1x_30hz"]:
        lines.append(f"| {pair['truth']} | {pair['pred']} | {pair['count']} |")
    g = report["gates"]
    lines.extend(
        [
            "",
            "## Gates (revised)",
            "",
            f"- PRIMARY (1× / 30 Hz): top-1 ≥ 85% and top-3 ≥ 95% → "
            f"v2 {g['primary_v2']['top1'] * 100:.1f}% / {g['primary_v2']['top3'] * 100:.1f}% "
            f"**{'PASS' if g['primary_v2']['pass'] else 'FAIL'}**",
            f"- SECONDARY (1× / 15 Hz): top-3 ≥ 90% → "
            f"v2 {g['secondary_v2']['top3'] * 100:.1f}% "
            f"**{'PASS' if g['secondary_v2']['pass'] else 'FAIL'}**",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    path = lexicon_v2_path()
    if not path.is_file():
        print(f"Missing {path}; build with scripts/build_lexicon.py --version 2", flush=True)
        return 2
    lexicon = load_lexicon(path)
    keys = letter_key_centres_deg()
    top = lexicon.top_n(TOP_POOL)
    pool = [e.word for e in top]
    counts = [e.count for e in top]
    probs = np.asarray(counts, dtype=np.float64)
    probs /= probs.sum()
    all_idx = np.arange(len(pool))
    draw = np.random.default_rng(DEV_SEED).choice(
        all_idx, size=DEV_N + TEST_N, replace=False, p=probs
    )
    order = np.random.default_rng(TEST_SEED).permutation(draw)
    dev_words = [pool[i] for i in order[:DEV_N]]
    test_words = [pool[i] for i in order[DEV_N : DEV_N + TEST_N]]
    assert len(set(dev_words) & set(test_words)) == 0
    tune_words = dev_words[:200]

    print("Tuning v1 @ 30 Hz…", flush=True)
    v1_30 = tune_v1(lexicon, keys, pool, tune_words, 30)
    print("Tuning v1 @ 15 Hz…", flush=True)
    v1_15 = tune_v1(lexicon, keys, pool, tune_words, 15)
    print("Tuning v2 @ 30 Hz…", flush=True)
    v2_30 = tune_v2(lexicon, keys, pool, tune_words, 30, v1_30)
    print("Tuning v2 @ 15 Hz…", flush=True)
    v2_15 = tune_v2(lexicon, keys, pool, tune_words, 15, v1_15)

    shark_30 = SharkDecoder(lexicon, params=v1_30, keys=keys, candidate_words=pool)
    shark_15 = SharkDecoder(lexicon, params=v1_15, keys=keys, candidate_words=pool)
    dec2_30 = DecoderV2(
        lexicon, params=v2_30, keys=keys, candidate_words=pool, shark=shark_30
    )
    dec2_15 = DecoderV2(
        lexicon, params=v2_15, keys=keys, candidate_words=pool, shark=shark_15
    )

    test_rows = []
    length_30 = None
    length_15 = None
    conf = Counter()
    primary = secondary = None
    for noise in NOISE_LEVELS:
        for hz in SAMPLE_HZS:
            print(f"Evaluating noise={noise}x hz={hz}…", flush=True)
            shark = shark_30 if hz == 30 else shark_15
            dec2 = dec2_30 if hz == 30 else dec2_15
            conf_local = conf if (noise == 1.0 and hz == 30) else None
            m1 = decode_metrics_v1(
                shark,
                test_words,
                sample_hz=hz,
                noise_scale=noise,
                seed_base=seed_for(noise, hz),
            )
            m2 = decode_metrics_v2(
                dec2,
                test_words,
                sample_hz=hz,
                noise_scale=noise,
                seed_base=seed_for(noise, hz),
                confusion=conf_local,
            )
            test_rows.append(
                {
                    "noise_scale": noise,
                    "sample_hz": hz,
                    "v1": m1,
                    "v2": m2,
                }
            )
            if noise == 1.0 and hz == 30:
                length_30 = {
                    b: {
                        "n": m1["by_length"][b]["n"],
                        "v1_top1": m1["by_length"][b]["top1"],
                        "v1_top3": m1["by_length"][b]["top3"],
                        "v2_top1": m2["by_length"][b]["top1"],
                        "v2_top3": m2["by_length"][b]["top3"],
                    }
                    for b in m1["by_length"]
                }
                primary = {
                    "top1": m2["top1"],
                    "top3": m2["top3"],
                    "pass": m2["top1"] >= 0.85 and m2["top3"] >= 0.95,
                }
            if noise == 1.0 and hz == 15:
                length_15 = {
                    b: {
                        "n": m1["by_length"][b]["n"],
                        "v1_top1": m1["by_length"][b]["top1"],
                        "v1_top3": m1["by_length"][b]["top3"],
                        "v2_top1": m2["by_length"][b]["top1"],
                        "v2_top3": m2["by_length"][b]["top3"],
                    }
                    for b in m1["by_length"]
                }
                secondary = {
                    "top3": m2["top3"],
                    "pass": m2["top3"] >= 0.90,
                }

    assert primary and secondary and length_30 and length_15
    confusion_rows = [
        {"truth": a, "pred": b, "count": c}
        for (a, b), c in conf.most_common(25)
    ]

    fix_err_30 = fixation_count_error_report(
        test_words,
        keys,
        sample_hz=30,
        noise_scale=1.0,
        dispersion=v2_30.dispersion_deg,
        min_duration_ms=v2_30.min_duration_ms,
        smooth_samples=v2_30.smooth_samples,
    )
    fix_err_15 = fixation_count_error_report(
        test_words,
        keys,
        sample_hz=15,
        noise_scale=1.0,
        dispersion=v2_15.dispersion_deg,
        min_duration_ms=v2_15.min_duration_ms,
        smooth_samples=v2_15.smooth_samples,
    )

    def params_dict(p: DecoderV2Params | SharkParams) -> dict:
        if isinstance(p, SharkParams):
            return {
                "lambda_lm": p.lambda_lm,
                "w_location": p.w_location,
                "w_shape": p.w_shape,
                "prune_first_last_deg": p.prune_first_last_deg,
            }
        return {
            "a_align": p.a_align,
            "b_v1": p.b_v1,
            "lambda_lm": p.lambda_lm,
            "dispersion_deg": p.dispersion_deg,
            "min_duration_ms": p.min_duration_ms,
            "smooth_samples": p.smooth_samples,
            "sigma_deg": p.align.sigma_deg,
            "skip_key_penalty": p.align.skip_key_penalty,
            "extra_fix_penalty": p.align.extra_fix_penalty,
            "v1_pool": p.v1_pool,
        }

    report = {
        "schema_version": 2,
        "task": "05.2",
        "lexicon": str(path.name),
        "lexicon_words": len(lexicon),
        "dev_n": DEV_N,
        "test_n": TEST_N,
        "pool_n": TOP_POOL,
        "seeds": {"dev": DEV_SEED, "test": TEST_SEED, "sim_base": SIM_SEED_BASE},
        "params": {
            "v1_30": params_dict(v1_30),
            "v1_15": params_dict(v1_15),
            "v2_30": params_dict(v2_30),
            "v2_15": params_dict(v2_15),
        },
        "test_rows": test_rows,
        "length_1x_30hz": length_30,
        "length_1x_15hz": length_15,
        "fixation_error_1x_30hz": fix_err_30,
        "fixation_error_1x_15hz": fix_err_15,
        "confusion_v2_1x_30hz": confusion_rows,
        "gates": {"primary_v2": primary, "secondary_v2": secondary},
    }

    reports = ml_root() / "reports"
    reports.mkdir(parents=True, exist_ok=True)
    json_path = reports / "decoder_v2_eval.json"
    md_path = reports / "decoder_v2_eval.md"
    json_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    md_path.write_text(markdown_report(report), encoding="utf-8")
    print(f"Wrote {json_path}", flush=True)
    print(f"Wrote {md_path}", flush=True)
    print(markdown_report(report), flush=True)
    return 0 if primary["pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
