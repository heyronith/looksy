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
/** Drift session (Task 04.2): validation passes after one calibration. */
export const SPIKE_VALIDATION_PASS_COUNT = 4;
/**
 * Breaks between validation passes (ms). Length must be PASS_COUNT - 1.
 * Pass starts at ~0, ~3, ~6, ~10 min after calibration.
 */
export const SPIKE_BREAKS_MS = [180_000, 180_000, 240_000] as const;
/** Legacy Task 04.1 single short break (kept for the optional quick spike). */
export const SPIKE_BREAK_MS = 30_000;
/** WET calibData cap — only the 3×3 adapt subset is pushed to adapt(). */
export const SPIKE_MAX_POINTS = 9;
/** Trimmed LS for wet_refit: drop worst fraction each iteration. */
export const SPIKE_REFIT_DROP_FRACTION = 0.2;
export const SPIKE_REFIT_MAX_ITERATIONS = 3;

export const WET_SPIKE_BREAK_TEXT =
  "Break — sit as you normally would. You can look away or at your phone. Don't leave this screen.";

export const WET_SPIKE_BREAK_CONTINUE_TEXT = "Press Space to continue";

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

const PASS_SEEDS = [0x85ebca6b, 0xc2b2ae35, 0x27d4eb2d, 0x165667b1] as const;

function shuffleValidationPass(seed: number, pass: number): CalibrationTarget[] {
  const rand = mulberry32(seed ^ PASS_SEEDS[(pass - 1) % PASS_SEEDS.length]!);
  return shuffleInPlace(
    WEBEYETRACK_SPIKE_VALIDATION_TARGETS.map((t) => ({
      ...t,
      id: `pass${pass}-${t.id}`,
    })),
    rand,
  );
}

/**
 * Calibration order: shuffled 9 adapt dots first, then shuffled 16 record-only
 * dots. Validation: `passCount` freshly shuffled copies of the same 16 targets.
 */
export function buildWebEyeTrackSpikeTargets(
  seed: number,
  passCount: number = SPIKE_VALIDATION_PASS_COUNT,
): {
  calibration: CalibrationTarget[];
  validationPasses: CalibrationTarget[][];
  /** @deprecated use validationPasses[0] */
  pass1: CalibrationTarget[];
  /** @deprecated use validationPasses[1] */
  pass2: CalibrationTarget[];
} {
  const randAdapt = mulberry32(seed ^ 0x9e3779b9);
  const randRecord = mulberry32(seed ^ 0x7f4a7c15);

  const adapt = WEBEYETRACK_SPIKE_CALIBRATION_TARGETS.filter(isWetSpikeAdaptTarget).map(
    (t) => ({ ...t, usedForAdapt: true as const }),
  );
  const record = WEBEYETRACK_SPIKE_CALIBRATION_TARGETS.filter(
    (t) => !isWetSpikeAdaptTarget(t),
  ).map((t) => ({ ...t, usedForAdapt: false as const }));

  const validationPasses = Array.from({ length: passCount }, (_, i) =>
    shuffleValidationPass(seed, i + 1),
  );

  return {
    calibration: [
      ...shuffleInPlace(adapt, randAdapt),
      ...shuffleInPlace(record, randRecord),
    ],
    validationPasses,
    pass1: validationPasses[0] ?? [],
    pass2: validationPasses[1] ?? [],
  };
}
