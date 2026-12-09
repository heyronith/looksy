/**
 * Typing-block arrival curve (Task 05.5a).
 * 100 ms bins from 0–700 ms after highlight paint; median error to the
 * current target and to the previous target.
 */

import { median } from "./glanceLabDistance";
import type { GlanceSample } from "./glanceLabWindows";
import { GLANCE_LAB_TIMING } from "./glanceLabWindows";

export type ArrivalBin = {
  /** Bin start in ms after highlight paint (0, 100, …, 600). */
  binStartMs: number;
  /** Median Euclidean error (°) to the current target in this bin. */
  errCurrentDeg: number | null;
  /** Median Euclidean error (°) to the previous target; null if none. */
  errPreviousDeg: number | null;
};

export type ArrivalCurveAggregate = {
  binStartMs: number;
  medianErrCurrentDeg: number | null;
  medianErrPreviousDeg: number | null;
  n: number;
};

export function arrivalBinStartsMs(
  highlightMs: number = GLANCE_LAB_TIMING.typingHighlightMs,
  binMs = 100,
): number[] {
  const out: number[] = [];
  for (let t = 0; t < highlightMs; t += binMs) out.push(t);
  return out;
}

/**
 * Per-glance arrival curve: median error in each 100 ms bin after paint.
 */
export function computeGlanceArrivalBins(options: {
  samples: readonly GlanceSample[];
  onsetMs: number;
  current: { xDeg: number; yDeg: number };
  previous: { xDeg: number; yDeg: number } | null;
  highlightMs?: number;
  binMs?: number;
}): ArrivalBin[] {
  const highlightMs = options.highlightMs ?? GLANCE_LAB_TIMING.typingHighlightMs;
  const binMs = options.binMs ?? 100;
  const starts = arrivalBinStartsMs(highlightMs, binMs);
  return starts.map((binStartMs) => {
    const lo = options.onsetMs + binStartMs;
    const hi = options.onsetMs + binStartMs + binMs;
    const inBin = options.samples.filter((s) => s.tMs >= lo && s.tMs < hi);
    if (!inBin.length) {
      return {
        binStartMs,
        errCurrentDeg: null,
        errPreviousDeg: null,
      };
    }
    const errCurrent = inBin.map((s) =>
      Math.hypot(s.xDeg - options.current.xDeg, s.yDeg - options.current.yDeg),
    );
    const errPrevious =
      options.previous == null
        ? null
        : inBin.map((s) =>
            Math.hypot(
              s.xDeg - options.previous!.xDeg,
              s.yDeg - options.previous!.yDeg,
            ),
          );
    return {
      binStartMs,
      errCurrentDeg: median(errCurrent),
      errPreviousDeg: errPrevious == null ? null : median(errPrevious),
    };
  });
}

/** Aggregate per-bin medians across glances. */
export function aggregateArrivalCurve(
  perGlance: readonly ArrivalBin[][],
): ArrivalCurveAggregate[] {
  if (!perGlance.length) {
    return arrivalBinStartsMs().map((binStartMs) => ({
      binStartMs,
      medianErrCurrentDeg: null,
      medianErrPreviousDeg: null,
      n: 0,
    }));
  }
  const starts = perGlance[0]!.map((b) => b.binStartMs);
  return starts.map((binStartMs, i) => {
    const currents: number[] = [];
    const previous: number[] = [];
    for (const bins of perGlance) {
      const b = bins[i];
      if (!b) continue;
      if (b.errCurrentDeg != null) currents.push(b.errCurrentDeg);
      if (b.errPreviousDeg != null) previous.push(b.errPreviousDeg);
    }
    return {
      binStartMs,
      medianErrCurrentDeg: median(currents),
      medianErrPreviousDeg: median(previous),
      n: currents.length,
    };
  });
}
