import { pixelToNormalized } from "../lib/geometry";
import type { DisplayPolicy, PlaneBounds, Point2 } from "./types";

/**
 * Coordinate frames used by Task 03 mapping.
 *
 * - `settings_window_local`: CSS viewport coords inside the Settings webview
 *   (getBoundingClientRect). Same-window research mapping only.
 * - `desktop_global`: OS/display pixel space — **unsupported** until native
 *   display-coordinate integration exists.
 * - `floating_keyboard`: separate Tauri keyboard webview — **unsupported**;
 *   Settings viewport rects do not identify that window.
 */
export type CoordinateFrame =
  | "settings_window_local"
  | "desktop_global"
  | "floating_keyboard";

export type MappingSupport =
  | { supported: true; frame: "settings_window_local" }
  | { supported: false; frame: CoordinateFrame; reason: string };

/** Explicit cross-window / global mapping refusal. */
export function mappingSupportFor(frame: CoordinateFrame): MappingSupport {
  if (frame === "settings_window_local") {
    return { supported: true, frame };
  }
  if (frame === "floating_keyboard") {
    return {
      supported: false,
      frame,
      reason:
        "Cross-window mapping to the floating keyboard is unsupported. Settings viewport coordinates do not locate the separate Tauri keyboard webview.",
    };
  }
  return {
    supported: false,
    frame,
    reason:
      "Desktop-global display coordinates are unsupported until native screen-space integration is implemented.",
  };
}

/**
 * Resolve the active `.keyboard-plane` element (key geometry), not an outer wrapper.
 */
export function resolveKeyboardPlaneElement(
  root: ParentNode | null | undefined,
): HTMLElement | null {
  if (!root) return null;
  return root.querySelector('[data-testid="keyboard-plane"], .keyboard-plane');
}

/**
 * Detect / document single-display support.
 * Multi-monitor layouts are rejected rather than silently remapped.
 */
export function assessDisplayPolicy(
  screenLike: {
    width: number;
    height: number;
    isExtended?: boolean;
    availLeft?: number;
    availTop?: number;
  } = typeof window !== "undefined"
    ? (window.screen as unknown as {
        width: number;
        height: number;
        isExtended?: boolean;
        availLeft?: number;
        availTop?: number;
      })
    : { width: 0, height: 0 },
): DisplayPolicy {
  if (screenLike.width <= 0 || screenLike.height <= 0) {
    return {
      supported: false,
      reason: "Screen metrics unavailable",
      singleDisplay: false,
    };
  }
  if (screenLike.isExtended === true) {
    return {
      supported: false,
      reason:
        "Multiple displays detected (screen.isExtended). Task 03 supports a single display only — move Looksy onto one screen and recalibrate.",
      singleDisplay: false,
    };
  }
  const left = screenLike.availLeft ?? 0;
  const top = screenLike.availTop ?? 0;
  if (left < -1 || top < -1) {
    return {
      supported: false,
      reason:
        "Screen origin is not at (0,0); multi-monitor coordinate spaces are unsupported in Task 03.",
      singleDisplay: false,
    };
  }
  return {
    supported: true,
    reason: null,
    singleDisplay: true,
  };
}

/** Calibration-plane normalized → Settings-window-local CSS pixels. */
export function calibrationToSettingsCss(
  point: Point2,
  plane: PlaneBounds,
): Point2 {
  return {
    x: plane.left + point.x * plane.width,
    y: plane.top + point.y * plane.height,
  };
}

/** @deprecated Use calibrationToSettingsCss — values are viewport-local, not desktop-global. */
export function calibrationToScreenCss(
  point: Point2,
  plane: PlaneBounds,
): Point2 {
  return calibrationToSettingsCss(point, plane);
}

export function settingsCssToCalibration(
  css: Point2,
  plane: PlaneBounds,
): Point2 {
  return pixelToNormalized(css.x, css.y, plane.left, plane.top, plane.width, plane.height);
}

/** @deprecated Alias of settingsCssToCalibration. */
export function screenCssToCalibration(
  css: Point2,
  plane: PlaneBounds,
): Point2 {
  return settingsCssToCalibration(css, plane);
}

/**
 * Same-window: Settings-local CSS → keyboard-plane normalized using the
 * **`.keyboard-plane`** bounds (not a wrapper). Does not clamp.
 */
export function settingsCssToKeyboard(
  css: Point2,
  keyboardPlane: PlaneBounds,
): Point2 {
  if (keyboardPlane.width <= 0 || keyboardPlane.height <= 0) {
    throw new Error("Keyboard plane has non-positive size");
  }
  return pixelToNormalized(
    css.x,
    css.y,
    keyboardPlane.left,
    keyboardPlane.top,
    keyboardPlane.width,
    keyboardPlane.height,
  );
}

/** @deprecated Use settingsCssToKeyboard. */
export function screenCssToKeyboard(
  css: Point2,
  keyboardPlane: PlaneBounds,
): Point2 {
  return settingsCssToKeyboard(css, keyboardPlane);
}

/**
 * Same-window research mapping only. Both planes must be measured in the
 * Settings webview. Returns null when keyboard bounds are missing.
 */
export function calibrationToSameWindowKeyboard(
  point: Point2,
  calibrationPlane: PlaneBounds,
  keyboardPlane: PlaneBounds | null,
): Point2 | null {
  if (!keyboardPlane || keyboardPlane.width <= 0 || keyboardPlane.height <= 0) {
    return null;
  }
  const css = calibrationToSettingsCss(point, calibrationPlane);
  return settingsCssToKeyboard(css, keyboardPlane);
}

/** @deprecated Prefer calibrationToSameWindowKeyboard. */
export function calibrationToKeyboard(
  point: Point2,
  calibrationPlane: PlaneBounds,
  keyboardPlane: PlaneBounds,
): Point2 {
  return calibrationToSameWindowKeyboard(point, calibrationPlane, keyboardPlane)!;
}

export function mapToFloatingKeyboard(): MappingSupport {
  return mappingSupportFor("floating_keyboard");
}

export function mapToDesktopGlobal(): MappingSupport {
  return mappingSupportFor("desktop_global");
}

export function boundsFromDomRect(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}): PlaneBounds {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * Mean letter-key width in Settings-local CSS pixels.
 * Uses normalized key widths × measured `.keyboard-plane` width.
 */
export function meanKeyWidthPx(
  keys: Array<{ width: number }>,
  keyboardPlane: PlaneBounds | null,
): number | null {
  if (!keyboardPlane || keyboardPlane.width <= 0) return null;
  const widths = keys.map((k) => k.width).filter((w) => Number.isFinite(w) && w > 0);
  if (!widths.length) return null;
  const meanNorm = widths.reduce((s, w) => s + w, 0) / widths.length;
  return meanNorm * keyboardPlane.width;
}
