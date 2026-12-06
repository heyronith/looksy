/**
 * Aggregate swipe-lab export (Task 05.4).
 * Optional opt-in smoothed gaze traces (screen / keyboard-degree points only).
 */

import { TYPING_TEST_BANNED_TERM_SOURCE } from "./typingTestExport";
import type { SwipeLabVariantResult } from "./swipeLabDecode";

export type SwipeLabVariantStats = {
  top1HitRate: number | null;
  top3HitRate: number | null;
  byLength: Record<
    string,
    { n: number; top1HitRate: number | null; top3HitRate: number | null }
  >;
};

export type SwipeLabWordRow = {
  target: string;
  length: number;
  frequencyRank: number;
  durationMs: number;
  sampleCount: number;
  fixationCount: number;
  valid: boolean;
  practice: boolean;
  static: Omit<SwipeLabVariantResult, "variant" | "scoreMargin"> | null;
  selfcal: Omit<SwipeLabVariantResult, "variant" | "scoreMargin"> | null;
  oracle: Omit<SwipeLabVariantResult, "variant" | "scoreMargin"> | null;
};

export type SwipeLabAffineSnapshot = {
  afterWordIndex: number;
  selfcal: number[];
  oracle: number[];
};

/** Opt-in smoothed gaze points — keyboard degrees only. */
export type SwipeLabTracePoint = {
  tMs: number;
  xDeg: number;
  yDeg: number;
};

export type SwipeLabTraceRow = {
  target: string;
  points: SwipeLabTracePoint[];
};

export type SwipeLabBundle = {
  schemaVersion: 1;
  task: "05.4";
  createdAtMs: number;
  appGitSha: string;
  calibrationSource: "full" | "saved+refresh";
  keyboardCheckMedianDeg: number | null;
  refreshMedianDeg: number | null;
  practiceWordCount: number;
  scoredWordCount: number;
  words: SwipeLabWordRow[];
  totals: {
    static: SwipeLabVariantStats;
    selfcal: SwipeLabVariantStats;
    oracle: SwipeLabVariantStats;
  };
  affinesEvery10: SwipeLabAffineSnapshot[];
  /** Present only when the user opted in. */
  traces?: SwipeLabTraceRow[];
};

export type SwipeLabExportV1 = {
  schemaVersion: 1;
  exportedAtMs: number;
  privacy: {
    containsRawBiometric: false;
    containsPerFrameSeries: boolean;
    note: string;
  };
  experiment: SwipeLabBundle;
};

function lengthBucket(len: number): string {
  if (len <= 3) return "1-3";
  if (len <= 5) return "4-5";
  return "6-8";
}

function hitRates(
  rows: SwipeLabWordRow[],
  variant: "static" | "selfcal" | "oracle",
): SwipeLabVariantStats {
  const scored = rows.filter((r) => r.valid && !r.practice);
  const overall = (pick: "top1" | "top3") => {
    if (!scored.length) return null;
    let hits = 0;
    for (const r of scored) {
      const v = r[variant];
      if (!v) continue;
      if (pick === "top1" && v.targetRank === 1) hits += 1;
      if (pick === "top3" && v.targetRank != null && v.targetRank <= 3) hits += 1;
    }
    return hits / scored.length;
  };
  const byLength: SwipeLabVariantStats["byLength"] = {};
  for (const bucket of ["1-3", "4-5", "6-8"] as const) {
    const subset = scored.filter((r) => lengthBucket(r.length) === bucket);
    if (!subset.length) {
      byLength[bucket] = { n: 0, top1HitRate: null, top3HitRate: null };
      continue;
    }
    let t1 = 0;
    let t3 = 0;
    for (const r of subset) {
      const v = r[variant];
      if (!v) continue;
      if (v.targetRank === 1) t1 += 1;
      if (v.targetRank != null && v.targetRank <= 3) t3 += 1;
    }
    byLength[bucket] = {
      n: subset.length,
      top1HitRate: t1 / subset.length,
      top3HitRate: t3 / subset.length,
    };
  }
  return {
    top1HitRate: overall("top1"),
    top3HitRate: overall("top3"),
    byLength,
  };
}

export function computeSwipeLabTotals(
  words: SwipeLabWordRow[],
): SwipeLabBundle["totals"] {
  return {
    static: hitRates(words, "static"),
    selfcal: hitRates(words, "selfcal"),
    oracle: hitRates(words, "oracle"),
  };
}

export function buildSwipeLabExport(options: {
  bundle: SwipeLabBundle;
  includeTraces: boolean;
  nowMs?: number;
}): SwipeLabExportV1 {
  const experiment = structuredClone(options.bundle);
  if (!options.includeTraces) {
    delete experiment.traces;
  }
  return {
    schemaVersion: 1,
    exportedAtMs: options.nowMs ?? Date.now(),
    privacy: {
      containsRawBiometric: false,
      containsPerFrameSeries: Boolean(options.includeTraces && experiment.traces),
      note: options.includeTraces
        ? "Swipe-lab aggregate metrics plus opt-in smoothed gaze points (time + keyboard-degree x/y only). No camera frames, face mesh, eye crops, or head pose."
        : "Aggregate-only swipe-lab metrics (Task 05.4). No per-sample gaze series or biometric payloads.",
    },
    experiment,
  };
}

export function swipeLabExportJson(payload: SwipeLabExportV1): string {
  return `${JSON.stringify(payload)}\n`;
}

/**
 * Aggregate guard. Opt-in traces use allowed field names only
 * (`tMs` / `xDeg` / `yDeg` / `points` / `traces`) — banned biometric terms
 * must still be absent.
 */
export function swipeLabPassesAggregateGuard(json: string): boolean {
  if (new RegExp(TYPING_TEST_BANNED_TERM_SOURCE, "i").test(json)) return false;
  return true;
}

/** Extra structural check for opt-in traces: only allowlisted keys. */
export function swipeLabTraceFieldsAreAllowed(
  traces: SwipeLabTraceRow[] | undefined,
): boolean {
  if (!traces) return true;
  for (const row of traces) {
    const keys = Object.keys(row).sort();
    if (keys.join(",") !== "points,target") return false;
    for (const p of row.points) {
      const pk = Object.keys(p).sort();
      if (pk.join(",") !== "tMs,xDeg,yDeg") return false;
    }
  }
  return true;
}

export function defaultSwipeLabFilename(exportedAtMs: number): string {
  return `looksy-swipe-lab-${exportedAtMs}.json`;
}
