/**
 * Eye-swipe reverse-crossing and dwell thresholds (Task 05.3).
 * Keep every interaction timeout in this one file.
 */

export const INTERACTION = {
  /** Gaze rest on a letter before the action pad appears. */
  actionPadDwellMs: 250,
  /** Max time from pad entry back to the same key to confirm start/end. */
  reverseCrossingWindowMs: 1_000,
  /** Candidate-bar replacement dwell. */
  candidateReplaceDwellMs: 400,
  /** ⌫ / space / ↵ dwell. */
  specialKeyDwellMs: 600,
  /**
   * Action pad size relative to the letter key.
   * Pad sits directly above the key; width matches the key, height = this × key height.
   */
  actionPadHeightFraction: 0.55,
  /** Cancel in-progress swipe if face lost longer than this. */
  faceLostCancelMs: 1_000,
  /** Cancel swipe if it lasts longer than this. */
  swipeMaxDurationMs: 8_000,
} as const;
