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
import { sessionQualityExportIsNumbersOnly } from "./sessionQuality";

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
      { dxDeg: 0.5, dyDeg: -0.2, windowSampleCount: 8 },
      { dxDeg: 0.4, dyDeg: -0.1, windowSampleCount: 9 },
    ]),
    gateAttempts: [
      {
        atMs: 1,
        stats: computeGlanceCheckStats([
          { dxDeg: 0.5, dyDeg: -0.2, windowSampleCount: 8 },
        ]),
        distanceLiveMm: 548,
        distanceBaselineMm: 550,
        outcome: "pass",
        quality: {
          baseline: {
            faceCentreNormX: 0.5,
            faceCentreNormY: 0.5,
            distanceMm: 550,
            yawDeg: 0,
            pitchDeg: 0,
            eyeBrightness: 90,
            eyeContrast: 25,
          },
          live: {
            faceCentreNormX: 0.51,
            faceCentreNormY: 0.5,
            distanceMm: 548,
            yawDeg: 0.5,
            pitchDeg: -0.2,
            eyeBrightness: 88,
            eyeContrast: 24,
          },
          drift: {
            distanceChangeFrac: 2 / 550,
            faceCentreMoveFrac: 0.01,
            yawChangeDeg: 0.5,
            pitchChangeDeg: 0.2,
            eyeBrightness: 88,
            eyeContrast: 24,
          },
          warning: null,
          warningMessage: null,
          thresholds: {
            distanceChangeFrac: 0.06,
            faceCentreMoveFrac: 0.04,
            yawPitchChangeDeg: 5,
            eyeBrightnessMin: 45,
            eyeContrastMin: 12,
          },
        },
      },
    ],
    practiceWordCount: 3,
    scoredWordCount: 30,
    words,
    totals: computeSwipeLabV2Totals(words),
    traces: withTraces
      ? [
          {
            target: "to",
            points: [
              { tMs: 0, xDeg: 1, yDeg: 2 },
              { tMs: 33, xDeg: 1.1, yDeg: 1.9 },
            ],
          },
        ]
      : undefined,
  };
}

describe("swipe lab v2 export (05.6b / 05.6c)", () => {
  it("aggregate export passes the guard and omits traces when off", () => {
    const payload = buildSwipeLabV2Export({
      bundle: sampleBundle(true),
      includeTraces: false,
    });
    expect(payload.experiment.traces).toBeUndefined();
    expect(payload.experiment.gateAttempts).toHaveLength(1);
    expect(
      sessionQualityExportIsNumbersOnly(
        payload.experiment.gateAttempts[0]!.quality,
      ),
    ).toBe(true);
    const json = swipeLabV2ExportJson(payload);
    expect(swipeLabV2PassesAggregateGuard(json)).toBe(true);
    expect(json).not.toMatch(/"points"/);
    expect(json).toMatch(/"eyeBrightness"/);
  });

  it("opt-in export succeeds and contains only allowed trace fields", () => {
    const payload = buildSwipeLabV2Export({
      bundle: sampleBundle(true),
      includeTraces: true,
    });
    expect(
      swipeLabV2TraceFieldsAreAllowed(payload.experiment.traces),
    ).toBe(true);
    const json = swipeLabV2ExportJson(payload);
    // widthPx / containsPerFrameSeries must not trip the guard (word boundaries).
    expect(json).toMatch(/widthPx/);
    expect(json).toMatch(/containsPerFrameSeries/);
    expect(swipeLabV2PassesAggregateGuard(json)).toBe(true);
    expect(json).toMatch(/"tMs"/);
    expect(json).toMatch(/"xDeg"/);
    expect(json).toMatch(/"yDeg"/);
    expect(json).toMatch(/"target"/);
  });

  it("rejects an injected forbidden field while allowing clean traces", () => {
    expect(
      swipeLabV2TraceFieldsAreAllowed([
        {
          target: "to",
          points: [{ tMs: 0, xDeg: 1, yDeg: 2, landmark: true } as never],
        },
      ]),
    ).toBe(false);
    expect(
      swipeLabV2PassesAggregateGuard(
        JSON.stringify({ landmark: true, experiment: sampleBundle(false) }),
      ),
    ).toBe(false);
    expect(
      swipeLabV2PassesAggregateGuard(
        JSON.stringify({
          left_iris: [],
          experiment: sampleBundle(true),
        }),
      ),
    ).toBe(false);
  });
});
