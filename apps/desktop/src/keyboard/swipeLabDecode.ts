/**
 * Three-way swipe-lab decode on one trace (Task 05.4):
 * static / selfcal / oracle.
 *
 * selfcal never reads the prompt — labels only from its own confident top-1.
 */

import { INTERACTION } from "./interactionConstants";
import type { DecoderV2Candidate, GazeTrace, KeyCentreMap } from "../decoder/types";
import { rankOfIntended } from "./metrics";
import {
  maybeRefitOnlineAffine,
  pairsFromLabeledRawTrace,
  transformTrace,
  type OnlineAffineState,
} from "./swipeLabOnlineAffine";

export type SwipeLabDecoderVariant = "static" | "selfcal" | "oracle";

export type SwipeLabVariantResult = {
  variant: SwipeLabDecoderVariant;
  top1: string | null;
  top3: string[];
  targetRank: number | null;
  decodeLatencyMs: number;
  scoreMargin: number | null;
};

export type SwipeLabTripleDecode = {
  static: SwipeLabVariantResult;
  selfcal: SwipeLabVariantResult;
  oracle: SwipeLabVariantResult;
  /** Updated selfcal state (may gain pairs / new matrix). */
  selfcalState: OnlineAffineState;
  /** Updated oracle state. */
  oracleState: OnlineAffineState;
};

export type DecodeFn = (
  trace: GazeTrace,
) => Promise<{ candidates: DecoderV2Candidate[]; latencyMs: number }>;

function scoreMargin(cands: DecoderV2Candidate[]): number | null {
  if (cands.length < 2) return null;
  // Lower score is better → positive margin means #1 clearly ahead.
  return cands[1]!.score - cands[0]!.score;
}

function packResult(
  variant: SwipeLabDecoderVariant,
  target: string,
  candidates: DecoderV2Candidate[],
  latencyMs: number,
): SwipeLabVariantResult {
  const top3 = candidates.slice(0, 3).map((c) => c.word);
  return {
    variant,
    top1: top3[0] ?? null,
    top3,
    targetRank: rankOfIntended(target, candidates.map((c) => c.word)),
    decodeLatencyMs: latencyMs,
    scoreMargin: scoreMargin(candidates),
  };
}

/**
 * Decode one swipe three ways. `prompt` is used only by the oracle branch
 * for labelling — selfcal must not receive it for learning.
 */
export async function decodeSwipeLabTriple(options: {
  trace: GazeTrace;
  target: string;
  keys: KeyCentreMap;
  decode: DecodeFn;
  selfcalState: OnlineAffineState;
  oracleState: OnlineAffineState;
  /**
   * Structural guard / tests: if set, selfcal learning uses this instead of
   * reading `target`. Production always leaves this undefined so selfcal
   * labels from its own top-1 only.
   */
  selfcalLabelOverride?: string | null;
  confidenceMargin?: number;
}): Promise<SwipeLabTripleDecode> {
  const marginThresh =
    options.confidenceMargin ?? INTERACTION.swipeLabSelfcalScoreMargin;

  const staticRes = await options.decode(options.trace);
  const staticPacked = packResult(
    "static",
    options.target,
    staticRes.candidates,
    staticRes.latencyMs,
  );

  const selfcalTrace = transformTrace(options.trace, options.selfcalState.matrix);
  const selfcalRes = await options.decode(selfcalTrace);
  const selfcalPacked = packResult(
    "selfcal",
    options.target,
    selfcalRes.candidates,
    selfcalRes.latencyMs,
  );

  const oracleTrace = transformTrace(options.trace, options.oracleState.matrix);
  const oracleRes = await options.decode(oracleTrace);
  const oraclePacked = packResult(
    "oracle",
    options.target,
    oracleRes.candidates,
    oracleRes.latencyMs,
  );

  // --- selfcal learning: own top-1 only when confident; NEVER the prompt ---
  let nextSelfcal = options.selfcalState;
  const selfcalLabel =
    options.selfcalLabelOverride !== undefined
      ? options.selfcalLabelOverride
      : selfcalPacked.scoreMargin != null &&
          selfcalPacked.scoreMargin >= marginThresh &&
          selfcalPacked.top1
        ? selfcalPacked.top1
        : null;
  if (selfcalLabel) {
    // Pairs always use raw fixation centres as src; DP aligns in current
    // matrix space. Fitted matrix maps raw → keyboard (Task 05.4a).
    const pairs = pairsFromLabeledRawTrace({
      rawTrace: options.trace,
      labelWord: selfcalLabel,
      keys: options.keys,
      matrix: options.selfcalState.matrix,
    });
    nextSelfcal = maybeRefitOnlineAffine(options.selfcalState, pairs);
  }

  // --- oracle learning: prompted word (same raw-src contract) ---
  const oraclePairs = pairsFromLabeledRawTrace({
    rawTrace: options.trace,
    labelWord: options.target,
    keys: options.keys,
    matrix: options.oracleState.matrix,
  });
  const nextOracle = maybeRefitOnlineAffine(options.oracleState, oraclePairs);

  return {
    static: staticPacked,
    selfcal: selfcalPacked,
    oracle: oraclePacked,
    selfcalState: nextSelfcal,
    oracleState: nextOracle,
  };
}

/** Test helper: assert selfcal path does not close over the prompt string. */
export function selfcalLabelFromDecoderOnly(options: {
  top1: string | null;
  scoreMargin: number | null;
  prompt: string;
  confidenceMargin?: number;
}): string | null {
  const thresh =
    options.confidenceMargin ?? INTERACTION.swipeLabSelfcalScoreMargin;
  // Deliberately ignore options.prompt — structural contract for tests.
  void options.prompt;
  if (
    options.top1 &&
    options.scoreMargin != null &&
    options.scoreMargin >= thresh
  ) {
    return options.top1;
  }
  return null;
}
