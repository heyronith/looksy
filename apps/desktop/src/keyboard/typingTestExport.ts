/**
 * Aggregate-only typing-test export (Task 05.3 / G4).
 * Never includes gaze samples, landmarks, or frames.
 */

/** Same style as spike/benchmark export guards; also bans gaze sample payloads. */
export const TYPING_TEST_BANNED_TERM_SOURCE =
  "landmark|patch|image|pixel|tensor|frameData|left_iris|right_iris|face_landmarks|ImageData|bitmap|gazeSample|rawGaze";

export type TypingTestWordRow = {
  wordLength: number;
  intendedRank: number | null;
  durationMs: number;
  fixationCount: number;
};

export type TypingTestPhraseRow = {
  lengthChars: number;
  wpm: number | null;
  wer: number | null;
  corrections: number;
  words: TypingTestWordRow[];
};

export type TypingTestBundle = {
  schemaVersion: 1;
  task: "05.3";
  createdAtMs: number;
  appGitSha: string;
  engineConfigId: "C4";
  practicePhraseCount: number;
  scoredPhraseCount: number;
  phrases: TypingTestPhraseRow[];
  session: {
    totalWpm: number | null;
    meanWer: number | null;
    top1HitRate: number | null;
    top3HitRate: number | null;
    correctionsTotal: number;
    accidentalStartOrEnd: number;
    decodeLatencyMs: { median: number | null; p95: number | null };
    /** GazeEngine video-pump points handed to the session. */
    gazeEnginePointsEmitted: number;
    /** Samples fully processed by the ordered session queue. */
    samplesProcessed: number;
    // --- Task 05.3f pilot logging (aggregate only) ---
    /** Gesture attempts inferred from Up events. */
    gestureAttempts: number;
    /** Completed reverse-crossing starts. */
    completedStarts: number;
    /** Completed reverse-crossing ends. */
    completedEnds: number;
    /** Up events with no Return (failed gestures). */
    failedGestures: number;
    /**
     * Word ends where the decoded word count exceeded the phrase's
     * (accidental splits).
     */
    accidentalSplits: number;
    // --- Task 05.3g in-keyboard accuracy check (aggregate only) ---
    /** Quick-check wet_refit validation median (degrees), if available. */
    wetRefitValidationMedianDeg: number | null;
    /** Per-target offsets from the in-keyboard G/Q/M check. */
    keyboardAccuracyTargets: Array<{
      keyId: string;
      dxDeg: number;
      dyDeg: number;
      errDeg: number;
    }>;
    /** Median of the three target errors (degrees). */
    keyboardAccuracyMedianDeg: number | null;
    geometryMismatch: boolean;
  };
};

export type TypingTestExportV1 = {
  schemaVersion: 1;
  exportedAtMs: number;
  privacy: {
    containsRawBiometric: false;
    containsPerFrameSeries: false;
    note: string;
  };
  experiment: TypingTestBundle;
};

export function buildTypingTestExport(options: {
  bundle: TypingTestBundle;
  nowMs?: number;
}): TypingTestExportV1 {
  return {
    schemaVersion: 1,
    exportedAtMs: options.nowMs ?? Date.now(),
    privacy: {
      containsRawBiometric: false,
      containsPerFrameSeries: false,
      note: "Aggregate-only typing-test metrics (Task 05.3). No per-sample gaze series or biometric payloads.",
    },
    experiment: structuredClone(options.bundle),
  };
}

export function typingTestExportJson(payload: TypingTestExportV1): string {
  return `${JSON.stringify(payload)}\n`;
}

export function typingTestPassesAggregateGuard(json: string): boolean {
  return !new RegExp(TYPING_TEST_BANNED_TERM_SOURCE, "i").test(json);
}

export function defaultTypingTestFilename(exportedAtMs: number): string {
  return `looksy-typing-test-${exportedAtMs}.json`;
}
