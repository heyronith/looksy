/**
 * Persisted eye-swipe keyboard calibration (Task 05.3i).
 * Aggregate coefficients only — no frames, patches, or landmarks.
 */

import { invoke } from "@tauri-apps/api/core";
import type { PlaneBounds } from "./types";
import type { PhysicalDisplayConfig } from "./physicalDisplayGeometry";
import { TYPING_TEST_BANNED_TERM_SOURCE } from "../keyboard/typingTestExport";

export const SAVED_KEYBOARD_CALIBRATION_SCHEMA = 1 as const;

export const GEOMETRY_MATCH_TOLERANCE_PX = 2;
export const CAMERA_MATCH_TOLERANCE_PX = 2;
export const PHYSICAL_MATCH_TOLERANCE_MM = 0.5;

export type SavedKeyboardCalibrationV1 = {
  schemaVersion: typeof SAVED_KEYBOARD_CALIBRATION_SCHEMA;
  /** Row-major 2×3 wet_refit affine. */
  wetRefitMatrix: [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  plane: PlaneBounds;
  physical: {
    widthMm: number;
    heightMm: number;
    viewingDistanceMm: number;
  };
  camera: { widthPx: number; heightPx: number };
  appVersion: string;
  savedAtMs: number;
  /** Median error from the in-keyboard G/Q/M check (degrees). */
  keyboardCheckMedianDeg: number | null;
  /** Optional last refresh median (degrees). */
  refreshMedianDeg?: number | null;
};

export type CalibrationMatchContext = {
  plane: PlaneBounds;
  physical: PhysicalDisplayConfig;
  camera: { widthPx: number; heightPx: number };
};

/** In-memory / injectable store for tests and non-Tauri fallbacks. */
export type KeyboardCalibrationStore = {
  read(): Promise<string | null>;
  write(json: string): Promise<void>;
  clear(): Promise<void>;
};

const memorySlot: { json: string | null } = { json: null };

export function memoryKeyboardCalibrationStore(
  slot: { json: string | null } = memorySlot,
): KeyboardCalibrationStore {
  return {
    async read() {
      return slot.json;
    },
    async write(json: string) {
      slot.json = json;
    },
    async clear() {
      slot.json = null;
    },
  };
}

async function tauriStore(): Promise<KeyboardCalibrationStore | null> {
  try {
    return {
      async read() {
        const raw = await invoke<string | null>("load_keyboard_calibration_json");
        return raw;
      },
      async write(json: string) {
        await invoke("save_keyboard_calibration_json", { contents: json });
      },
      async clear() {
        await invoke("delete_keyboard_calibration_json");
      },
    };
  } catch {
    return null;
  }
}

let defaultStore: KeyboardCalibrationStore | null = null;

export function setDefaultKeyboardCalibrationStore(
  store: KeyboardCalibrationStore | null,
): void {
  defaultStore = store;
}

async function resolveStore(
  store?: KeyboardCalibrationStore,
): Promise<KeyboardCalibrationStore> {
  if (store) return store;
  if (defaultStore) return defaultStore;
  const t = await tauriStore();
  return t ?? memoryKeyboardCalibrationStore();
}

export function savedKeyboardCalibrationJson(
  payload: SavedKeyboardCalibrationV1,
): string {
  return `${JSON.stringify(payload)}\n`;
}

export function parseSavedKeyboardCalibration(
  raw: string,
): SavedKeyboardCalibrationV1 | null {
  try {
    const parsed = JSON.parse(raw) as SavedKeyboardCalibrationV1;
    if (parsed.schemaVersion !== SAVED_KEYBOARD_CALIBRATION_SCHEMA) return null;
    if (!Array.isArray(parsed.wetRefitMatrix) || parsed.wetRefitMatrix.length !== 6) {
      return null;
    }
    if (!parsed.plane || !parsed.physical || !parsed.camera) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savedCalibrationPassesAggregateGuard(json: string): boolean {
  return !new RegExp(TYPING_TEST_BANNED_TERM_SOURCE, "i").test(json);
}

export function geometryMatchesSaved(
  saved: SavedKeyboardCalibrationV1,
  live: CalibrationMatchContext,
): boolean {
  const p = saved.plane;
  const lp = live.plane;
  if (
    Math.abs(p.left - lp.left) > GEOMETRY_MATCH_TOLERANCE_PX ||
    Math.abs(p.top - lp.top) > GEOMETRY_MATCH_TOLERANCE_PX ||
    Math.abs(p.width - lp.width) > GEOMETRY_MATCH_TOLERANCE_PX ||
    Math.abs(p.height - lp.height) > GEOMETRY_MATCH_TOLERANCE_PX
  ) {
    return false;
  }
  if (
    Math.abs(saved.physical.widthMm - live.physical.widthMm) >
      PHYSICAL_MATCH_TOLERANCE_MM ||
    Math.abs(saved.physical.heightMm - live.physical.heightMm) >
      PHYSICAL_MATCH_TOLERANCE_MM ||
    Math.abs(saved.physical.viewingDistanceMm - live.physical.viewingDistanceMm) >
      PHYSICAL_MATCH_TOLERANCE_MM
  ) {
    return false;
  }
  if (
    Math.abs(saved.camera.widthPx - live.camera.widthPx) >
      CAMERA_MATCH_TOLERANCE_PX ||
    Math.abs(saved.camera.heightPx - live.camera.heightPx) >
      CAMERA_MATCH_TOLERANCE_PX
  ) {
    return false;
  }
  return true;
}

export async function saveKeyboardCalibration(
  payload: SavedKeyboardCalibrationV1,
  store?: KeyboardCalibrationStore,
): Promise<void> {
  const json = savedKeyboardCalibrationJson(payload);
  if (!savedCalibrationPassesAggregateGuard(json)) {
    throw new Error("Refusing to save keyboard calibration: biometric field detected");
  }
  const s = await resolveStore(store);
  await s.write(json);
}

export async function loadKeyboardCalibration(
  store?: KeyboardCalibrationStore,
): Promise<SavedKeyboardCalibrationV1 | null> {
  const s = await resolveStore(store);
  const raw = await s.read();
  if (!raw) return null;
  return parseSavedKeyboardCalibration(raw);
}

export async function deleteKeyboardCalibration(
  store?: KeyboardCalibrationStore,
): Promise<void> {
  const s = await resolveStore(store);
  await s.clear();
}

export function buildSavedKeyboardCalibration(options: {
  wetRefitMatrix: number[];
  plane: PlaneBounds;
  physical: PhysicalDisplayConfig;
  camera: { widthPx: number; heightPx: number };
  appVersion: string;
  savedAtMs?: number;
  keyboardCheckMedianDeg: number | null;
  refreshMedianDeg?: number | null;
}): SavedKeyboardCalibrationV1 {
  const m = options.wetRefitMatrix;
  if (m.length !== 6) throw new Error("wetRefitMatrix must have 6 numbers");
  return {
    schemaVersion: SAVED_KEYBOARD_CALIBRATION_SCHEMA,
    wetRefitMatrix: [m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!],
    plane: { ...options.plane },
    physical: {
      widthMm: options.physical.widthMm,
      heightMm: options.physical.heightMm,
      viewingDistanceMm: options.physical.viewingDistanceMm,
    },
    camera: { ...options.camera },
    appVersion: options.appVersion,
    savedAtMs: options.savedAtMs ?? Date.now(),
    keyboardCheckMedianDeg: options.keyboardCheckMedianDeg,
    refreshMedianDeg: options.refreshMedianDeg ?? null,
  };
}
