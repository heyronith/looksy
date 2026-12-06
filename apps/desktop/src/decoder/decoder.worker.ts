/**
 * Decoder Web Worker — loads lexicon offline and runs DecoderV2 (Task 05.3).
 */

import { DecoderV2 } from "./decoderV2";
import { parseLexiconTsv, type Lexicon } from "./lexicon";
import { CANDIDATE_POOL_SIZE, V2_30_PARAMS } from "./params";
import { SharkDecoder } from "./shark";
import type { DecoderV2Candidate, GazeTrace, KeyCentreDegrees } from "./types";

export type HostToDecoder =
  | {
      type: "init";
      requestId: number;
      lexiconUrl: string;
      keys: Record<string, KeyCentreDegrees>;
    }
  | {
      type: "set_keys";
      requestId: number;
      keys: Record<string, KeyCentreDegrees>;
    }
  | {
      type: "decode";
      requestId: number;
      trace: { t_ms: number[]; x_deg: number[]; y_deg: number[] };
    };

export type DecoderToHost =
  | { type: "ready"; requestId: number; lexiconWords: number }
  | {
      type: "decode_result";
      requestId: number;
      candidates: DecoderV2Candidate[];
      latencyMs: number;
    }
  | { type: "error"; requestId: number; message: string };

let lexicon: Lexicon | null = null;
let keys: Record<string, KeyCentreDegrees> = {};
let decoder: DecoderV2 | null = null;
let shark: SharkDecoder | null = null;

function rebuildDecoder(): void {
  if (!lexicon || !Object.keys(keys).length) {
    decoder = null;
    return;
  }
  const candidateWords = lexicon
    .topN(CANDIDATE_POOL_SIZE)
    .map((e) => e.word)
    .filter((w) => /^[a-z]+$/.test(w));
  shark = new SharkDecoder({
    lexicon,
    params: V2_30_PARAMS.shark,
    keys,
    candidateWords,
  });
  decoder = new DecoderV2({
    lexicon,
    params: V2_30_PARAMS,
    keys,
    shark,
    candidateWords,
  });
}

self.onmessage = async (ev: MessageEvent<HostToDecoder>) => {
  const msg = ev.data;
  try {
    if (msg.type === "init") {
      const res = await fetch(msg.lexiconUrl);
      if (!res.ok) throw new Error(`lexicon fetch ${res.status}`);
      lexicon = parseLexiconTsv(await res.text());
      keys = msg.keys;
      rebuildDecoder();
      const out: DecoderToHost = {
        type: "ready",
        requestId: msg.requestId,
        lexiconWords: lexicon.size,
      };
      self.postMessage(out);
      return;
    }
    if (msg.type === "set_keys") {
      keys = msg.keys;
      rebuildDecoder();
      const out: DecoderToHost = {
        type: "ready",
        requestId: msg.requestId,
        lexiconWords: lexicon?.size ?? 0,
      };
      self.postMessage(out);
      return;
    }
    if (msg.type === "decode") {
      if (!decoder) throw new Error("decoder not initialized");
      const t0 = performance.now();
      const trace: GazeTrace = {
        t_ms: msg.trace.t_ms,
        x_deg: msg.trace.x_deg,
        y_deg: msg.trace.y_deg,
      };
      const candidates = decoder.decodeTrace(trace);
      const latencyMs = performance.now() - t0;
      const out: DecoderToHost = {
        type: "decode_result",
        requestId: msg.requestId,
        candidates,
        latencyMs,
      };
      self.postMessage(out);
    }
  } catch (err) {
    const out: DecoderToHost = {
      type: "error",
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(out);
  }
};
