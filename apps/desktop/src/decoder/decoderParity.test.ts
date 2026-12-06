import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { DecoderService } from "./decoderService";
import { DecoderV2 } from "./decoderV2";
import { letterKeyCentresDeg } from "./geometry";
import { candidatePool, parseLexiconTsv, type Lexicon } from "./lexicon";
import { CANDIDATE_POOL_SIZE, V1_30_SHARK, V2_30_PARAMS } from "./params";
import type { KeyCentreDegrees } from "./types";

type GoldenCase = {
  word: string;
  t_ms: number[];
  x_deg: number[];
  y_deg: number[];
  top3: Array<{ word: string; score: number }>;
};

type Golden = {
  schemaVersion: number;
  seed: number;
  sampleHz: number;
  noiseScale: number;
  n: number;
  lexicon: { file: string; sha256: string; words: number };
  display: { widthMm: number; heightMm: number; viewingDistanceMm: number };
  params: {
    candidatePoolSize: number;
    shark: Record<string, number>;
    v2: Record<string, number>;
  };
  keys: Record<string, { x_deg: number; y_deg: number; norm_x: number; norm_y: number }>;
  cases: GoldenCase[];
};

const GOLDEN_PATH = fileURLToPath(
  new URL("./testdata/decoder_parity_golden_v2_30.json", import.meta.url),
);
const LEXICON_PATH = fileURLToPath(
  new URL("../../public/decoder/lexicon_en_v2.tsv", import.meta.url),
);

function percentile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
}

let golden: Golden;
let lexiconText: string;
let lexicon: Lexicon;
let keys: Record<string, KeyCentreDegrees>;

beforeAll(() => {
  golden = JSON.parse(readFileSync(GOLDEN_PATH, "utf8")) as Golden;
  lexiconText = readFileSync(LEXICON_PATH, "utf8");
  lexicon = parseLexiconTsv(lexiconText);
  keys = {};
  for (const [ch, k] of Object.entries(golden.keys)) {
    keys[ch] = { letter: ch, x_deg: k.x_deg, y_deg: k.y_deg };
  }
});

describe("decoder v2 golden inputs", () => {
  it("ships the same lexicon the golden was generated from", () => {
    const sha = createHash("sha256").update(readFileSync(LEXICON_PATH)).digest("hex");
    expect(sha).toBe(golden.lexicon.sha256);
    expect(lexicon.size).toBe(golden.lexicon.words);
  });

  it("uses the tuned v2_30 / v1_30 parameters", () => {
    expect(golden.params.candidatePoolSize).toBe(CANDIDATE_POOL_SIZE);
    const s = golden.params.shark;
    expect({
      lambda_lm: V1_30_SHARK.lambda_lm,
      w_location: V1_30_SHARK.w_location,
      w_shape: V1_30_SHARK.w_shape,
      prune_first_last_deg: V1_30_SHARK.prune_first_last_deg,
    }).toEqual(s);
    expect(V2_30_PARAMS.shark).toBe(V1_30_SHARK);
    const p = V2_30_PARAMS;
    expect({
      a_align: p.a_align,
      b_v1: p.b_v1,
      lambda_lm: p.lambda_lm,
      dispersion_deg: p.dispersion_deg,
      min_duration_ms: p.min_duration_ms,
      smooth_samples: p.smooth_samples,
      sigma_deg: p.align.sigma_deg,
      skip_key_penalty: p.align.skip_key_penalty,
      extra_fix_penalty: p.align.extra_fix_penalty,
      short_fix_ms: p.align.short_fix_ms,
      short_extra_scale: p.align.short_extra_scale,
      v1_pool: p.v1_pool,
      top_k: p.top_k,
    }).toEqual(golden.params.v2);
  });

  it("geometry reproduces Python letter_key_centres_deg()", () => {
    const ts = letterKeyCentresDeg(golden.display);
    expect(Object.keys(ts).sort()).toEqual(Object.keys(golden.keys).sort());
    for (const [ch, k] of Object.entries(golden.keys)) {
      expect(ts[ch]!.norm_x).toBe(k.norm_x);
      expect(ts[ch]!.norm_y).toBe(k.norm_y);
      expect(Math.abs(ts[ch]!.x_deg - k.x_deg)).toBeLessThan(1e-9);
      expect(Math.abs(ts[ch]!.y_deg - k.y_deg)).toBeLessThan(1e-9);
    }
  });
});

describe("decoder v2 parity vs Python golden", () => {
  it("matches Python top-1 ≥ 99% and top-3 set overlap ≥ 97%", () => {
    const dec = new DecoderV2({
      lexicon,
      keys,
      params: V2_30_PARAMS,
      candidateWords: candidatePool(lexicon, golden.params.candidatePoolSize),
    });
    let top1 = 0;
    let top3Overlap = 0;
    let top3Total = 0;
    let top3Exact = 0;
    let truthTop1 = 0;
    let maxScoreDiff = 0;
    const mismatches: string[] = [];
    for (const c of golden.cases) {
      const out = dec.decodeTrace(c);
      const ts = out.slice(0, 3);
      const py = c.top3;
      if (ts[0]?.word === py[0]?.word) top1 += 1;
      else mismatches.push(`${c.word}: py=${py.map((x) => x.word)} ts=${ts.map((x) => x.word)}`);
      if (ts[0]?.word === c.word) truthTop1 += 1;
      const tsWords = new Set(ts.map((x) => x.word));
      for (const x of py) if (tsWords.has(x.word)) top3Overlap += 1;
      top3Total += py.length;
      if (ts.length === py.length && ts.every((x, i) => x.word === py[i]!.word)) {
        top3Exact += 1;
        for (let i = 0; i < ts.length; i += 1) {
          maxScoreDiff = Math.max(maxScoreDiff, Math.abs(ts[i]!.score - py[i]!.score));
        }
      }
    }
    const n = golden.cases.length;
    const top1Rate = top1 / n;
    const top3Rate = top3Overlap / top3Total;
    console.log(
      `[decoder parity] n=${n} top1=${(top1Rate * 100).toFixed(2)}% ` +
        `top3-overlap=${(top3Rate * 100).toFixed(2)}% top3-exact-order=${((top3Exact / n) * 100).toFixed(2)}% ` +
        `max|Δscore|=${maxScoreDiff.toExponential(2)} ts-vs-truth top1=${((truthTop1 / n) * 100).toFixed(1)}%` +
        (mismatches.length ? `\n  mismatches:\n  ${mismatches.join("\n  ")}` : ""),
    );
    expect(n).toBe(golden.n);
    expect(top1Rate).toBeGreaterThanOrEqual(0.99);
    expect(top3Rate).toBeGreaterThanOrEqual(0.97);
    // Golden scores are rounded to 1e-6.
    expect(maxScoreDiff).toBeLessThan(1e-5);
  }, 120_000);
});

describe("decoder worker path latency", () => {
  it("decodes recorded traces with p95 < 150 ms", async () => {
    const service = new DecoderService(async () => lexiconText);
    const ready = await service.handle({ type: "init", requestId: 1, keys });
    expect(ready.type).toBe("ready");

    const timeDecode = async (c: GoldenCase): Promise<number> => {
      // Structured-clone the payload as postMessage would.
      const trace = structuredClone({ t_ms: c.t_ms, x_deg: c.x_deg, y_deg: c.y_deg });
      const t0 = performance.now();
      const res = await service.handle({ type: "decode", requestId: 2, trace });
      const dt = performance.now() - t0;
      expect(res.type).toBe("decode_result");
      return dt;
    };

    for (const c of golden.cases.slice(0, 20)) await timeDecode(c);
    const all: number[] = [];
    for (const c of golden.cases) all.push(await timeDecode(c));

    const longest = golden.cases.reduce((a, b) => (b.t_ms.length > a.t_ms.length ? b : a));
    const loop: number[] = [];
    for (let i = 0; i < 100; i += 1) loop.push(await timeDecode(longest));

    const p95All = percentile(all, 0.95);
    const p95Loop = percentile(loop, 0.95);
    console.log(
      `[decoder latency] golden traces: median=${percentile(all, 0.5).toFixed(2)}ms ` +
        `p95=${p95All.toFixed(2)}ms; tight loop on '${longest.word}' (${longest.t_ms.length} samples): ` +
        `median=${percentile(loop, 0.5).toFixed(2)}ms p95=${p95Loop.toFixed(2)}ms`,
    );
    expect(p95All).toBeLessThan(150);
    expect(p95Loop).toBeLessThan(150);
  }, 120_000);
});
