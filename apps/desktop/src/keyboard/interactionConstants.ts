/**
 * Eye-swipe reverse-crossing and dwell thresholds (Task 05.3 / 05.3b).
 * Keep every interaction timeout in this one file.
 */

export const INTERACTION = {
  /** Gaze rest on a letter before the action pad appears. */
  actionPadDwellMs: 250,
  /**
   * Max time from pad entry back to the same key to confirm start/end.
   * 1.5 s — bottom-row keys are farther from the action strip.
   */
  reverseCrossingWindowMs: 1_500,
  /** Candidate-bar replacement dwell. */
  candidateReplaceDwellMs: 400,
  /** ⌫ / space / ↵ dwell. */
  specialKeyDwellMs: 600,
  /** Cancel in-progress swipe if face lost longer than this. */
  faceLostCancelMs: 1_000,
  /** Cancel swipe if it lasts longer than this. */
  swipeMaxDurationMs: 8_000,
} as const;
