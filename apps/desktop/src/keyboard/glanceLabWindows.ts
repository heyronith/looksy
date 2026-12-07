/**
 * Glance-window extraction (Task 05.5 / 05.5a).
 * Typing pace: highlight 700 ms, primary window 350–700 ms after paint.
 * Long stare: highlight 1,200 ms, window 300–1,200 ms after onset.
 */

import { MovingMedian2D } from "./gazeMedian";

export const GLANCE_LAB_TIMING = {
  typingHighlightMs: 700,
  typingWindowStartMs: 350,
  typingWindowEndMs: 700,
  stareHighlightMs: 1_200,
  stareWindowStartMs: 300,
  stareWindowEndMs: 1_200,
  /** Moving-median samples for glance position. */
  medianWindow: 5,
  /** First 3 s of the lab: distance must stay within ±10% of d_cal. */
  distanceSanityMs: 3_000,
  distanceSanityTol: 0.1,
  /**
   * If no RAF paint is recorded within this many ms of scheduling a step,
   * fall back to the scheduled time so the lab never stalls (05.5b).
   */
  paintFallbackMs: 250,
} as const;

export type GlanceLabBlock = "typing" | "stare";

export type GlanceSample = {
  tMs: number;
  xDeg: number;
  yDeg: number;
};

/**
 * Return samples whose timestamps fall in
 * [onsetMs + windowStart, onsetMs + windowEnd] (inclusive).
 */
export function samplesInGlanceWindow(options: {
  samples: readonly GlanceSample[];
  onsetMs: number;
  windowStartMs: number;
  windowEndMs: number;
}): GlanceSample[] {
  const lo = options.onsetMs + options.windowStartMs;
  const hi = options.onsetMs + options.windowEndMs;
  return options.samples.filter((s) => s.tMs >= lo && s.tMs <= hi);
}

/**
 * Median of per-sample coordinates after a short moving-median smooth.
 * Returns null when the window is empty.
 */
export function medianSmoothedGlance(options: {
  samples: readonly GlanceSample[];
  onsetMs: number;
  block: GlanceLabBlock;
  medianWindow?: number;
}): { xDeg: number; yDeg: number; sampleCount: number } | null {
  const timing = GLANCE_LAB_TIMING;
  const windowStartMs =
    options.block === "typing"
      ? timing.typingWindowStartMs
      : timing.stareWindowStartMs;
  const windowEndMs =
    options.block === "typing"
      ? timing.typingWindowEndMs
      : timing.stareWindowEndMs;
  const inWin = samplesInGlanceWindow({
    samples: options.samples,
    onsetMs: options.onsetMs,
    windowStartMs,
    windowEndMs,
  });
  if (!inWin.length) return null;

  const median = new MovingMedian2D();
  const smoothed: Array<{ x: number; y: number }> = [];
  // Smooth across the full buffer leading into the window for continuity,
  // but only collect medians for in-window samples.
  const prelude = options.samples.filter((s) => s.tMs < inWin[0]!.tMs);
  const preN = timing.medianWindow - 1;
  for (const s of prelude.slice(-preN)) {
    median.push(s.xDeg, s.yDeg);
  }
  void options.medianWindow;
  for (const s of inWin) {
    smoothed.push(median.push(s.xDeg, s.yDeg));
  }
  const xs = smoothed.map((p) => p.x).sort((a, b) => a - b);
  const ys = smoothed.map((p) => p.y).sort((a, b) => a - b);
  const mid = xs.length >> 1;
  const xDeg =
    xs.length % 2 === 1 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
  const yDeg =
    ys.length % 2 === 1 ? ys[mid]! : (ys[mid - 1]! + ys[mid]!) / 2;
  return { xDeg, yDeg, sampleCount: inWin.length };
}

export function highlightDurationMs(block: GlanceLabBlock): number {
  return block === "typing"
    ? GLANCE_LAB_TIMING.typingHighlightMs
    : GLANCE_LAB_TIMING.stareHighlightMs;
}
