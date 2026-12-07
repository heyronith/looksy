/**
 * Task 05.4a — online affine must map raw → keyboard consistently.
 * Distortion: scale 0.9, shear 0.05, offset (1.5°, −1°).
 */
import { describe, expect, it } from "vitest";
import { detectFixationsFromTrace } from "../decoder/fixations";
import type { GazeTrace, KeyCentreMap } from "../decoder/types";
import { V2_30_PARAMS } from "../decoder/params";
import { decodeSwipeLabTriple } from "./swipeLabDecode";
import {
  applyOnlineAffine,
  identityOnlineAffine,
  medianPairResidualDeg,
  pairsFromLabeledRawTrace,
  type OnlineAffineState,
} from "./swipeLabOnlineAffine";
import { swipeLabScoredWords } from "./swipeLabWords";

/** Known synthetic distortion applied to true key centres → raw gaze. */
const DISTORTION = [0.9, 0.05, 1.5, 0.05, 0.9, -1.0] as const;

const KEYS: KeyCentreMap = Object.fromEntries(
  "abcdefghijklmnopqrstuvwxyz".split("").map((letter, i) => [
    letter,
    {
      letter,
      x_deg: -9 + (i % 10) * 2,
      y_deg: -3 + Math.floor(i / 10) * 3,
    },
  ]),
);

const WORDS = swipeLabScoredWords().slice(0, 40);

/** Build a raw trace: dwell exactly on each letter centre, then distort. */
function distortedWordTrace(word: string, wordIndex: number): GazeTrace {
  const t_ms: number[] = [];
  const x_deg: number[] = [];
  const y_deg: number[] = [];
  let t = wordIndex * 10_000;
  for (let li = 0; li < word.length; li += 1) {
    const key = KEYS[word[li]!]!;
    // 12 samples ≈ 440 ms dwell — stable I-DT centroid at the key.
    for (let s = 0; s < 12; s += 1) {
      const raw = applyOnlineAffine(DISTORTION, {
        x: key.x_deg,
        y: key.y_deg,
      });
      t_ms.push(t);
      x_deg.push(raw.x);
      y_deg.push(raw.y);
      t += 40;
    }
    // Brief saccade break (< min fixation duration) so I-DT does not merge
    // neighbouring letters and does not emit a junk mid-saccade fixation.
    if (li < word.length - 1) {
      for (let s = 0; s < 2; s += 1) {
        t_ms.push(t);
        x_deg.push(18 + s * 4);
        y_deg.push(-18 - s * 4);
        t += 40;
      }
    }
  }
  return { t_ms, x_deg, y_deg };
}

function approxEqual(
  a: { x: number; y: number },
  b: { x: number; y: number },
  eps = 1e-9,
): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}

describe("swipe lab online affine coordinate space (05.4a)", () => {
  it("every stored pair's src equals a raw fixation centre (structural)", () => {
    const word = "cat";
    const rawTrace = distortedWordTrace(word, 0);
    const rawFix = detectFixationsFromTrace(rawTrace, {
      minDurationMs: V2_30_PARAMS.min_duration_ms,
      dispersionDeg: V2_30_PARAMS.dispersion_deg,
      smoothSamples: V2_30_PARAMS.smooth_samples,
    });
    expect(rawFix.length).toBeGreaterThanOrEqual(2);

    // After a non-identity matrix, src must still be the raw centres.
    const midMatrix = [0.95, 0.02, 0.5, 0.01, 0.95, -0.4];
    const pairs = pairsFromLabeledRawTrace({
      rawTrace,
      labelWord: word,
      keys: KEYS,
      matrix: midMatrix,
    });
    expect(pairs.length).toBeGreaterThan(0);
    for (const p of pairs) {
      const match = rawFix.some((f) =>
        approxEqual(p.src, { x: f.x_deg, y: f.y_deg }),
      );
      expect(match).toBe(true);
    }
  });

  it("oracle recovers the inverse within 0.2° after 15 words; residual never grows over 40", async () => {
    let oracleState: OnlineAffineState = identityOnlineAffine();
    // Fixed holdout: every letter under the known distortion (not training pairs).
    const holdout = Object.values(KEYS).map((k) => ({
      src: applyOnlineAffine(DISTORTION, { x: k.x_deg, y: k.y_deg }),
      dst: { x: k.x_deg, y: k.y_deg },
    }));
    const residuals: number[] = [];

    for (let i = 0; i < 40; i += 1) {
      const word = WORDS[i]!;
      const trace = distortedWordTrace(word, i);
      const triple = await decodeSwipeLabTriple({
        trace,
        target: word,
        keys: KEYS,
        // Decoder unused for learning path under test; return the prompt.
        decode: async () => ({
          candidates: [
            {
              word,
              score: 0.1,
              align_cost: 0.1,
              v1_score: 0.1,
              neg_log_prob: 1,
            },
            {
              word: "zzzz",
              score: 2.0,
              align_cost: 2.0,
              v1_score: 2.0,
              neg_log_prob: 5,
            },
          ],
          latencyMs: 1,
        }),
        selfcalState: identityOnlineAffine(),
        oracleState,
      });
      oracleState = triple.oracleState;
      const med = medianPairResidualDeg(oracleState.matrix, holdout);
      residuals.push(med ?? Infinity);
    }

    const after15 = residuals[14]!;
    const after40 = residuals[39]!;
    const peakAfter15 = Math.max(...residuals.slice(14));
    console.log(
      `[05.4a oracle] holdout after15=${after15.toFixed(3)}° after40=${after40.toFixed(3)}° peakAfter15=${peakAfter15.toFixed(3)}°`,
    );
    expect(after15).toBeLessThanOrEqual(0.2);
    // Residual stays in the recovered band and does not diverge over 40 words.
    expect(peakAfter15).toBeLessThanOrEqual(0.2);
    expect(after40).toBeLessThanOrEqual(after15 + 0.05);
  });

  it("selfcal with confident own labels converges to within 0.4° after 15 words", async () => {
    let selfcalState: OnlineAffineState = identityOnlineAffine();
    const holdout = Object.values(KEYS).map((k) => ({
      src: applyOnlineAffine(DISTORTION, { x: k.x_deg, y: k.y_deg }),
      dst: { x: k.x_deg, y: k.y_deg },
    }));
    const residuals: number[] = [];

    for (let i = 0; i < 40; i += 1) {
      const word = WORDS[i]!;
      const trace = distortedWordTrace(word, i);
      // Selfcal sees a confident top-1 equal to the true word (own labels only).
      const triple = await decodeSwipeLabTriple({
        trace,
        target: word,
        keys: KEYS,
        decode: async () => ({
          candidates: [
            {
              word,
              score: 0.1,
              align_cost: 0.1,
              v1_score: 0.1,
              neg_log_prob: 1,
            },
            {
              word: "zzzz",
              score: 2.0,
              align_cost: 2.0,
              v1_score: 2.0,
              neg_log_prob: 5,
            },
          ],
          latencyMs: 1,
        }),
        selfcalState,
        oracleState: identityOnlineAffine(),
        // Structural: do not pass the prompt into selfcal learning.
        selfcalLabelOverride: undefined,
      });
      selfcalState = triple.selfcalState;
      const med = medianPairResidualDeg(selfcalState.matrix, holdout);
      residuals.push(med ?? Infinity);
    }

    const after15 = residuals[14]!;
    console.log(
      `[05.4a selfcal] holdout after15=${after15.toFixed(3)}° after40=${residuals[39]!.toFixed(3)}° pairs=${selfcalState.pairs.length}`,
    );
    expect(after15).toBeLessThanOrEqual(0.4);
    expect(selfcalState.pairs.length).toBeGreaterThan(0);
  });
});
