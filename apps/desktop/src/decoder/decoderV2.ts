import { alignWord } from "./fixationAlign";
import { detectFixationsFromTrace } from "./fixations";
import type { Lexicon } from "./lexicon";
import { V2_30_PARAMS } from "./params";
import { SharkDecoder } from "./shark";
import { collapseDuplicateLetters } from "./simulate";
import type {
  DecoderV2Candidate,
  DecoderV2Params,
  GazeTrace,
  KeyCentreDegrees,
} from "./types";

export class DecoderV2 {
  readonly params: DecoderV2Params;
  readonly keys: Record<string, KeyCentreDegrees>;
  readonly shark: SharkDecoder;
  readonly lexicon: Lexicon;

  constructor(options: {
    lexicon: Lexicon;
    params?: DecoderV2Params;
    keys: Record<string, KeyCentreDegrees>;
    shark?: SharkDecoder;
    candidateWords?: string[];
  }) {
    this.lexicon = options.lexicon;
    this.params = options.params ?? V2_30_PARAMS;
    this.keys = options.keys;
    this.shark =
      options.shark ??
      new SharkDecoder({
        lexicon: options.lexicon,
        params: this.params.shark,
        keys: this.keys,
        candidateWords: options.candidateWords,
      });
  }

  decodeTrace(trace: GazeTrace): DecoderV2Candidate[] {
    const p = this.params;
    const v1 = this.shark.decodeTrace(trace, p.v1_pool);
    if (!v1.length) return [];
    const fixations = detectFixationsFromTrace(trace, {
      minDurationMs: p.min_duration_ms,
      dispersionDeg: p.dispersion_deg,
      smoothSamples: p.smooth_samples,
    });
    const scored: DecoderV2Candidate[] = [];
    for (const c of v1) {
      const nlp = -this.lexicon.logProb(c.word);
      const nKeys = Math.max(1, collapseDuplicateLetters(c.word).length);
      let alignCost = 0;
      let score: number;
      if (!fixations.length) {
        score = p.b_v1 * c.score;
      } else {
        const ar = alignWord(fixations, c.word, this.keys, {
          params: p.align,
          refineBias: true,
        });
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
