import { describe, expect, it } from "vitest";
import type {
  DecoderV2Candidate,
  GazeTrace,
  KeyCentreDegrees,
} from "../decoder/types";
import {
  decodeSwipeLabV2Dual,
  identitySelfcalBias,
  translateTrace,
} from "./swipeLabV2Decode";
import { computeGlanceCheckStats } from "./swipeLabV2Noise";

function cand(word: string, score: number): DecoderV2Candidate {
  return {
    word,
    score,
    align_cost: score,
    v1_score: 0,
    neg_log_prob: 0,
  };
}

function key(letter: string, x: number, y: number): KeyCentreDegrees {
  return { letter, x_deg: x, y_deg: y };
}

describe("swipe lab v2 dual decode (05.6)", () => {
  it("σ from the glance check reaches the decoder", async () => {
    const glance = computeGlanceCheckStats([
      { dxDeg: 2, dyDeg: 0 },
      { dxDeg: -2, dyDeg: 0 },
      { dxDeg: 0, dyDeg: 2 },
      { dxDeg: 0, dyDeg: -2 },
    ]);
    const seen: Array<{
      alignSigmaDeg?: number;
      fixationBiasDeg?: [number, number];
    }> = [];
    const decode = async (
      _trace: GazeTrace,
      options?: {
        alignSigmaDeg?: number;
        fixationBiasDeg?: [number, number];
      },
    ) => {
      seen.push({ ...options });
      return {
        candidates: [cand("cat", 1), cand("hat", 2)],
        latencyMs: 1,
      };
    };
    await decodeSwipeLabV2Dual({
      trace: { t_ms: [0, 100], x_deg: [0, 0], y_deg: [0, 0] },
      target: "cat",
      keys: { c: key("c", 0, 0), a: key("a", 1, 0), t: key("t", 2, 0) },
      glance,
      selfcal: identitySelfcalBias(),
      decode,
    });
    expect(seen[0]!.alignSigmaDeg).toBe(glance.alignSigmaDeg);
    expect(seen[0]!.fixationBiasDeg).toEqual([
      glance.biasDxDeg,
      glance.biasDyDeg,
    ]);
    expect(seen[1]!.alignSigmaDeg).toBeUndefined();
  });

  it("bias subtraction shifts the measured fixationBiasDeg", async () => {
    const glance = {
      ...computeGlanceCheckStats([{ dxDeg: 1.5, dyDeg: -0.5 }]),
      gatePass: true,
    };
    const selfcal = { biasDxDeg: 0.5, biasDyDeg: 0.25, nUpdates: 2 };
    let measuredBias: [number, number] | undefined;
    await decodeSwipeLabV2Dual({
      trace: { t_ms: [0], x_deg: [0], y_deg: [0] },
      target: "to",
      keys: { t: key("t", 0, 0), o: key("o", 1, 0) },
      glance,
      selfcal,
      decode: async (_t, options) => {
        if (options?.fixationBiasDeg) measuredBias = options.fixationBiasDeg;
        return {
          candidates: [cand("to", 1), cand("of", 3)],
          latencyMs: 1,
        };
      },
    });
    expect(measuredBias).toBeDefined();
    expect(measuredBias![0]).toBeCloseTo(glance.biasDxDeg + selfcal.biasDxDeg, 6);
    expect(measuredBias![1]).toBeCloseTo(glance.biasDyDeg + selfcal.biasDyDeg, 6);
  });

  it("both variants decode the same trace", async () => {
    const traces: GazeTrace[] = [];
    const glance = computeGlanceCheckStats([
      { dxDeg: 0.2, dyDeg: 0.1 },
      { dxDeg: -0.1, dyDeg: 0 },
    ]);
    const dual = await decodeSwipeLabV2Dual({
      trace: { t_ms: [0, 50, 100], x_deg: [1, 1.1, 1], y_deg: [0, 0, 0] },
      target: "in",
      keys: { i: key("i", 0, 0), n: key("n", 1, 0) },
      glance,
      selfcal: identitySelfcalBias(),
      decode: async (trace) => {
        traces.push(trace);
        return {
          candidates: [cand("in", 1), cand("on", 2), cand("it", 3)],
          latencyMs: 2,
        };
      },
    });
    expect(traces).toHaveLength(2);
    expect(traces[0]).toEqual(traces[1]);
    expect(dual.measured.variant).toBe("v2_measured");
    expect(dual.default.variant).toBe("v2_default");
    expect(dual.measured.top1).toBe("in");
    expect(dual.default.top3).toEqual(["in", "on", "it"]);
  });

  it("translateTrace subtracts bias", () => {
    const out = translateTrace(
      { t_ms: [0], x_deg: [3], y_deg: [4] },
      1,
      2,
    );
    expect(out.x_deg[0]).toBe(2);
    expect(out.y_deg[0]).toBe(2);
  });
});
