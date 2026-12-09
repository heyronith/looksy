/**
 * Acceptance-only window hooks (Task 06.0e). Only installed when
 * `readTestFlags().acceptance` — never in production Pages builds.
 */
import { useRef } from "react";
import type { MeterSnapshot, SyntheticState } from "../capture/captureController";
import { readTestFlags } from "../lib/testFlags";
import { useMountEffect } from "./hooks";

export type LooksyWindow = Window & {
  __LOOKSY_FORCE_REST?: () => void;
  __LOOKSY_FORCE_PAUSE?: (on: boolean) => void;
  __LOOKSY_SET_SYNTHETIC?: (patch: Partial<SyntheticState>) => void;
  __LOOKSY_GET_STATE?: () => Record<string, unknown>;
  __LOOKSY_METERS?: MeterSnapshot;
  __LOOKSY_CAPTURE_STARTED?: boolean;
  __LOOKSY_REPORT?: Record<string, unknown>;
  __LOOKSY_SCREEN_ENTRY_COUNTS?: Record<string, number>;
};

export function lw(): LooksyWindow {
  return window as LooksyWindow;
}

export type ScreenName =
  | "dots"
  | "guided_demo"
  | "guided"
  | "free_demo"
  | "free"
  | "dots2"
  | "done";

/** Increment `__LOOKSY_SCREEN_ENTRY_COUNTS[name]` once per screen mount. */
export function bumpScreenEntry(name: ScreenName): void {
  if (!readTestFlags().acceptance) return;
  const w = lw();
  const counts = (w.__LOOKSY_SCREEN_ENTRY_COUNTS ??= {});
  counts[name] = (counts[name] ?? 0) + 1;
}

/**
 * Once per mount entry. A ref guard keeps StrictMode's dev double-effect from
 * double counting.
 */
export function useScreenEntry(name: ScreenName): void {
  const counted = useRef(false);
  useMountEffect(() => {
    if (counted.current) return;
    counted.current = true;
    bumpScreenEntry(name);
  });
}
