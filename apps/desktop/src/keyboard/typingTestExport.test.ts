import { describe, expect, it } from "vitest";
import {
  buildTypingTestExport,
  typingTestExportJson,
  typingTestPassesAggregateGuard,
  type TypingTestBundle,
} from "./typingTestExport";

function sampleBundle(): TypingTestBundle {
  return {
    schemaVersion: 1,
    task: "05.3",
    createdAtMs: 1,
    appGitSha: "test",
    engineConfigId: "C4",
    practicePhraseCount: 3,
    scoredPhraseCount: 15,
    phrases: [
      {
        lengthChars: 18,
        wpm: 22,
        wer: 0,
        corrections: 1,
        words: [
          {
            wordLength: 5,
            intendedRank: 1,
            durationMs: 900,
            fixationCount: 4,
          },
        ],
      },
    ],
    session: {
      totalWpm: 20,
      meanWer: 0.05,
      top1HitRate: 0.8,
      top3HitRate: 0.95,
      correctionsTotal: 3,
      accidentalStartOrEnd: 1,
      decodeLatencyMs: { median: 40, p95: 90 },
      gazeEnginePointsEmitted: 900,
      samplesProcessed: 900,
      gestureAttempts: 10,
      completedStarts: 8,
      completedEnds: 7,
      failedGestures: 2,
      accidentalSplits: 1,
      wetRefitValidationMedianDeg: 1.2,
      keyboardAccuracyTargets: [
        { keyId: "g", dxDeg: 0.1, dyDeg: -0.2, errDeg: 0.22 },
        { keyId: "q", dxDeg: 0.0, dyDeg: 0.1, errDeg: 0.1 },
        { keyId: "m", dxDeg: -0.1, dyDeg: 0.0, errDeg: 0.1 },
      ],
      keyboardAccuracyMedianDeg: 0.1,
      geometryMismatch: false,
    },
  };
}

describe("typing test export guard", () => {
  it("passes aggregate-only guard and refuses sample payloads", () => {
    const json = typingTestExportJson(
      buildTypingTestExport({ bundle: sampleBundle(), nowMs: 9 }),
    );
    expect(typingTestPassesAggregateGuard(json)).toBe(true);
    expect(json).toMatch(/"containsRawBiometric":false/);
    const poisoned = json.replace(
      '"note":',
      '"gazeSample":[{"x_deg":1}],"note":',
    );
    expect(typingTestPassesAggregateGuard(poisoned)).toBe(false);
  });
});
