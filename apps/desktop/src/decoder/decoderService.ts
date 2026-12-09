/**
 * Worker-side decoder state + message handling (Task 05.3). Kept free of
 * worker globals so the exact worker code path runs under vitest.
 */

import { DecoderV2 } from "./decoderV2";
import { candidatePool, parseLexiconTsv, type Lexicon } from "./lexicon";
import { CANDIDATE_POOL_SIZE, DEFAULT_LEXICON_URL, V2_30_PARAMS } from "./params";
import type { DecoderV2Candidate, KeyCentreDegrees } from "./types";

export type DecoderTraceMessage = {
  t_ms: number[] | Float64Array;
  x_deg: number[] | Float64Array;
  y_deg: number[] | Float64Array;
};

export type HostToDecoder =
  | {
      type: "init";
      requestId: number;
      /** Same-origin URL of the lexicon TSV (default {@link DEFAULT_LEXICON_URL}). */
      lexiconUrl?: string;
      keys: Record<string, KeyCentreDegrees>;
      /** Top-N lexicon words to decode against (default {@link CANDIDATE_POOL_SIZE}). */
      candidatePoolSize?: number;
    }
  | { type: "set_keys"; requestId: number; keys: Record<string, KeyCentreDegrees> }
  | {
      type: "decode";
      requestId: number;
      trace: DecoderTraceMessage;
      /** Task 05.6: override DP σ / fixed fixation bias for measured noise. */
      alignSigmaDeg?: number;
      fixationBiasDeg?: [number, number];
      /** Task 05.6e: override fixation I-DT dispersion (swipe-lab v2). */
      dispersionDeg?: number;
    };

export type DecoderToHost =
  | { type: "ready"; requestId: number; lexiconWords: number; candidateWords: number }
  | {
      type: "decode_result";
      requestId: number;
      candidates: DecoderV2Candidate[];
      /** Decode time inside the worker (excludes postMessage). */
      latencyMs: number;
    }
  | { type: "error"; requestId: number; message: string };

export class DecoderService {
  private lexicon: Lexicon | null = null;
  private pool: string[] = [];
  private decoder: DecoderV2 | null = null;

  constructor(private readonly loadText: (url: string) => Promise<string>) {}

  get ready(): boolean {
    return this.decoder != null;
  }

  private build(keys: Record<string, KeyCentreDegrees>): DecoderV2 {
    if (!this.lexicon) throw new Error("decoder lexicon not loaded");
    return new DecoderV2({
      lexicon: this.lexicon,
      keys,
      params: V2_30_PARAMS,
      candidateWords: this.pool,
    });
  }

  private readyMsg(requestId: number): DecoderToHost {
    return {
      type: "ready",
      requestId,
      lexiconWords: this.lexicon?.size ?? 0,
      candidateWords: this.decoder?.shark.candidateCount ?? 0,
    };
  }

  async handle(msg: HostToDecoder): Promise<DecoderToHost> {
    try {
      switch (msg.type) {
        case "init": {
          this.decoder = null;
          this.lexicon = parseLexiconTsv(await this.loadText(msg.lexiconUrl ?? DEFAULT_LEXICON_URL));
          this.pool = candidatePool(this.lexicon, msg.candidatePoolSize ?? CANDIDATE_POOL_SIZE);
          this.decoder = this.build(msg.keys);
          return this.readyMsg(msg.requestId);
        }
        case "set_keys": {
          this.decoder = this.build(msg.keys);
          return this.readyMsg(msg.requestId);
        }
        case "decode": {
          if (!this.decoder) throw new Error("decoder not initialized");
          const t0 = performance.now();
          const candidates = this.decoder.decodeTrace(msg.trace, {
            alignSigmaDeg: msg.alignSigmaDeg,
            fixationBiasDeg: msg.fixationBiasDeg,
            dispersionDeg: msg.dispersionDeg,
          });
          return {
            type: "decode_result",
            requestId: msg.requestId,
            candidates,
            latencyMs: performance.now() - t0,
          };
        }
      }
    } catch (err) {
      return {
        type: "error",
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
