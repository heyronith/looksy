import { mulberry32, shuffleInPlace } from "./auditTargets";
import type { CalibrationTarget } from "./types";

export const SPIKE_CALIB_SETTLE_MS = 800;
export const SPIKE_CALIB_ACCEPTED_FRAMES = 5;
export const SPIKE_CALIB_TIMEOUT_MS = 4_000;
export const SPIKE_CALIB_DOT_COUNT = 25;
export const SPIKE_VALIDATION_SETTLE_MS = 600;
export const SPIKE_VALIDATION_RECORD_MS = 1_000;
export const SPIKE_VALIDATION_TIMEOUT_MS = 3_000;
export const SPIKE_VALIDATION_MIN_ACCEPTED = 5;
export const SPIKE_VALIDATION_TIMEOUT_MIN_SAMPLES = 3;
export const SPIKE_VALIDATION_DOT_COUNT = 16;
/** Short seated break — keeps a full 25+16+16 run within ~5 minutes. */
export const SPIKE_BREAK_MS = 30_000;
export const SPIKE_MAX_POINTS = 25;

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

/** 5×5 grid at odd tenths — disjoint from validation even tenths. */
export const WEBEYETRACK_SPIKE_CALIBRATION_TARGETS = gridPoints(
  [0.1, 0.3, 0.5, 0.7, 0.9],
  "spike-calib",
);

export const WEBEYETRACK_SPIKE_VALIDATION_TARGETS = gridPoints(
  [0.2, 0.4, 0.6, 0.8],
  "spike-val",
);

export function buildWebEyeTrackSpikeTargets(seed: number): {
  calibration: CalibrationTarget[];
  pass1: CalibrationTarget[];
  pass2: CalibrationTarget[];
} {
  const randCalib = mulberry32(seed ^ 0x9e3779b9);
  const rand1 = mulberry32(seed ^ 0x85ebca6b);
  const rand2 = mulberry32(seed ^ 0xc2b2ae35);
  return {
    calibration: shuffleInPlace([...WEBEYETRACK_SPIKE_CALIBRATION_TARGETS], randCalib),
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
