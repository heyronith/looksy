/**
 * Aggregate swipe-lab v2 export (Task 05.6 / 05.6b).
 */

import { TYPING_TEST_BANNED_TERM_SOURCE } from "./typingTestExport";
import type {
  GateAttemptRecord,
  GlanceCheckStats,
} from "./swipeLabV2Noise";
import type { SwipeLabV2VariantResult } from "./swipeLabV2Decode";

export type SwipeLabV2TracePoint = {
  tMs: number;
  xDeg: number;
  yDeg: number;
};

export type SwipeLabV2WordRow = {
  target: string;
  length: number;
  frequencyRank: number;
  practice: boolean;
  valid: boolean;
  durationMs: number | null;
  fixationCount: number | null;
  heatMapOn: boolean;
  measured: SwipeLabV2VariantResult | null;
  default: SwipeLabV2VariantResult | null;
};

export type SwipeLabV2VariantTotals = {
  top1Rate: number | null;
  top3Rate: number | null;
  byLength: Record<
    string,
    { n: number; top1Rate: number | null; top3Rate: number | null }
  >;
  meanDurationMs: number | null;
  meanFixationCount: number | null;
};

export type SwipeLabV2Bundle = {
  schemaVersion: 1;
  task: "05.6";
  createdAtMs: number;
  appGitSha: string;
  camera: { widthPx: number; heightPx: number };
  glanceCheck: GlanceCheckStats;
  /** Every gate attempt (pass / fail + user choice). */
  gateAttempts: GateAttemptRecord[];
  practiceWordCount: number;
  scoredWordCount: number;
  words: SwipeLabV2WordRow[];
  totals: {
    measured: SwipeLabV2VariantTotals;
    default: SwipeLabV2VariantTotals;
    heatMapOff: SwipeLabV2VariantTotals;
    heatMapOn: SwipeLabV2VariantTotals;
  };
  traces?: Array<{
    target: string;
    points: SwipeLabV2TracePoint[];
  }>;
};

export type SwipeLabV2ExportV1 = {
  schemaVersion: 1;
  exportedAtMs: number;
  privacy: {
    containsRawBiometric: false;
    containsPerFrameSeries: boolean;
    note: string;
  };
  experiment: SwipeLabV2Bundle;
};

/** Allowed keys on an opt-in swipe gaze-trace row / point (Task 05.6b). */
export const SWIPE_LAB_V2_TRACE_ROW_KEYS = ["points", "target"] as const;
export const SWIPE_LAB_V2_TRACE_POINT_KEYS = ["tMs", "xDeg", "yDeg"] as const;

function lengthBucket(len: number): string {
  if (len <= 3) return "1-3";
  if (len <= 5) return "4-5";
  return "6-8";
}

function rate(hits: number, n: number): number | null {
  return n > 0 ? hits / n : null;
}

function mean(values: readonly number[]): number | null {
  if (!values.length) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function variantTotals(
  rows: readonly SwipeLabV2WordRow[],
  pick: (r: SwipeLabV2WordRow) => SwipeLabV2VariantResult | null,
): SwipeLabV2VariantTotals {
  const scored = rows.filter((r) => !r.practice && r.valid && pick(r));
  let top1 = 0;
  let top3 = 0;
  const byLen = new Map<
    string,
    { n: number; top1: number; top3: number }
  >();
  const durs: number[] = [];
  const fixes: number[] = [];
  for (const r of scored) {
    const v = pick(r)!;
    if (v.targetRank === 1) top1 += 1;
    if (v.targetRank != null && v.targetRank <= 3) top3 += 1;
    const b = lengthBucket(r.length);
    const g = byLen.get(b) ?? { n: 0, top1: 0, top3: 0 };
    g.n += 1;
    if (v.targetRank === 1) g.top1 += 1;
    if (v.targetRank != null && v.targetRank <= 3) g.top3 += 1;
    byLen.set(b, g);
    if (r.durationMs != null) durs.push(r.durationMs);
    if (r.fixationCount != null) fixes.push(r.fixationCount);
  }
  const byLength: SwipeLabV2VariantTotals["byLength"] = {};
  for (const [k, g] of byLen) {
    byLength[k] = {
      n: g.n,
      top1Rate: rate(g.top1, g.n),
      top3Rate: rate(g.top3, g.n),
    };
  }
  return {
    top1Rate: rate(top1, scored.length),
    top3Rate: rate(top3, scored.length),
    byLength,
    meanDurationMs: mean(durs),
    meanFixationCount: mean(fixes),
  };
}

export function computeSwipeLabV2Totals(
  rows: readonly SwipeLabV2WordRow[],
): SwipeLabV2Bundle["totals"] {
  const scored = rows.filter((r) => !r.practice && r.valid);
  return {
    measured: variantTotals(rows, (r) => r.measured),
    default: variantTotals(rows, (r) => r.default),
    heatMapOff: variantTotals(
      scored.filter((r) => !r.heatMapOn),
      (r) => r.measured,
    ),
    heatMapOn: variantTotals(
      scored.filter((r) => r.heatMapOn),
      (r) => r.measured,
    ),
  };
}

export function buildSwipeLabV2Export(options: {
  bundle: SwipeLabV2Bundle;
  includeTraces: boolean;
  nowMs?: number;
}): SwipeLabV2ExportV1 {
  const experiment = structuredClone(options.bundle);
  if (!options.includeTraces) delete experiment.traces;
  return {
    schemaVersion: 1,
    exportedAtMs: options.nowMs ?? Date.now(),
    privacy: {
      containsRawBiometric: false,
      containsPerFrameSeries: Boolean(
        options.includeTraces && experiment.traces?.length,
      ),
      note: options.includeTraces
        ? "Swipe-lab v2 aggregate metrics plus opt-in keyboard-degree swipe traces (tMs/xDeg/yDeg + target). Session-quality lighting/drift are scalar aggregates only. No camera frames, face mesh, or eye crops."
        : "Aggregate-only swipe-lab v2 metrics (Task 05.6 / 05.6c).",
    },
    experiment,
  };
}

export function swipeLabV2ExportJson(payload: SwipeLabV2ExportV1): string {
  return `${JSON.stringify(payload)}\n`;
}

/**
 * Aggregate guard (Task 05.6b). Word-boundary match so camera `widthPx` /
 * `containsPerFrameSeries` / similar keys do not trip `pixel` / `frameData`.
 * Opt-in traces are validated separately via {@link swipeLabV2TraceFieldsAreAllowed}.
 */
export function swipeLabV2PassesAggregateGuard(json: string): boolean {
  const terms = TYPING_TEST_BANNED_TERM_SOURCE.split("|");
  const re = new RegExp(`\\b(?:${terms.join("|")})\\b`, "i");
  return !re.test(json);
}

/** Opt-in traces may only contain target + tMs/xDeg/yDeg points. */
export function swipeLabV2TraceFieldsAreAllowed(
  traces: SwipeLabV2Bundle["traces"],
): boolean {
  if (!traces) return true;
  const rowAllowed = new Set<string>(SWIPE_LAB_V2_TRACE_ROW_KEYS);
  const pointAllowed = new Set<string>(SWIPE_LAB_V2_TRACE_POINT_KEYS);
  for (const row of traces) {
    for (const k of Object.keys(row)) {
      if (!rowAllowed.has(k)) return false;
    }
    if (!Array.isArray(row.points)) return false;
    for (const p of row.points) {
      for (const k of Object.keys(p)) {
        if (!pointAllowed.has(k)) return false;
      }
    }
  }
  return true;
}

export function defaultSwipeLabV2Filename(exportedAtMs: number): string {
  return `looksy-swipe-lab-v2-${exportedAtMs}.json`;
}
