/**
 * Worker decode-path latency on a recorded synthetic golden trace (Task 05.3).
 * Uses the same DecoderV2 + 20k pool the Web Worker runs; vitest is node so we
 * exercise the decode body directly rather than spawning a Worker.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DecoderV2 } from "./decoderV2";
import { parseLexiconTsv } from "./lexicon";
import { CANDIDATE_POOL_SIZE, V2_30_PARAMS } from "./params";
import { SharkDecoder } from "./shark";
import type { KeyCentreDegrees } from "./types";

describe("decoder worker-path latency", () => {
  it("p95 < 150 ms on a recorded synthetic trace (repeated)", () => {
    const golden = JSON.parse(
      readFileSync(
        join(__dirname, "testdata/decoder_parity_golden_v2_30.json"),
        "utf8",
      ),
    ) as {
      params: { candidatePoolSize?: number };
      keys: Record<string, { x_deg: number; y_deg: number }>;
      cases: Array<{ t_ms: number[]; x_deg: number[]; y_deg: number[] }>;
    };
    const lexicon = parseLexiconTsv(
      readFileSync(
        join(__dirname, "../../public/decoder/lexicon_en_v2.tsv"),
        "utf8",
      ),
    );
    const poolSize = golden.params.candidatePoolSize ?? CANDIDATE_POOL_SIZE;
    const candidateWords = lexicon
      .topN(poolSize)
      .map((e) => e.word)
      .filter((w) => /^[a-z]+$/.test(w));
    const keys: Record<string, KeyCentreDegrees> = {};
    for (const [ch, k] of Object.entries(golden.keys)) {
      keys[ch] = { letter: ch, x_deg: k.x_deg, y_deg: k.y_deg };
    }
    const shark = new SharkDecoder({
      lexicon,
      params: V2_30_PARAMS.shark,
      keys,
      candidateWords,
    });
    const dec = new DecoderV2({
      lexicon,
      params: V2_30_PARAMS,
      keys,
      shark,
      candidateWords,
    });

    // Mid-length recorded synthetic trace from the golden set.
    const trace = golden.cases[42]!;
    const input = {
      t_ms: trace.t_ms,
      x_deg: trace.x_deg,
      y_deg: trace.y_deg,
    };
    // Warm up JIT / page cache before timed runs.
    for (let i = 0; i < 5; i += 1) dec.decodeTrace(input);

    const latencies: number[] = [];
    const reps = 60;
    for (let i = 0; i < reps; i += 1) {
      const t0 = performance.now();
      dec.decodeTrace(input);
      latencies.push(performance.now() - t0);
    }
    const sorted = [...latencies].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const p95 =
      sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
    console.log(
      `worker-path latency median=${median.toFixed(2)}ms p95=${p95.toFixed(2)}ms (n=${reps})`,
    );
    expect(p95).toBeLessThan(150);
  }, 60_000);
});
