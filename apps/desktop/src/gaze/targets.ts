import type { CalibrationTarget } from "./types";

/** Classic 3×3 fixation grid in the calibration plane. */
export function ninePointTargets(): CalibrationTarget[] {
  const xs = [0.1, 0.5, 0.9];
  const ys = [0.1, 0.5, 0.9];
  const out: CalibrationTarget[] = [];
  let i = 0;
  for (const y of ys) {
    for (const x of xs) {
      i += 1;
      out.push({ id: `cal-${i}`, x, y });
    }
  }
  return out;
}

/** Optional extra interior points (still used for fitting when enabled). */
export function extraFitTargets(): CalibrationTarget[] {
  return [
    { id: "cal-extra-1", x: 0.3, y: 0.3 },
    { id: "cal-extra-2", x: 0.7, y: 0.3 },
    { id: "cal-extra-3", x: 0.3, y: 0.7 },
    { id: "cal-extra-4", x: 0.7, y: 0.7 },
  ];
}

/**
 * Held-out validation targets — never used for fitting.
 * Slightly inset from corners/edges relative to the 9-point set.
 */
export function validationTargets(): CalibrationTarget[] {
  return [
    { id: "val-1", x: 0.25, y: 0.25, validationOnly: true },
    { id: "val-2", x: 0.75, y: 0.25, validationOnly: true },
    { id: "val-3", x: 0.25, y: 0.75, validationOnly: true },
    { id: "val-4", x: 0.75, y: 0.75, validationOnly: true },
  ];
}

export function defaultCalibrationPlan(options?: {
  includeExtras?: boolean;
}): CalibrationTarget[] {
  const fit = [
    ...ninePointTargets(),
    ...(options?.includeExtras ? extraFitTargets() : []),
  ];
  return [...fit, ...validationTargets()];
}
