/**
 * Glance-lab Mac-style letter keyboard (Task 05.5).
 * All sizes in one config; key centres converted to degrees from the
 * physical display and live viewing distance.
 *
 * Rows: Q…P at 0, A…L at +0.25u, Z…M at +0.75u. Keys are 1u×1u with a
 * small visual gap. Letter area spans 95% (full) or 60% of screen width,
 * centred, bottom edge 5% above the screen bottom.
 */

import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import {
  letterKeyCentresFromGeometry,
  type KeyCentreDegrees,
} from "./pxToDegrees";
import type { KeyRectPx } from "./keyboardLayout";

export type GlanceLabWidthMode = "full" | "pct60";

export const GLANCE_LAB_LAYOUT = {
  bottomMarginFraction: 0.05,
  /** Letter-area width as a fraction of screen width. */
  widthFraction: {
    full: 0.95,
    pct60: 0.6,
  } as const satisfies Record<GlanceLabWidthMode, number>,
  /** Visual gap between keys as a fraction of key pitch (u). */
  keyGapFraction: 0.04,
  /** Row horizontal offsets in key units u. */
  rowOffsetU: [0, 0.25, 0.75] as const,
  letterRows: [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["z", "x", "c", "v", "b", "n", "m"],
  ] as const,
} as const;

export type GlanceLabKeyRectPx = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
};

export type GlanceLabGeometryPx = {
  widthMode: GlanceLabWidthMode;
  viewportWidth: number;
  viewportHeight: number;
  /** Key pitch in CSS px (= 1u). */
  uPx: number;
  keyWidth: number;
  keyHeight: number;
  keyboard: { x: number; y: number; width: number; height: number };
  keys: GlanceLabKeyRectPx[];
  letters: GlanceLabKeyRectPx[];
};

export function computeGlanceLabGeometryPx(
  viewportWidth: number,
  viewportHeight: number,
  widthMode: GlanceLabWidthMode,
  layout: typeof GLANCE_LAB_LAYOUT = GLANCE_LAB_LAYOUT,
): GlanceLabGeometryPx {
  const areaWidth = viewportWidth * layout.widthFraction[widthMode];
  // Q row has 10 keys; pitch = areaWidth / 10 so the letter area spans exactly.
  const uPx = areaWidth / 10;
  const gap = uPx * layout.keyGapFraction;
  const keySize = uPx - gap;
  const rowCount = layout.letterRows.length;
  const keyboardHeight = rowCount * uPx;
  const bottomMargin = viewportHeight * layout.bottomMarginFraction;
  const keyboardBottom = viewportHeight - bottomMargin;
  const keyboardTop = keyboardBottom - keyboardHeight;
  const keyboardLeft = (viewportWidth - areaWidth) / 2;

  const keys: GlanceLabKeyRectPx[] = [];
  layout.letterRows.forEach((row, rowIndex) => {
    const offsetU = layout.rowOffsetU[rowIndex] ?? 0;
    const rowStart = keyboardLeft + offsetU * uPx;
    const y = keyboardTop + rowIndex * uPx + gap / 2;
    row.forEach((letter, i) => {
      const x = rowStart + i * uPx + gap / 2;
      keys.push({
        id: letter,
        label: letter.toUpperCase(),
        x,
        y,
        width: keySize,
        height: keySize,
        cx: x + keySize / 2,
        cy: y + keySize / 2,
      });
    });
  });

  return {
    widthMode,
    viewportWidth,
    viewportHeight,
    uPx,
    keyWidth: keySize,
    keyHeight: keySize,
    keyboard: {
      x: keyboardLeft,
      y: keyboardTop,
      width: areaWidth,
      height: keyboardHeight,
    },
    keys,
    letters: keys,
  };
}

/**
 * Adapt glance-lab geometry to the swipe-lab region machine's shape
 * (adds the prompt band above the keyboard). Used by swipe lab v2.
 */
export function glanceLabGeometryForSwipeRegions(
  geo: GlanceLabGeometryPx,
): {
  viewportWidth: number;
  viewportHeight: number;
  keyWidth: number;
  keyHeight: number;
  keyboard: { x: number; y: number; width: number; height: number };
  prompt: { x: number; y: number; width: number; height: number };
  keys: GlanceLabKeyRectPx[];
  letters: GlanceLabKeyRectPx[];
} {
  return {
    viewportWidth: geo.viewportWidth,
    viewportHeight: geo.viewportHeight,
    keyWidth: geo.keyWidth,
    keyHeight: geo.keyHeight,
    keyboard: geo.keyboard,
    prompt: {
      x: 0,
      y: 0,
      width: geo.viewportWidth,
      height: Math.max(0, geo.keyboard.y),
    },
    keys: geo.keys,
    letters: geo.letters,
  };
}

/** Row offset in key units for tests / diagnostics. */
export function glanceLabRowOffsetU(rowIndex: number): number {
  return GLANCE_LAB_LAYOUT.rowOffsetU[rowIndex] ?? 0;
}

export function glanceLabKeyCentresDeg(options: {
  geo: GlanceLabGeometryPx;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
}): Record<string, KeyCentreDegrees> {
  const letters = options.geo.letters.map(
    (k): KeyRectPx => ({
      ...k,
      kind: "letter",
    }),
  );
  return letterKeyCentresFromGeometry({
    letters,
    plane: options.plane,
    ctx: options.ctx,
    physical: options.physical,
  });
}

/** Nearest letter key by Euclidean distance in degrees. */
export function nearestGlanceLabKey(
  xDeg: number,
  yDeg: number,
  keysDeg: Record<string, KeyCentreDegrees>,
): { id: string; distDeg: number } | null {
  let best: { id: string; distDeg: number } | null = null;
  for (const [id, k] of Object.entries(keysDeg)) {
    const d = Math.hypot(xDeg - k.x_deg, yDeg - k.y_deg);
    if (!best || d < best.distDeg) best = { id, distDeg: d };
  }
  return best;
}

/**
 * Keys within one key-step of `target` (same row neighbours ±1, or adjacent
 * row roughly under the same column). Used for "within 1 key" hit rate.
 */
export function keysWithinOneStep(targetId: string): Set<string> {
  const rows = GLANCE_LAB_LAYOUT.letterRows;
  let tr = -1;
  let tc = -1;
  for (let r = 0; r < rows.length; r += 1) {
    const c = rows[r]!.indexOf(targetId as never);
    if (c >= 0) {
      tr = r;
      tc = c;
      break;
    }
  }
  const out = new Set<string>([targetId]);
  if (tr < 0) return out;
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < rows[r]!.length; c += 1) {
      if (Math.abs(r - tr) <= 1 && Math.abs(c - tc) <= 1) {
        out.add(rows[r]![c]!);
      }
    }
  }
  return out;
}
