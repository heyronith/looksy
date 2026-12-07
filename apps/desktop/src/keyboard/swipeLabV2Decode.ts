/**
 * Dual-variant swipe-lab v2 decode (Task 05.6):
 * v2-measured (σ + bias from glance check) and v2-default (current V2_30).
 * Selfcal is bias-only from confident measured top-1.
 */

import { detectFixationsFromTrace } from "../decoder/fixations";
import { alignWord } from "../decoder/fixationAlign";
import { V2_30_PARAMS } from "../decoder/params";
import type {
  DecoderV2Candidate,
  GazeTrace,
  KeyCentreMap,
} from "../decoder/types";
import { INTERACTION } from "./interactionConstants";
import { rankOfIntended } from "./metrics";
import type { GlanceCheckStats } from "./swipeLabV2Noise";
import { median } from "./glanceLabDistance";

export type SwipeLabV2Variant = "v2_measured" | "v2_default";

export type SwipeLabV2VariantResult = {
  variant: SwipeLabV2Variant;
  top1: string | null;
  top3: string[];
  targetRank: number | null;
  decodeLatencyMs: number;
  scoreMargin: number | null;
};

export type SelfcalBiasState = {
  biasDxDeg: number;
  biasDyDeg: number;
  nUpdates: number;
};

export function identitySelfcalBias(): SelfcalBiasState {
  return { biasDxDeg: 0, biasDyDeg: 0, nUpdates: 0 };
}

export type DecodeWithOptionsFn = (
  trace: GazeTrace,
  options?: {
    alignSigmaDeg?: number;
    fixationBiasDeg?: [number, number];
    dispersionDeg?: number;
  },
) => Promise<{ candidates: DecoderV2Candidate[]; latencyMs: number }>;

function scoreMargin(cands: DecoderV2Candidate[]): number | null {
  if (cands.length < 2) return null;
  return cands[1]!.score - cands[0]!.score;
}

function pack(
  variant: SwipeLabV2Variant,
  target: string,
  candidates: DecoderV2Candidate[],
  latencyMs: number,
): SwipeLabV2VariantResult {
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
 * Decode the same trace with measured noise and with default V2_30 params.
 * Selfcal updates translation bias only when measured top-1 is confident.
 */
/** Estimate translation bias (gaze − key) from a labeled confident word. */
export function estimateBiasFromLabeledTrace(options: {
  trace: GazeTrace;
  labelWord: string;
  keys: KeyCentreMap;
  alignSigmaDeg: number;
  dispersionDeg?: number;
}): { dxDeg: number; dyDeg: number } | null {
  const fixations = detectFixationsFromTrace(options.trace, {
    minDurationMs: V2_30_PARAMS.min_duration_ms,
    dispersionDeg: options.dispersionDeg ?? V2_30_PARAMS.dispersion_deg,
    smoothSamples: V2_30_PARAMS.smooth_samples,
  });
  if (!fixations.length) return null;
  const ar = alignWord(fixations, options.labelWord, options.keys, {
    params: { ...V2_30_PARAMS.align, sigma_deg: options.alignSigmaDeg },
    refineBias: true,
  });
  if (ar.n_matched < 1) return null;
  return { dxDeg: ar.bias_x, dyDeg: ar.bias_y };
}

export async function decodeSwipeLabV2Dual(options: {
  trace: GazeTrace;
  target: string;
  keys: KeyCentreMap;
  glance: GlanceCheckStats;
  selfcal: SelfcalBiasState;
  decode: DecodeWithOptionsFn;
  confidenceMargin?: number;
  /** Key-relative I-DT dispersion (Task 05.6e). */
  dispersionDeg?: number;
}): Promise<{
  measured: SwipeLabV2VariantResult;
  default: SwipeLabV2VariantResult;
  selfcal: SelfcalBiasState;
}> {
  const marginThresh =
    options.confidenceMargin ?? INTERACTION.swipeLabSelfcalScoreMargin;
  const checkBias: [number, number] = [
    options.glance.biasDxDeg + options.selfcal.biasDxDeg,
    options.glance.biasDyDeg + options.selfcal.biasDyDeg,
  ];
  const dispersionDeg = options.dispersionDeg;

  const measuredRes = await options.decode(options.trace, {
    alignSigmaDeg: options.glance.alignSigmaDeg,
    fixationBiasDeg: checkBias,
    dispersionDeg,
  });
  const measured = pack(
    "v2_measured",
    options.target,
    measuredRes.candidates,
    measuredRes.latencyMs,
  );

  const defaultRes = await options.decode(options.trace, {
    dispersionDeg,
  });
  const def = pack(
    "v2_default",
    options.target,
    defaultRes.candidates,
    defaultRes.latencyMs,
  );

  let nextSelfcal = options.selfcal;
  if (
    measured.top1 &&
    measured.scoreMargin != null &&
    measured.scoreMargin >= marginThresh
  ) {
    const est = estimateBiasFromLabeledTrace({
      trace: options.trace,
      labelWord: measured.top1,
      keys: options.keys,
      alignSigmaDeg: options.glance.alignSigmaDeg,
      dispersionDeg,
    });
    if (est) {
      const alpha = 1 / (nextSelfcal.nUpdates + 2);
      nextSelfcal = {
        biasDxDeg:
          nextSelfcal.biasDxDeg * (1 - alpha) + est.dxDeg * alpha,
        biasDyDeg:
          nextSelfcal.biasDyDeg * (1 - alpha) + est.dyDeg * alpha,
        nUpdates: nextSelfcal.nUpdates + 1,
      };
    }
  }

  return { measured, default: def, selfcal: nextSelfcal };
}

/** Test helper: blend many residual samples into a bias estimate. */
export function blendBiasSamples(
  samples: readonly { dxDeg: number; dyDeg: number }[],
): { dxDeg: number; dyDeg: number } {
  return {
    dxDeg: median(samples.map((s) => s.dxDeg)) ?? 0,
    dyDeg: median(samples.map((s) => s.dyDeg)) ?? 0,
  };
}

/** Apply a pure translation to a trace (bias subtraction helper / tests). */
export function translateTrace(
  trace: GazeTrace,
  dxDeg: number,
  dyDeg: number,
): GazeTrace {
  return {
    t_ms: Array.from(trace.t_ms),
    x_deg: Array.from(trace.x_deg, (x) => x - dxDeg),
    y_deg: Array.from(trace.y_deg, (y) => y - dyDeg),
  };
}
