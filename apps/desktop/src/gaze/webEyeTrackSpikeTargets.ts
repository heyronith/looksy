import { mulberry32, shuffleInPlace } from "./auditTargets";
import type { CalibrationTarget } from "./types";

/** Post-Space settle before collecting frames. */
export const SPIKE_CALIB_SETTLE_MS = 300;
export const SPIKE_CALIB_ACCEPTED_FRAMES = 5;
export const SPIKE_CALIB_TIMEOUT_MS = 4_000;
export const SPIKE_CALIB_DOT_COUNT = 25;
export const SPIKE_ADAPT_DOT_COUNT = 9;
/** Post-Space settle before validation recording window. */
export const SPIKE_VALIDATION_SETTLE_MS = 300;
export const SPIKE_VALIDATION_RECORD_MS = 1_000;
export const SPIKE_VALIDATION_TIMEOUT_MS = 3_000;
export const SPIKE_VALIDATION_MIN_ACCEPTED = 5;
export const SPIKE_VALIDATION_TIMEOUT_MIN_SAMPLES = 3;
export const SPIKE_VALIDATION_DOT_COUNT = 16;
/** Short seated break — keeps a full 25+16+16 run within ~5 minutes. */
export const SPIKE_BREAK_MS = 30_000;
/** WET calibData cap — only the 3×3 adapt subset is pushed to adapt(). */
export const SPIKE_MAX_POINTS = 9;
/** Trimmed LS for wet_refit: drop worst fraction each iteration. */
export const SPIKE_REFIT_DROP_FRACTION = 0.2;
export const SPIKE_REFIT_MAX_ITERATIONS = 3;

function gridPoints(values: number[], prefix: string): CalibrationTarget[] {
  const out: CalibrationTarget[] = [];
  let i = 0;
  for (const y of values) {
    for (const x of values) {
      i += 1;
      out.push({ id: `${prefix}-${i}`, x, y });
    }
  }
  return out;
}

function key(t: { x: number; y: number }): string {
  return `${t.x},${t.y}`;
}

/** 3×3 subset used for WebEyeTrack adapt (same as the working 9-point run). */
export const WEBEYETRACK_SPIKE_ADAPT_TARGETS = gridPoints(
  [0.1, 0.5, 0.9],
  "spike-adapt",
);

/** Full 5×5 odd-tenths calibration grid — disjoint from validation even tenths. */
export const WEBEYETRACK_SPIKE_CALIBRATION_TARGETS = gridPoints(
  [0.1, 0.3, 0.5, 0.7, 0.9],
  "spike-calib",
);

export const WEBEYETRACK_SPIKE_VALIDATION_TARGETS = gridPoints(
  [0.2, 0.4, 0.6, 0.8],
  "spike-val",
);

const ADAPT_KEYS = new Set(WEBEYETRACK_SPIKE_ADAPT_TARGETS.map(key));

export function isWetSpikeAdaptTarget(t: { x: number; y: number }): boolean {
  return ADAPT_KEYS.has(key(t));
}

/**
 * Calibration order: shuffled 9 adapt dots first, then shuffled 16 record-only
 * dots, so the WET model is fixed before record-only + validation.
 */
export function buildWebEyeTrackSpikeTargets(seed: number): {
  calibration: CalibrationTarget[];
  pass1: CalibrationTarget[];
  pass2: CalibrationTarget[];
} {
  const randAdapt = mulberry32(seed ^ 0x9e3779b9);
  const randRecord = mulberry32(seed ^ 0x7f4a7c15);
  const rand1 = mulberry32(seed ^ 0x85ebca6b);
  const rand2 = mulberry32(seed ^ 0xc2b2ae35);

  const adapt = WEBEYETRACK_SPIKE_CALIBRATION_TARGETS.filter(isWetSpikeAdaptTarget).map(
    (t) => ({ ...t, usedForAdapt: true as const }),
  );
  const record = WEBEYETRACK_SPIKE_CALIBRATION_TARGETS.filter(
    (t) => !isWetSpikeAdaptTarget(t),
  ).map((t) => ({ ...t, usedForAdapt: false as const }));

  return {
    calibration: [
      ...shuffleInPlace(adapt, randAdapt),
      ...shuffleInPlace(record, randRecord),
    ],
    pass1: shuffleInPlace(
      WEBEYETRACK_SPIKE_VALIDATION_TARGETS.map((t) => ({ ...t, id: `pass1-${t.id}` })),
      rand1,
    ),
    pass2: shuffleInPlace(
      WEBEYETRACK_SPIKE_VALIDATION_TARGETS.map((t) => ({ ...t, id: `pass2-${t.id}` })),
      rand2,
    ),
  };
}
