/**
 * Collector keyboard: glance-lab row offsets, fixed 170 mm letter area (u = 17 mm).
 */

import { GLANCE_LAB_LAYOUT } from "../keyboard/glanceLabLayout";
import {
  letterKeyCentresFromGeometry,
  type KeyCentreDegrees,
} from "../keyboard/pxToDegrees";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import type { KeyRectPx } from "../keyboard/keyboardLayout";

export const COLLECTOR_KEYBOARD_WIDTH_MM = 170;
export const COLLECTOR_KEY_PITCH_MM = 17;

export type CollectorKeyRect = {
  id: string;
  label: string;
  xPx: number;
  yPx: number;
  widthPx: number;
  heightPx: number;
  cxPx: number;
  cyPx: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  cxMm: number;
  cyMm: number;
};

export type CollectorKeyboardGeometry = {
  mode: "physical170";
  viewportWidthPx: number;
  viewportHeightPx: number;
  mmPerPx: number;
  pxPerMm: number;
  letterAreaWidthMm: number;
  letterAreaWidthPx: number;
  uPx: number;
  uMm: number;
  bottomMarginFraction: number;
  keyboard: {
    xPx: number;
    yPx: number;
    widthPx: number;
    heightPx: number;
    xMm: number;
    yMm: number;
    widthMm: number;
    heightMm: number;
  };
  keys: CollectorKeyRect[];
};

/**
 * Layout Mac QWERTY letters at fixed 170 mm width using glance-lab stagger.
 */
export function computeCollectorKeyboardGeometry(options: {
  viewportWidthPx: number;
  viewportHeightPx: number;
  mmPerPx: number;
}): CollectorKeyboardGeometry {
  const { viewportWidthPx, viewportHeightPx, mmPerPx } = options;
  const pxPerMm = 1 / mmPerPx;
  const letterAreaWidthMm = COLLECTOR_KEYBOARD_WIDTH_MM;
  const letterAreaWidthPx = letterAreaWidthMm * pxPerMm;
  const uMm = COLLECTOR_KEY_PITCH_MM;
  const uPx = letterAreaWidthPx / 10;
  const gap = uPx * GLANCE_LAB_LAYOUT.keyGapFraction;
  const keySize = uPx - gap;
  const rowCount = GLANCE_LAB_LAYOUT.letterRows.length;
  const keyboardHeightPx = rowCount * uPx;
  const bottomMargin = viewportHeightPx * GLANCE_LAB_LAYOUT.bottomMarginFraction;
  const keyboardBottom = viewportHeightPx - bottomMargin;
  const keyboardTop = keyboardBottom - keyboardHeightPx;
  const keyboardLeft = (viewportWidthPx - letterAreaWidthPx) / 2;

  const keys: CollectorKeyRect[] = [];
  GLANCE_LAB_LAYOUT.letterRows.forEach((row, rowIndex) => {
    const offsetU = GLANCE_LAB_LAYOUT.rowOffsetU[rowIndex] ?? 0;
    const rowStart = keyboardLeft + offsetU * uPx;
    const y = keyboardTop + rowIndex * uPx + gap / 2;
    row.forEach((letter, i) => {
      const x = rowStart + i * uPx + gap / 2;
      const widthPx = keySize;
      const heightPx = keySize;
      keys.push({
        id: letter,
        label: letter.toUpperCase(),
        xPx: x,
        yPx: y,
        widthPx,
        heightPx,
        cxPx: x + widthPx / 2,
        cyPx: y + heightPx / 2,
        xMm: x * mmPerPx,
        yMm: y * mmPerPx,
        widthMm: widthPx * mmPerPx,
        heightMm: heightPx * mmPerPx,
        cxMm: (x + widthPx / 2) * mmPerPx,
        cyMm: (y + heightPx / 2) * mmPerPx,
      });
    });
  });

  return {
    mode: "physical170",
    viewportWidthPx,
    viewportHeightPx,
    mmPerPx,
    pxPerMm,
    letterAreaWidthMm,
    letterAreaWidthPx,
    uPx,
    uMm,
    bottomMarginFraction: GLANCE_LAB_LAYOUT.bottomMarginFraction,
    keyboard: {
      xPx: keyboardLeft,
      yPx: keyboardTop,
      widthPx: letterAreaWidthPx,
      heightPx: keyboardHeightPx,
      xMm: keyboardLeft * mmPerPx,
      yMm: keyboardTop * mmPerPx,
      widthMm: letterAreaWidthMm,
      heightMm: keyboardHeightPx * mmPerPx,
    },
    keys,
  };
}

export function collectorKeysDeg(options: {
  geo: CollectorKeyboardGeometry;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
}): Record<string, KeyCentreDegrees> {
  const letters = options.geo.keys.map(
    (k): KeyRectPx => ({
      id: k.id,
      label: k.label,
      kind: "letter",
      x: k.xPx,
      y: k.yPx,
      width: k.widthPx,
      height: k.heightPx,
      cx: k.cxPx,
      cy: k.cyPx,
    }),
  );
  return letterKeyCentresFromGeometry({
    letters,
    plane: options.plane,
    ctx: options.ctx,
    physical: options.physical,
  });
}
