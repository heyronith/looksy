/**
 * Aggregate swipe-lab v2 export (Task 05.6 / 05.6b / 05.6d).
 */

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

export type SwipeLabV2InvalidReason =
  | "too_few_fixations"
  | "too_long";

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
  /** Median inter-sample interval during the swipe (Task 05.6e). */
  medianSampleIntervalMs: number | null;
  /** Set when the word was recorded as invalid after retry. */
  invalidReason: SwipeLabV2InvalidReason | null;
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
  camera: {
    widthPx: number;
    heightPx: number;
    /** Track-reported frameRate when known (Task 05.6f). */
    frameRate: number | null;
  };
  /** Crop-only eye-region readback A/B choice (Task 05.6f). */
  cropReadback: boolean;
  /** Glance-lab keyboard width mode (Task 05.6g): `pct60` or `full`. */
  keyboardWidthMode: "full" | "pct60";
  /** Mean adjacent-letter key pitch in degrees for the chosen geometry. */
  keyPitchDeg: number;
  glanceCheck: GlanceCheckStats;
  /** Parallel geometric-gaze gate aggregates (Task 05.6f); not used for typing. */
  glanceCheckGeometric: GlanceCheckStats | null;
  /** Every gate attempt (pass / fail + user choice). */
  gateAttempts: GateAttemptRecord[];
  practiceWordCount: number;
  scoredWordCount: number;
  /** Session-wide median inter-sample interval during typing (Task 05.6e). */
  medianSampleIntervalMs: number | null;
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

/** Max length for any string value in the export (Task 05.6d). */
export const SWIPE_LAB_V2_EXPORT_MAX_STRING = 200;

/** Dictionary word / guess fields: target, top1, top3 entries. */
export const SWIPE_LAB_V2_WORD_FIELD_RE = /^[a-z']{1,32}$/;

const BY_LENGTH_KEYS = new Set(["1-3", "4-5", "6-8"]);

export type SwipeLabV2ExportGuardResult =
  | { ok: true }
  | { ok: false; path: string };

const KEYS = {
  root: ["schemaVersion", "exportedAtMs", "privacy", "experiment"] as const,
  privacy: [
    "containsRawBiometric",
    "containsPerFrameSeries",
    "note",
  ] as const,
  experiment: [
    "schemaVersion",
    "task",
    "createdAtMs",
    "appGitSha",
    "camera",
    "cropReadback",
    "keyboardWidthMode",
    "keyPitchDeg",
    "glanceCheck",
    "glanceCheckGeometric",
    "gateAttempts",
    "practiceWordCount",
    "scoredWordCount",
    "medianSampleIntervalMs",
    "words",
    "totals",
    "traces",
  ] as const,
  camera: ["widthPx", "heightPx", "frameRate"] as const,
  glanceCheck: [
    "n",
    "medianErrDeg",
    "biasDxDeg",
    "biasDyDeg",
    "sigmaXDeg",
    "sigmaYDeg",
    "alignSigmaDeg",
    "gatePass",
    "samplesPerLetter",
  ] as const,
  gateAttempt: [
    "atMs",
    "stats",
    "statsGeometric",
    "distanceLiveMm",
    "distanceBaselineMm",
    "outcome",
    "quality",
  ] as const,
  quality: [
    "baseline",
    "live",
    "drift",
    "warning",
    "warningMessage",
    "thresholds",
  ] as const,
  qualitySnapshot: [
    "faceCentreNormX",
    "faceCentreNormY",
    "distanceMm",
    "yawDeg",
    "pitchDeg",
    "eyeBrightness",
    "eyeContrast",
  ] as const,
  qualityDrift: [
    "distanceChangeFrac",
    "faceCentreMoveFrac",
    "yawChangeDeg",
    "pitchChangeDeg",
    "eyeBrightness",
    "eyeContrast",
  ] as const,
  qualityThresholds: [
    "distanceChangeFrac",
    "faceCentreMoveFrac",
    "yawPitchChangeDeg",
    "eyeBrightnessMin",
    "eyeContrastMin",
  ] as const,
  wordRow: [
    "target",
    "length",
    "frequencyRank",
    "practice",
    "valid",
    "durationMs",
    "fixationCount",
    "heatMapOn",
    "measured",
    "default",
    "medianSampleIntervalMs",
    "invalidReason",
  ] as const,
  variantResult: [
    "variant",
    "top1",
    "top3",
    "targetRank",
    "decodeLatencyMs",
    "scoreMargin",
  ] as const,
  totals: ["measured", "default", "heatMapOff", "heatMapOn"] as const,
  variantTotals: [
    "top1Rate",
    "top3Rate",
    "byLength",
    "meanDurationMs",
    "meanFixationCount",
  ] as const,
  byLengthBucket: ["n", "top1Rate", "top3Rate"] as const,
  traceRow: SWIPE_LAB_V2_TRACE_ROW_KEYS,
  tracePoint: SWIPE_LAB_V2_TRACE_POINT_KEYS,
} as const;

function fail(path: string): SwipeLabV2ExportGuardResult {
  return { ok: false, path };
}

function isTypedArrayOrImageData(value: unknown): boolean {
  if (value == null || typeof value !== "object") return false;
  if (ArrayBuffer.isView(value)) return true;
  if (typeof ImageData !== "undefined" && value instanceof ImageData) {
    return true;
  }
  // Duck-type ImageData (Node test envs may lack the constructor).
  if (
    "data" in value &&
    "width" in value &&
    "height" in value &&
    ArrayBuffer.isView((value as { data: unknown }).data)
  ) {
    return true;
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !isTypedArrayOrImageData(value)
  );
}

function checkKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): SwipeLabV2ExportGuardResult | null {
  const allow = new Set(allowed);
  for (const k of Object.keys(obj)) {
    if (!allow.has(k)) return fail(path ? `${path}.${k}` : k);
  }
  return null;
}

function checkScalar(
  value: unknown,
  path: string,
  options?: { word?: boolean },
): SwipeLabV2ExportGuardResult | null {
  if (value === null) return null;
  if (typeof value === "number" || typeof value === "boolean") return null;
  if (typeof value === "string") {
    if (value.length > SWIPE_LAB_V2_EXPORT_MAX_STRING) return fail(path);
    if (options?.word && !SWIPE_LAB_V2_WORD_FIELD_RE.test(value)) {
      return fail(path);
    }
    return null;
  }
  return fail(path);
}

function checkNumberArray(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!Array.isArray(value)) return fail(path);
  for (let i = 0; i < value.length; i += 1) {
    const bad = checkScalar(value[i], `${path}[${i}]`);
    if (bad) return bad;
    if (typeof value[i] !== "number") return fail(`${path}[${i}]`);
  }
  return null;
}

function checkWordStringArray(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!Array.isArray(value)) return fail(path);
  for (let i = 0; i < value.length; i += 1) {
    const bad = checkScalar(value[i], `${path}[${i}]`, { word: true });
    if (bad) return bad;
    if (typeof value[i] !== "string") return fail(`${path}[${i}]`);
  }
  return null;
}

function checkGlanceCheck(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.glanceCheck, path);
  if (keys) return keys;
  for (const k of KEYS.glanceCheck) {
    if (!(k in value)) continue;
    if (k === "samplesPerLetter") {
      const bad = checkNumberArray(value[k], `${path}.${k}`);
      if (bad) return bad;
      continue;
    }
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkQualitySnapshot(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.qualitySnapshot, path);
  if (keys) return keys;
  for (const k of KEYS.qualitySnapshot) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkQualityDrift(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.qualityDrift, path);
  if (keys) return keys;
  for (const k of KEYS.qualityDrift) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkQualityThresholds(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.qualityThresholds, path);
  if (keys) return keys;
  for (const k of KEYS.qualityThresholds) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkQuality(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (value === null) return null;
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.quality, path);
  if (keys) return keys;
  for (const k of ["baseline", "live"] as const) {
    if (!(k in value)) continue;
    const bad = checkQualitySnapshot(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  if ("drift" in value) {
    const bad = checkQualityDrift(value.drift, `${path}.drift`);
    if (bad) return bad;
  }
  if ("thresholds" in value) {
    const bad = checkQualityThresholds(value.thresholds, `${path}.thresholds`);
    if (bad) return bad;
  }
  for (const k of ["warning", "warningMessage"] as const) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkGateAttempt(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.gateAttempt, path);
  if (keys) return keys;
  if ("stats" in value) {
    const bad = checkGlanceCheck(value.stats, `${path}.stats`);
    if (bad) return bad;
  }
  if ("statsGeometric" in value && value.statsGeometric != null) {
    const bad = checkGlanceCheck(
      value.statsGeometric,
      `${path}.statsGeometric`,
    );
    if (bad) return bad;
  }
  if ("quality" in value) {
    const bad = checkQuality(value.quality, `${path}.quality`);
    if (bad) return bad;
  }
  for (const k of [
    "atMs",
    "distanceLiveMm",
    "distanceBaselineMm",
    "outcome",
  ] as const) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkVariantResult(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (value === null) return null;
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.variantResult, path);
  if (keys) return keys;
  if ("variant" in value) {
    const bad = checkScalar(value.variant, `${path}.variant`);
    if (bad) return bad;
  }
  if ("top1" in value) {
    if (value.top1 !== null) {
      const bad = checkScalar(value.top1, `${path}.top1`, { word: true });
      if (bad) return bad;
    }
  }
  if ("top3" in value) {
    const bad = checkWordStringArray(value.top3, `${path}.top3`);
    if (bad) return bad;
  }
  for (const k of ["targetRank", "decodeLatencyMs", "scoreMargin"] as const) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkWordRow(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.wordRow, path);
  if (keys) return keys;
  if ("target" in value) {
    const bad = checkScalar(value.target, `${path}.target`, { word: true });
    if (bad) return bad;
  }
  for (const k of [
    "length",
    "frequencyRank",
    "practice",
    "valid",
    "durationMs",
    "fixationCount",
    "heatMapOn",
    "medianSampleIntervalMs",
    "invalidReason",
  ] as const) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  for (const k of ["measured", "default"] as const) {
    if (!(k in value)) continue;
    const bad = checkVariantResult(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkByLength(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  for (const k of Object.keys(value)) {
    if (!BY_LENGTH_KEYS.has(k)) return fail(`${path}.${k}`);
    const bucket = value[k];
    if (!isPlainObject(bucket)) return fail(`${path}.${k}`);
    const keys = checkKeys(bucket, KEYS.byLengthBucket, `${path}.${k}`);
    if (keys) return keys;
    for (const bk of KEYS.byLengthBucket) {
      if (!(bk in bucket)) continue;
      const bad = checkScalar(bucket[bk], `${path}.${k}.${bk}`);
      if (bad) return bad;
    }
  }
  return null;
}

function checkVariantTotals(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.variantTotals, path);
  if (keys) return keys;
  if ("byLength" in value) {
    const bad = checkByLength(value.byLength, `${path}.byLength`);
    if (bad) return bad;
  }
  for (const k of [
    "top1Rate",
    "top3Rate",
    "meanDurationMs",
    "meanFixationCount",
  ] as const) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

function checkTracePoint(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.tracePoint, path);
  if (keys) return keys;
  for (const k of KEYS.tracePoint) {
    if (!(k in value)) continue;
    const bad = checkScalar(value[k], `${path}.${k}`);
    if (bad) return bad;
    if (typeof value[k] !== "number") return fail(`${path}.${k}`);
  }
  return null;
}

function checkTraceRow(
  value: unknown,
  path: string,
): SwipeLabV2ExportGuardResult | null {
  if (!isPlainObject(value)) return fail(path);
  const keys = checkKeys(value, KEYS.traceRow, path);
  if (keys) return keys;
  if ("target" in value) {
    const bad = checkScalar(value.target, `${path}.target`, { word: true });
    if (bad) return bad;
  }
  if (!("points" in value) || !Array.isArray(value.points)) {
    return fail(`${path}.points`);
  }
  for (let i = 0; i < value.points.length; i += 1) {
    const bad = checkTracePoint(value.points[i], `${path}.points[${i}]`);
    if (bad) return bad;
  }
  return null;
}

/**
 * Structural export guard (Task 05.6d). Walks the payload object — field
 * names must be on the explicit allow-list; dictionary words in target/top1/
 * top3 are not banned by substring. Returns the first failing path.
 */
export function swipeLabV2ExportIsAllowed(
  payload: unknown,
): SwipeLabV2ExportGuardResult {
  if (!isPlainObject(payload)) return fail("");
  {
    const keys = checkKeys(payload, KEYS.root, "");
    if (keys) return keys;
  }
  if ("schemaVersion" in payload) {
    const bad = checkScalar(payload.schemaVersion, "schemaVersion");
    if (bad) return bad;
  }
  if ("exportedAtMs" in payload) {
    const bad = checkScalar(payload.exportedAtMs, "exportedAtMs");
    if (bad) return bad;
  }
  if ("privacy" in payload) {
    if (!isPlainObject(payload.privacy)) return fail("privacy");
    const keys = checkKeys(payload.privacy, KEYS.privacy, "privacy");
    if (keys) return keys;
    for (const k of KEYS.privacy) {
      if (!(k in payload.privacy)) continue;
      const bad = checkScalar(payload.privacy[k], `privacy.${k}`);
      if (bad) return bad;
    }
  }
  if (!("experiment" in payload) || !isPlainObject(payload.experiment)) {
    return fail("experiment");
  }
  const exp = payload.experiment;
  {
    const keys = checkKeys(exp, KEYS.experiment, "experiment");
    if (keys) return keys;
  }
  for (const k of [
    "schemaVersion",
    "task",
    "createdAtMs",
    "appGitSha",
    "practiceWordCount",
    "scoredWordCount",
    "medianSampleIntervalMs",
    "cropReadback",
    "keyboardWidthMode",
    "keyPitchDeg",
  ] as const) {
    if (!(k in exp)) continue;
    const bad = checkScalar(exp[k], `experiment.${k}`);
    if (bad) return bad;
  }
  if ("keyboardWidthMode" in exp && exp.keyboardWidthMode != null) {
    if (
      exp.keyboardWidthMode !== "pct60" &&
      exp.keyboardWidthMode !== "full"
    ) {
      return fail("experiment.keyboardWidthMode");
    }
  }
  if ("camera" in exp) {
    if (!isPlainObject(exp.camera)) return fail("experiment.camera");
    const keys = checkKeys(exp.camera, KEYS.camera, "experiment.camera");
    if (keys) return keys;
    for (const k of KEYS.camera) {
      if (!(k in exp.camera)) continue;
      const bad = checkScalar(exp.camera[k], `experiment.camera.${k}`);
      if (bad) return bad;
    }
  }
  if ("glanceCheck" in exp) {
    const bad = checkGlanceCheck(exp.glanceCheck, "experiment.glanceCheck");
    if (bad) return bad;
  }
  if ("glanceCheckGeometric" in exp && exp.glanceCheckGeometric != null) {
    const bad = checkGlanceCheck(
      exp.glanceCheckGeometric,
      "experiment.glanceCheckGeometric",
    );
    if (bad) return bad;
  }
  if ("gateAttempts" in exp) {
    if (!Array.isArray(exp.gateAttempts)) {
      return fail("experiment.gateAttempts");
    }
    for (let i = 0; i < exp.gateAttempts.length; i += 1) {
      const bad = checkGateAttempt(
        exp.gateAttempts[i],
        `experiment.gateAttempts[${i}]`,
      );
      if (bad) return bad;
    }
  }
  if ("words" in exp) {
    if (!Array.isArray(exp.words)) return fail("experiment.words");
    for (let i = 0; i < exp.words.length; i += 1) {
      const bad = checkWordRow(exp.words[i], `experiment.words[${i}]`);
      if (bad) return bad;
    }
  }
  if ("totals" in exp) {
    if (!isPlainObject(exp.totals)) return fail("experiment.totals");
    const keys = checkKeys(exp.totals, KEYS.totals, "experiment.totals");
    if (keys) return keys;
    for (const k of KEYS.totals) {
      if (!(k in exp.totals)) continue;
      const bad = checkVariantTotals(
        exp.totals[k],
        `experiment.totals.${k}`,
      );
      if (bad) return bad;
    }
  }
  if ("traces" in exp) {
    if (exp.traces === undefined) {
      // omit is fine; explicit undefined shouldn't appear after JSON round-trip
    } else if (!Array.isArray(exp.traces)) {
      return fail("experiment.traces");
    } else {
      for (let i = 0; i < exp.traces.length; i += 1) {
        const bad = checkTraceRow(
          exp.traces[i],
          `experiment.traces[${i}]`,
        );
        if (bad) return bad;
      }
    }
  }
  // Reject typed arrays / ImageData anywhere under a deep walk of leftover
  // values already covered by per-field checks above.
  return { ok: true };
}

/** Opt-in traces may only contain target + tMs/xDeg/yDeg points. */
export function swipeLabV2TraceFieldsAreAllowed(
  traces: SwipeLabV2Bundle["traces"],
): boolean {
  if (!traces) return true;
  for (let i = 0; i < traces.length; i += 1) {
    const bad = checkTraceRow(traces[i], `traces[${i}]`);
    if (bad) return false;
  }
  return true;
}

/**
 * @deprecated Task 05.6d — text search false-positives on dictionary words.
 * Use {@link swipeLabV2ExportIsAllowed} instead.
 */
export function swipeLabV2PassesAggregateGuard(json: string): boolean {
  try {
    return swipeLabV2ExportIsAllowed(JSON.parse(json)).ok;
  } catch {
    return false;
  }
}

export function defaultSwipeLabV2Filename(exportedAtMs: number): string {
  return `looksy-swipe-lab-v2-${exportedAtMs}.json`;
}
