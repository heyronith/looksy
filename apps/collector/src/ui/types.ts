import type { MutableRefObject } from "react";
import type { MeterSnapshot } from "../capture/captureController";

export type Phase =
  | "consent"
  | "code"
  | "session_pick"
  | "chrome"
  | "card"
  | "position"
  | "dots"
  | "guided_demo"
  | "guided"
  | "free_demo"
  | "free"
  | "dots2"
  | "done";

/** Phases that require fullscreen (blocking overlay + freeze when not). */
export const FULLSCREEN_PHASES: readonly Phase[] = [
  "dots",
  "guided_demo",
  "guided",
  "free_demo",
  "free",
  "dots2",
];

/** Phases where the ~4 min rest timer may fire. */
export const REST_PHASES: readonly Phase[] = ["dots", "dots2", "guided", "free"];

export const DOT_POSITIONS: ReadonlyArray<readonly [number, number]> = [
  [0.1, 0.1], [0.5, 0.1], [0.9, 0.1],
  [0.1, 0.5], [0.5, 0.5], [0.9, 0.5],
  [0.1, 0.9], [0.5, 0.9], [0.9, 0.9],
  [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7],
];

export const SPEEDS = [600, 450, 300] as const;

/** Guided block progress (lifted into App so rest/pause never loses place). */
export type GuidedProgress = {
  speedIdx: number;
  wordIdx: number;
  letterIdx: number;
  practiceDone: boolean;
};

/** Free block progress. */
export type FreeProgress = {
  wordIdx: number;
  practiceDone: boolean;
  recording: boolean;
};

export const INITIAL_GUIDED: GuidedProgress = {
  speedIdx: 0,
  wordIdx: 0,
  letterIdx: 0,
  practiceDone: false,
};

export const INITIAL_FREE: FreeProgress = {
  wordIdx: 0,
  practiceDone: false,
  recording: false,
};

export type MetersRef = MutableRefObject<MeterSnapshot | null>;
