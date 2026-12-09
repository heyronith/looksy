import { describe, expect, it } from "vitest";
import type { DecoderV2Candidate, GazeTrace, KeyCentreMap } from "../decoder/types";
import {
  decodeSwipeLabTriple,
  selfcalLabelFromDecoderOnly,
} from "./swipeLabDecode";
import {
  identityOnlineAffine,
  type OnlineAffineState,
} from "./swipeLabOnlineAffine";

const KEYS: KeyCentreMap = Object.fromEntries(
  "abcdefghijklmnopqrstuvwxyz".split("").map((letter, i) => [
    letter,
    {
      letter,
      x_deg: -10 + (i % 10) * 2,
      y_deg: -2 + Math.floor(i / 10) * 2,
    },
  ]),
);

function cands(
  words: Array<[string, number]>,
): DecoderV2Candidate[] {
  return words.map(([word, score]) => ({
    word,
    score,
    align_cost: score,
    v1_score: score,
    neg_log_prob: 1,
  }));
}

describe("swipe lab three-way decode (05.4)", () => {
  it("selfcal never reads the prompt (structural)", () => {
    const label = selfcalLabelFromDecoderOnly({
      top1: "car",
      scoreMargin: 1.0,
      prompt: "cat",
    });
    expect(label).toBe("car");
    expect(label).not.toBe("cat");

    const weak = selfcalLabelFromDecoderOnly({
      top1: "car",
      scoreMargin: 0.01,
      prompt: "cat",
    });
    expect(weak).toBeNull();
  });

  it("oracle labels from the prompt; selfcal from its own top-1", async () => {
    const trace: GazeTrace = {
      t_ms: [0, 40, 80, 120, 160, 200, 240, 280],
      x_deg: [-4, -4.1, -5.5, -6, -3, -1, 0, 0.1],
      y_deg: [2, 2.1, 1, 0, -1, -1.5, -2, -2.1],
    };

    let selfcalState: OnlineAffineState = identityOnlineAffine();
    let oracleState: OnlineAffineState = identityOnlineAffine();
    const seenLabels: { selfcal: string | null; oracle: string }[] = [];

    // Enough confident selfcal words to accumulate pairs; decode always returns
    // a confident top-1 that is NOT the prompt.
    for (let i = 0; i < 10; i += 1) {
      const decode = async () => ({
        candidates: cands([
          ["car", 0.5],
          ["cab", 1.0],
          ["cap", 1.2],
        ]),
        latencyMs: 3,
      });
      const triple = await decodeSwipeLabTriple({
        trace,
        target: "cat",
        keys: KEYS,
        decode,
        selfcalState,
        oracleState,
      });
      seenLabels.push({
        selfcal: triple.selfcal.top1,
        oracle: "cat",
      });
      // Structural: selfcal learning path used override null vs prompt
      const structural = selfcalLabelFromDecoderOnly({
        top1: triple.selfcal.top1,
        scoreMargin: triple.selfcal.scoreMargin,
        prompt: "cat",
      });
      expect(structural).toBe("car");
      expect(structural).not.toBe("cat");
      selfcalState = triple.selfcalState;
      oracleState = triple.oracleState;
    }

    expect(seenLabels.every((s) => s.selfcal === "car")).toBe(true);
    // Oracle accumulates pairs from the prompt; selfcal from "car".
    expect(oracleState.pairs.length).toBeGreaterThan(0);
    expect(selfcalState.pairs.length).toBeGreaterThan(0);
  });

  it("oracle versus selfcal labelling sources differ", async () => {
    // Long enough for I-DT fixations so both learners can emit pairs.
    const t_ms: number[] = [];
    const x_deg: number[] = [];
    const y_deg: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      t_ms.push(i * 40);
      // Dwell near c, then a, then t
      const stage = Math.floor(i / 20);
      x_deg.push(stage === 0 ? -4 : stage === 1 ? -6 : 0);
      y_deg.push(stage === 0 ? 2 : stage === 1 ? 0 : -2);
    }
    const trace: GazeTrace = { t_ms, x_deg, y_deg };
    const decode = async () => ({
      candidates: cands([
        ["dog", 0.4],
        ["dot", 0.9],
      ]),
      latencyMs: 1,
    });
    const triple = await decodeSwipeLabTriple({
      trace,
      target: "cat",
      keys: KEYS,
      decode,
      selfcalState: identityOnlineAffine(),
      oracleState: identityOnlineAffine(),
    });
    const selfcalLabel = selfcalLabelFromDecoderOnly({
      top1: triple.selfcal.top1,
      scoreMargin: triple.selfcal.scoreMargin,
      prompt: "cat",
    });
    expect(selfcalLabel).toBe("dog");
    expect(selfcalLabel).not.toBe("cat");
    // Oracle learns from the prompt; selfcal from its own top-1.
    expect(triple.oracleState.pairs.length).toBeGreaterThan(0);
    expect(triple.selfcalState.pairs.length).toBeGreaterThan(0);
  });
});
