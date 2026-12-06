/**
 * Aggregate glance-lab export (Task 05.5).
 * Opt-in per-glance records (item-5 fields only).
 */

import type { ArrivalCurveAggregate } from "./glanceLabArrival";
import { TYPING_TEST_BANNED_TERM_SOURCE } from "./typingTestExport";
import type { GlanceLabWidthMode } from "./glanceLabLayout";
import type { GlanceLabBlock } from "./glanceLabWindows";
import {
  computeGlanceBlockStats,
  distanceStats,
  type GlanceBlockStats,
  type GlanceRecord,
} from "./glanceLabStats";

export type GlanceLabCellKey = `${GlanceLabWidthMode}_${GlanceLabBlock}`;

export type GlanceLabBundle = {
  schemaVersion: 1;
  task: "05.5";
  createdAtMs: number;
  appGitSha: string;
  camera: { widthPx: number; heightPx: number };
  calibrationValidationMedianDeg: number | null;
  /** Median (paint − schedule) on the gaze clock. */
  medianRenderDelayMs: number | null;
  /** Steps that used the scheduled time because no RAF paint arrived (05.5b). */
  paintFallbacks: number;
  /** Aggregate typing arrival curve (100 ms bins). */
  arrivalCurve: ArrivalCurveAggregate[];
  distance: {
    dCalMm: number;
    irisPxCal: number | null;
    medianMm: number | null;
    iqrMm: number | null;
    sanityOk: boolean | null;
    sanityLiveMedianMm: number | null;
  };
  cells: Record<
    string,
    GlanceBlockStats & { widthMode: GlanceLabWidthMode; block: GlanceLabBlock }
  >;
  /** Present only when the user opted in. */
  glances?: GlanceRecord[];
};

export type GlanceLabExportV1 = {
  schemaVersion: 1;
  exportedAtMs: number;
  privacy: {
    containsRawBiometric: false;
    containsPerFrameSeries: boolean;
    note: string;
  };
  experiment: GlanceLabBundle;
};

export function buildGlanceLabCells(
  records: readonly GlanceRecord[],
): GlanceLabBundle["cells"] {
  const cells: GlanceLabBundle["cells"] = {};
  for (const widthMode of ["full", "pct60"] as const) {
    for (const block of ["typing", "stare"] as const) {
      const subset = records.filter(
        (r) => r.widthMode === widthMode && r.block === block,
      );
      const stats = computeGlanceBlockStats(subset);
      cells[`${widthMode}_${block}`] = {
        ...stats,
        widthMode,
        block,
      };
    }
  }
  return cells;
}

export function buildGlanceLabExport(options: {
  bundle: GlanceLabBundle;
  includeGlances: boolean;
  nowMs?: number;
}): GlanceLabExportV1 {
  const experiment = structuredClone(options.bundle);
  if (!options.includeGlances) {
    delete experiment.glances;
  }
  return {
    schemaVersion: 1,
    exportedAtMs: options.nowMs ?? Date.now(),
    privacy: {
      containsRawBiometric: false,
      containsPerFrameSeries: Boolean(
        options.includeGlances && experiment.glances?.length,
      ),
      note: options.includeGlances
        ? "Glance-lab aggregate metrics plus opt-in per-glance records (target key, dx/dy deg, nearest key, distance mm, block, width, arrival bins). No camera frames, face mesh, eye crops, or head pose."
        : "Aggregate-only glance-lab metrics (Task 05.5). No per-glance series or biometric payloads.",
    },
    experiment,
  };
}

export function glanceLabExportJson(payload: GlanceLabExportV1): string {
  return `${JSON.stringify(payload)}\n`;
}

export function glanceLabPassesAggregateGuard(json: string): boolean {
  return !new RegExp(TYPING_TEST_BANNED_TERM_SOURCE, "i").test(json);
}

/** Opt-in glance records may only contain item-5 fields. */
export function glanceLabGlanceFieldsAreAllowed(
  glances: GlanceRecord[] | undefined,
): boolean {
  if (!glances) return true;
  const allowed = new Set([
    "targetKey",
    "dxDeg",
    "dyDeg",
    "nearestKey",
    "distanceMm",
    "block",
    "widthMode",
    "word",
    "letterIndex",
    "arrivalBins",
  ]);
  const binAllowed = new Set([
    "binStartMs",
    "errCurrentDeg",
    "errPreviousDeg",
  ]);
  for (const g of glances) {
    for (const k of Object.keys(g)) {
      if (!allowed.has(k)) return false;
    }
    if (g.arrivalBins) {
      for (const b of g.arrivalBins) {
        for (const k of Object.keys(b)) {
          if (!binAllowed.has(k)) return false;
        }
      }
    }
  }
  return true;
}

export function defaultGlanceLabFilename(exportedAtMs: number): string {
  return `looksy-glance-lab-${exportedAtMs}.json`;
}

export function summarizeDistance(
  distancesMm: readonly number[],
): ReturnType<typeof distanceStats> {
  return distanceStats(distancesMm);
}
