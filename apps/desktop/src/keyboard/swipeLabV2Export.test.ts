import { describe, expect, it } from "vitest";
import {
  buildSwipeLabV2Export,
  computeSwipeLabV2Totals,
  swipeLabV2ExportJson,
  swipeLabV2PassesAggregateGuard,
  swipeLabV2TraceFieldsAreAllowed,
  type SwipeLabV2Bundle,
} from "./swipeLabV2Export";
import { computeGlanceCheckStats } from "./swipeLabV2Noise";

function sampleBundle(withTraces: boolean): SwipeLabV2Bundle {
  const words = [
    {
      target: "cat",
      length: 3,
      frequencyRank: 1,
      practice: true,
      valid: true,
      durationMs: 800,
      fixationCount: 3,
      heatMapOn: true,
      measured: {
        variant: "v2_measured" as const,
        top1: "cat",
        top3: ["cat", "hat", "car"],
        targetRank: 1,
        decodeLatencyMs: 5,
        scoreMargin: 0.4,
      },
      default: {
        variant: "v2_default" as const,
        top1: "hat",
        top3: ["hat", "cat", "car"],
        targetRank: 2,
        decodeLatencyMs: 5,
        scoreMargin: 0.1,
      },
    },
    {
      target: "to",
      length: 2,
      frequencyRank: 4,
      practice: false,
      valid: true,
      durationMs: 600,
      fixationCount: 3,
      heatMapOn: false,
      measured: {
        variant: "v2_measured" as const,
        top1: "to",
        top3: ["to", "of", "in"],
        targetRank: 1,
        decodeLatencyMs: 4,
        scoreMargin: 0.2,
      },
      default: {
        variant: "v2_default" as const,
        top1: "to",
        top3: ["to", "of", "in"],
        targetRank: 1,
        decodeLatencyMs: 4,
        scoreMargin: 0.2,
      },
    },
  ];
  return {
    schemaVersion: 1,
    task: "05.6",
    createdAtMs: 1,
    appGitSha: "test",
    camera: { widthPx: 1920, heightPx: 1080 },
    glanceCheck: computeGlanceCheckStats([
      { dxDeg: 0.5, dyDeg: -0.2 },
      { dxDeg: 0.4, dyDeg: -0.1 },
    ]),
    practiceWordCount: 3,
    scoredWordCount: 30,
    words,
    totals: computeSwipeLabV2Totals(words),
    traces: withTraces
      ? [{ target: "to", points: [{ tMs: 0, xDeg: 1, yDeg: 2 }] }]
      : undefined,
  };
}

describe("swipe lab v2 export (05.6)", () => {
  it("aggregate export passes the guard and omits traces when off", () => {
    const payload = buildSwipeLabV2Export({
      bundle: sampleBundle(true),
      includeTraces: false,
    });
    expect(payload.experiment.traces).toBeUndefined();
    expect(payload.experiment.glanceCheck.sigmaXDeg).toBeGreaterThan(0);
    const json = swipeLabV2ExportJson(payload);
    expect(swipeLabV2PassesAggregateGuard(json)).toBe(true);
    expect(json).not.toMatch(/"points"/);
  });

  it("opt-in traces only allow screen-point fields", () => {
    const payload = buildSwipeLabV2Export({
      bundle: sampleBundle(true),
      includeTraces: true,
    });
    expect(
      swipeLabV2TraceFieldsAreAllowed(payload.experiment.traces),
    ).toBe(true);
    const json = swipeLabV2ExportJson(payload);
    expect(swipeLabV2PassesAggregateGuard(json)).toBe(true);
  });

  it("rejects biometric smuggling", () => {
    expect(
      swipeLabV2PassesAggregateGuard(
        JSON.stringify({ landmark: true, experiment: sampleBundle(false) }),
      ),
    ).toBe(false);
  });
});
