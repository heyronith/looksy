/**
 * Fixation-aware decoder v2: SHARK² prune + DP fixation alignment
 * (port of ml/looksy_ml/decoder/decoder_v2.py).
 */

import { alignWord, wordKeyXY } from "./fixationAlign";
import { detectFixationsFromTrace } from "./fixations";
import type { Lexicon } from "./lexicon";
import { V2_30_PARAMS } from "./params";
import { SharkDecoder } from "./shark";
import { collapseDuplicateLetters } from "./simulate";
import type { DecoderV2Candidate, DecoderV2Params, GazeTrace, KeyCentreMap } from "./types";

export class DecoderV2 {
  readonly lexicon: Lexicon;
  readonly params: DecoderV2Params;
  readonly keys: KeyCentreMap;
  readonly shark: SharkDecoder;
  private readonly keyXYCache = new Map<string, Float64Array>();

  constructor(options: {
    lexicon: Lexicon;
    keys: KeyCentreMap;
    params?: DecoderV2Params;
    candidateWords?: readonly string[];
    shark?: SharkDecoder;
  }) {
    this.lexicon = options.lexicon;
    this.params = options.params ?? V2_30_PARAMS;
    this.keys = options.keys;
    this.shark =
      options.shark ??
      new SharkDecoder({
        lexicon: this.lexicon,
        params: this.params.shark,
        keys: this.keys,
        candidateWords: options.candidateWords,
      });
  }

  private keyXY(word: string): Float64Array {
    let xy = this.keyXYCache.get(word);
    if (!xy) {
      xy = wordKeyXY(word, this.keys);
      this.keyXYCache.set(word, xy);
    }
    return xy;
  }

  /**
   * Decode a gaze trace. Optional overrides (Task 05.6 / 05.6a):
   * - `alignSigmaDeg` replaces DP σ while keeping the rest of v2_30 / shape term
   * - `fixationBiasDeg` subtracts a fixed (dx, dy) first; per-word refineBias
   *   then runs on the bias-subtracted fixations (same as the default path)
   */
  decodeTrace(
    trace: GazeTrace,
    options?: {
      alignSigmaDeg?: number;
      fixationBiasDeg?: readonly [number, number];
      /** Override fixation I-DT dispersion (Task 05.6e swipe-lab v2). */
      dispersionDeg?: number;
    },
  ): DecoderV2Candidate[] {
    const p = this.params;
    // Widened v1 prune: best `v1_pool` by geometric score.
    const v1 = this.shark.decodeTrace(trace, p.v1_pool);
    if (!v1.length) return [];
    const rawFixations = detectFixationsFromTrace(trace, {
      minDurationMs: p.min_duration_ms,
      dispersionDeg: options?.dispersionDeg ?? p.dispersion_deg,
      smoothSamples: p.smooth_samples,
    });
    const fixedBias = options?.fixationBiasDeg;
    // Task 05.6a: subtract measured bias, then refine per word as usual.
    const fixations =
      fixedBias == null
        ? rawFixations
        : rawFixations.map((f) => ({
            ...f,
            x_deg: f.x_deg - fixedBias[0],
            y_deg: f.y_deg - fixedBias[1],
          }));
    const alignParams =
      options?.alignSigmaDeg != null
        ? { ...p.align, sigma_deg: options.alignSigmaDeg }
        : p.align;
    const scored: DecoderV2Candidate[] = [];
    for (const c of v1) {
      const nlp = -this.lexicon.logProb(c.word);
      const nKeys = Math.max(1, collapseDuplicateLetters(c.word).length);
      let alignCost: number;
      let score: number;
      if (!fixations.length) {
        // No usable dwells — fall back to v1 (LM already inside the v1 score).
        alignCost = 0.0;
        score = p.b_v1 * c.score;
      } else {
        const ar = alignWord(fixations, c.word, this.keys, {
          params: alignParams,
          refineBias: true,
          keyXY: this.keyXY(c.word),
        });
        // Length-normalize so under-detection does not prefer short words.
        alignCost = ar.cost / nKeys;
        score = p.a_align * alignCost + p.b_v1 * c.score + p.lambda_lm * nlp;
      }
      scored.push({
        word: c.word,
        score,
        align_cost: alignCost,
        v1_score: c.score,
        neg_log_prob: nlp,
      });
    }
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, p.top_k);
  }
}
