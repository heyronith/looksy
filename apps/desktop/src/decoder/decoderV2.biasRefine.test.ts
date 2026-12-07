/**
 * Task 05.6a: measured fixed bias + per-word refineBias still recovers the word.
 */

import { describe, expect, it } from "vitest";
import { DecoderV2 } from "./decoderV2";
import { Lexicon } from "./lexicon";
import { V2_30_PARAMS } from "./params";
import type { GazeTrace, KeyCentreDegrees } from "./types";
import { alignWord } from "./fixationAlign";
import type { Fixation } from "./types";

function key(letter: string, x: number, y: number): KeyCentreDegrees {
  return { letter, x_deg: x, y_deg: y };
}

function miniLexicon(words: string[]): Lexicon {
  const n = words.length;
  return new Lexicon(
    words.map((word, i) => ({
      word,
      count: n - i,
      log_prob: Math.log((n - i) / ((n * (n + 1)) / 2)),
    })),
  );
}

/** Build a dwell-heavy trace that I-DT will turn into one fixation per centre. */
function dwellTrace(
  centres: Array<{ x: number; y: number }>,
  options: { biasX?: number; biasY?: number; t0?: number } = {},
): GazeTrace {
  const biasX = options.biasX ?? 0;
  const biasY = options.biasY ?? 0;
  let t = options.t0 ?? 0;
  const t_ms: number[] = [];
  const x_deg: number[] = [];
  const y_deg: number[] = [];
  for (const c of centres) {
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      t_ms.push(t);
      x_deg.push(c.x + biasX);
      y_deg.push(c.y + biasY);
    }
    // Brief jump so the next dwell is a new fixation.
    t += 40;
    t_ms.push(t);
    x_deg.push(c.x + biasX + 8);
    y_deg.push(c.y + biasY + 8);
  }
  return { t_ms, x_deg, y_deg };
}

describe("decoder v2 measured bias + refine (05.6a)", () => {
  const keys = {
    c: key("c", 0, 0),
    a: key("a", 3, 0),
    t: key("t", 6, 0),
    h: key("h", 0, 3),
  };

  it("recovers the word when a fixed bias and a per-word residual remain", () => {
    // Global measured bias (+2, +1). After subtracting it, a residual (+1.2, 0)
    // still sits on every fixation — only per-word refineBias removes that.
    const fixed: [number, number] = [2, 1];
    const residual: [number, number] = [1.2, 0];
    const lexicon = miniLexicon(["cat", "hat"]);
    const dec = new DecoderV2({
      lexicon,
      keys,
      params: V2_30_PARAMS,
      candidateWords: ["cat", "hat"],
    });
    const trace = dwellTrace(
      [
        { x: 0, y: 0 },
        { x: 3, y: 0 },
        { x: 6, y: 0 },
      ],
      {
        biasX: fixed[0] + residual[0],
        biasY: fixed[1] + residual[1],
      },
    );

    // Without refine (old 05.6 behaviour): align with only the fixed bias.
    const rawFix: Fixation[] = [
      { x_deg: 0 + fixed[0] + residual[0], y_deg: 0 + fixed[1] + residual[1], duration_ms: 300, t_start_ms: 0, t_end_ms: 300 },
      { x_deg: 3 + fixed[0] + residual[0], y_deg: 0 + fixed[1] + residual[1], duration_ms: 300, t_start_ms: 400, t_end_ms: 700 },
      { x_deg: 6 + fixed[0] + residual[0], y_deg: 0 + fixed[1] + residual[1], duration_ms: 300, t_start_ms: 800, t_end_ms: 1100 },
    ];
    const noRefine = alignWord(rawFix, "cat", keys, {
      params: V2_30_PARAMS.align,
      refineBias: false,
      bias: fixed,
    });
    const preSub = rawFix.map((f) => ({
      ...f,
      x_deg: f.x_deg - fixed[0],
      y_deg: f.y_deg - fixed[1],
    }));
    const withRefine = alignWord(preSub, "cat", keys, {
      params: V2_30_PARAMS.align,
      refineBias: true,
    });
    expect(withRefine.cost).toBeLessThan(noRefine.cost);

    const measured = dec.decodeTrace(trace, {
      alignSigmaDeg: 1.5,
      fixationBiasDeg: fixed,
    });
    expect(measured[0]?.word).toBe("cat");
  });

  it("default decodeTrace (no options) matches an options-free call", () => {
    const lexicon = miniLexicon(["cat", "hat"]);
    const dec = new DecoderV2({
      lexicon,
      keys,
      params: V2_30_PARAMS,
      candidateWords: ["cat", "hat"],
    });
    const trace = dwellTrace([
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 6, y: 0 },
    ]);
    const a = dec.decodeTrace(trace);
    const b = dec.decodeTrace(trace, {});
    expect(a.map((c) => c.word)).toEqual(b.map((c) => c.word));
    expect(a.map((c) => c.score)).toEqual(b.map((c) => c.score));
  });
});
