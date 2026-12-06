import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DecoderV2 } from "./decoderV2";
import { parseLexiconTsv } from "./lexicon";
import { CANDIDATE_POOL_SIZE, V2_30_PARAMS } from "./params";
import { SharkDecoder } from "./shark";
import type { KeyCentreDegrees } from "./types";

type Golden = {
  schemaVersion: number;
  n: number;
  params: { candidatePoolSize?: number };
  keys: Record<string, { x_deg: number; y_deg: number }>;
  cases: Array<{
    word: string;
    t_ms: number[];
    x_deg: number[];
    y_deg: number[];
    top3: Array<{ word: string; score: number }>;
  }>;
};

function loadGolden(): Golden {
  const path = join(
    __dirname,
    "testdata",
    "decoder_parity_golden_v2_30.json",
  );
  return JSON.parse(readFileSync(path, "utf8")) as Golden;
}

function loadLexicon() {
  const path = join(
    __dirname,
    "../../public/decoder/lexicon_en_v2.tsv",
  );
  return parseLexiconTsv(readFileSync(path, "utf8"));
}

describe("decoder v2 parity vs Python golden", () => {
  it("matches Python top-1 ≥99% and top-3 set ≥97%", () => {
    const golden = loadGolden();
    const lexicon = loadLexicon();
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

    let top1 = 0;
    let top3Set = 0;
    const latencies: number[] = [];
    for (const c of golden.cases) {
      const t0 = performance.now();
      const out = dec.decodeTrace({
        t_ms: c.t_ms,
        x_deg: c.x_deg,
        y_deg: c.y_deg,
      });
      latencies.push(performance.now() - t0);
      const pyTop1 = c.top3[0]?.word;
      const tsTop1 = out[0]?.word;
      if (pyTop1 && tsTop1 === pyTop1) top1 += 1;
      const pySet = new Set(c.top3.map((x) => x.word));
      const tsSet = new Set(out.slice(0, 3).map((x) => x.word));
      let same = pySet.size === tsSet.size;
      if (same) {
        for (const w of pySet) {
          if (!tsSet.has(w)) {
            same = false;
            break;
          }
        }
      }
      if (same) top3Set += 1;
    }

    const n = golden.n;
    const top1Rate = top1 / n;
    const top3Rate = top3Set / n;
    console.log(
      `parity top1=${top1}/${n} (${top1Rate.toFixed(4)}) top3set=${top3Set}/${n} (${top3Rate.toFixed(4)})`,
    );
    expect(top1Rate).toBeGreaterThanOrEqual(0.99);
    expect(top3Rate).toBeGreaterThanOrEqual(0.97);

    const sorted = [...latencies].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
    console.log(
      `decode-path p95=${p95.toFixed(2)}ms median=${sorted[Math.floor(sorted.length / 2)]!.toFixed(2)}ms`,
    );
    expect(p95).toBeLessThan(150);
  }, 120_000);
});
