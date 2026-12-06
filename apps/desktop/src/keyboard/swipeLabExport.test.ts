import { describe, expect, it } from "vitest";
import {
  buildSwipeLabExport,
  swipeLabExportJson,
  swipeLabPassesAggregateGuard,
  swipeLabTraceFieldsAreAllowed,
  type SwipeLabBundle,
} from "./swipeLabExport";

function sampleBundle(withTraces: boolean): SwipeLabBundle {
  return {
    schemaVersion: 1,
    task: "05.4",
    createdAtMs: 1,
    appGitSha: "test",
    calibrationSource: "full",
    keyboardCheckMedianDeg: 1.2,
    refreshMedianDeg: 0.8,
    practiceWordCount: 3,
    scoredWordCount: 40,
    words: [
      {
        target: "cat",
        length: 3,
        frequencyRank: 3031,
        durationMs: 900,
        sampleCount: 30,
        fixationCount: 3,
        valid: true,
        practice: true,
        static: {
          top1: "cat",
          top3: ["cat", "car", "cab"],
          targetRank: 1,
          decodeLatencyMs: 4,
        },
        selfcal: {
          top1: "cat",
          top3: ["cat", "car", "cab"],
          targetRank: 1,
          decodeLatencyMs: 5,
        },
        oracle: {
          top1: "cat",
          top3: ["cat", "car", "cab"],
          targetRank: 1,
          decodeLatencyMs: 5,
        },
      },
    ],
    totals: {
      static: { top1HitRate: null, top3HitRate: null, byLength: {} },
      selfcal: { top1HitRate: null, top3HitRate: null, byLength: {} },
      oracle: { top1HitRate: null, top3HitRate: null, byLength: {} },
    },
    affinesEvery10: [],
    traces: withTraces
      ? [
          {
            target: "cat",
            points: [
              { tMs: 0, xDeg: -1, yDeg: 0.5 },
              { tMs: 33, xDeg: -0.8, yDeg: 0.4 },
            ],
          },
        ]
      : undefined,
  };
}

describe("swipe lab export (05.4)", () => {
  it("with traces off contains no points", () => {
    const payload = buildSwipeLabExport({
      bundle: sampleBundle(true),
      includeTraces: false,
    });
    expect(payload.experiment.traces).toBeUndefined();
    const json = swipeLabExportJson(payload);
    expect(json).not.toMatch(/"points"/);
    expect(json).not.toMatch(/"xDeg"/);
    expect(swipeLabPassesAggregateGuard(json)).toBe(true);
  });

  it("with traces on contains only allowed fields", () => {
    const payload = buildSwipeLabExport({
      bundle: sampleBundle(true),
      includeTraces: true,
    });
    expect(payload.experiment.traces).toHaveLength(1);
    expect(swipeLabTraceFieldsAreAllowed(payload.experiment.traces)).toBe(true);
    const json = swipeLabExportJson(payload);
    expect(swipeLabPassesAggregateGuard(json)).toBe(true);
    expect(json).toMatch(/"tMs"/);
    expect(json).toMatch(/"xDeg"/);
    expect(json).toMatch(/"yDeg"/);
    // Banned biometric terms must stay out
    expect(json).not.toMatch(/landmark|patch|image|frameData/i);
  });

  it("rejects exports that smuggle biometric terms", () => {
    const bad = JSON.stringify({
      landmark: true,
      experiment: sampleBundle(false),
    });
    expect(swipeLabPassesAggregateGuard(bad)).toBe(false);
  });
});
