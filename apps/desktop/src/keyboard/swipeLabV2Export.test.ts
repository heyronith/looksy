import { describe, expect, it } from "vitest";
import {
  buildSwipeLabV2Export,
  computeSwipeLabV2Totals,
  swipeLabV2ExportIsAllowed,
  swipeLabV2ExportJson,
  swipeLabV2TraceFieldsAreAllowed,
  type SwipeLabV2Bundle,
} from "./swipeLabV2Export";
import { computeGlanceCheckStats } from "./swipeLabV2Noise";
import { SESSION_QUALITY } from "./sessionQuality";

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
      medianSampleIntervalMs: 33,
      invalidReason: null,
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
      medianSampleIntervalMs: 35,
      invalidReason: null,
    },
  ];
  return {
    schemaVersion: 1,
    task: "05.6",
    createdAtMs: 1,
    appGitSha: "test",
    camera: { widthPx: 1920, heightPx: 1080, frameRate: 30 },
    cropReadback: true,
    keyboardWidthMode: "pct60",
    keyPitchDeg: 2.16,
    glanceCheck: computeGlanceCheckStats([
      { dxDeg: 0.5, dyDeg: -0.2, windowSampleCount: 8 },
      { dxDeg: 0.4, dyDeg: -0.1, windowSampleCount: 9 },
    ]),
    glanceCheckGeometric: computeGlanceCheckStats([
      { dxDeg: 1.2, dyDeg: -0.8, windowSampleCount: 7 },
    ]),
    medianSampleIntervalMs: 34,
    gateAttempts: [
      {
        atMs: 1,
        stats: computeGlanceCheckStats([
          { dxDeg: 0.5, dyDeg: -0.2, windowSampleCount: 8 },
        ]),
        statsGeometric: computeGlanceCheckStats([
          { dxDeg: 1.2, dyDeg: -0.8, windowSampleCount: 7 },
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
          thresholds: { ...SESSION_QUALITY },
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

describe("swipe lab v2 export guard (05.6d)", () => {
  it("allows guesses that are dictionary banned-words (image/patch/pixel)", () => {
    const words = [
      {
        target: "image",
        length: 5,
        frequencyRank: 10,
        practice: false,
        valid: true,
        durationMs: 700,
        fixationCount: 3,
        heatMapOn: false,
        measured: {
          variant: "v2_measured" as const,
          top1: "image",
          top3: ["image", "patch", "pixel"],
          targetRank: 1,
          decodeLatencyMs: 4,
          scoreMargin: 0.3,
        },
        default: {
          variant: "v2_default" as const,
          top1: "patch",
          top3: ["patch", "pixel", "image"],
          targetRank: 3,
          decodeLatencyMs: 4,
          scoreMargin: 0.1,
        },
        medianSampleIntervalMs: 33,
        invalidReason: null,
      },
    ];
    const bundle: SwipeLabV2Bundle = {
      ...sampleBundle(false),
      words,
      totals: computeSwipeLabV2Totals(words),
      medianSampleIntervalMs: 33,
      traces: [
        {
          target: "image",
          points: [{ tMs: 0, xDeg: 0, yDeg: 0 }],
        },
      ],
    };
    const withoutTraces = buildSwipeLabV2Export({
      bundle,
      includeTraces: false,
    });
    expect(swipeLabV2ExportIsAllowed(withoutTraces)).toEqual({ ok: true });
    const withTraces = buildSwipeLabV2Export({
      bundle,
      includeTraces: true,
    });
    expect(swipeLabV2ExportIsAllowed(withTraces)).toEqual({ ok: true });
    expect(swipeLabV2ExportJson(withTraces)).toMatch(/"image"/);
    expect(swipeLabV2ExportJson(withTraces)).toMatch(/"patch"/);
    expect(swipeLabV2ExportJson(withTraces)).toMatch(/"pixel"/);
  });

  it("blocks unknown fields, eyePatch, typed arrays, and overlong targets", () => {
    const base = buildSwipeLabV2Export({
      bundle: sampleBundle(false),
      includeTraces: false,
    });

    const withLandmarks = structuredClone(base) as Record<string, unknown>;
    (withLandmarks.experiment as Record<string, unknown>).faceLandmarks = [];
    expect(swipeLabV2ExportIsAllowed(withLandmarks)).toEqual({
      ok: false,
      path: "experiment.faceLandmarks",
    });

    const withFoo = structuredClone(base) as {
      experiment: { words: Array<Record<string, unknown>> };
    };
    withFoo.experiment.words[0]!.foo = 1;
    expect(swipeLabV2ExportIsAllowed(withFoo)).toEqual({
      ok: false,
      path: "experiment.words[0].foo",
    });

    const withEyePatch = structuredClone(base) as {
      experiment: {
        gateAttempts: Array<{ quality: Record<string, unknown> | null }>;
      };
    };
    withEyePatch.experiment.gateAttempts[0]!.quality!.eyePatch = {
      width: 1,
      height: 1,
      data: new Uint8ClampedArray(4),
    };
    expect(swipeLabV2ExportIsAllowed(withEyePatch)).toEqual({
      ok: false,
      path: "experiment.gateAttempts[0].quality.eyePatch",
    });

    const withTyped = structuredClone(base) as {
      experiment: { words: Array<Record<string, unknown>> };
    };
    withTyped.experiment.words[0]!.measured = {
      ...(withTyped.experiment.words[0]!.measured as object),
      scoreMargin: new Float32Array([0.1]),
    };
    expect(swipeLabV2ExportIsAllowed(withTyped)).toEqual({
      ok: false,
      path: "experiment.words[0].measured.scoreMargin",
    });

    const withLongTarget = structuredClone(base) as {
      experiment: { words: Array<{ target: string }> };
    };
    withLongTarget.experiment.words[0]!.target = "x".repeat(40);
    expect(swipeLabV2ExportIsAllowed(withLongTarget)).toEqual({
      ok: false,
      path: "experiment.words[0].target",
    });
  });

  it("passes a real session export including session-quality, rate, crop, and geometric gate", () => {
    const payload = buildSwipeLabV2Export({
      bundle: sampleBundle(true),
      includeTraces: true,
    });
    expect(swipeLabV2ExportIsAllowed(payload)).toEqual({ ok: true });
    expect(payload.experiment.gateAttempts[0]!.quality).not.toBeNull();
    expect(payload.experiment.gateAttempts[0]!.statsGeometric).not.toBeNull();
    expect(payload.experiment.cropReadback).toBe(true);
    expect(payload.experiment.keyboardWidthMode).toBe("pct60");
    expect(payload.experiment.keyPitchDeg).toBeCloseTo(2.16, 5);
    expect(payload.experiment.camera.frameRate).toBe(30);
    expect(payload.experiment.glanceCheckGeometric?.medianErrDeg).not.toBeNull();
    expect(payload.experiment.medianSampleIntervalMs).toBe(34);
    expect(payload.experiment.words[0]!.medianSampleIntervalMs).toBe(33);
    expect(payload.experiment.words[0]!.invalidReason).toBeNull();
    expect(
      swipeLabV2TraceFieldsAreAllowed(payload.experiment.traces),
    ).toBe(true);
  });

  it("aggregate export omits traces when off", () => {
    const payload = buildSwipeLabV2Export({
      bundle: sampleBundle(true),
      includeTraces: false,
    });
    expect(payload.experiment.traces).toBeUndefined();
    expect(swipeLabV2ExportIsAllowed(payload)).toEqual({ ok: true });
    expect(swipeLabV2ExportJson(payload)).not.toMatch(/"points"/);
  });

  it("rejects an injected forbidden trace field", () => {
    expect(
      swipeLabV2TraceFieldsAreAllowed([
        {
          target: "to",
          points: [{ tMs: 0, xDeg: 1, yDeg: 2, landmark: true } as never],
        },
      ]),
    ).toBe(false);
  });
});
