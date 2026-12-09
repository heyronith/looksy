import { describe, expect, it } from "vitest";
import { syntheticLandmarks478 } from "./syntheticFace";
import {
  DISTANCE_DRIFT_PAUSE_FRAC,
  evaluateFaceInFrame,
  evaluatePauseResume,
  formatPauseReason,
  medianDistanceMm,
  pushTimedDistance,
  type TimedDistanceSample,
} from "./facePausePolicy";

describe("faceOk framing & pixel size (06.0g)", () => {
  it("accepts a face low in frame (cy 0.68) without any size rule", () => {
    const pts = syntheticLandmarks478(0.5, 0.68, 0.08, 0.12);
    const ev = evaluateFaceInFrame(pts, 1920, 1080);
    expect(ev.facePresent).toBe(true);
    expect(ev.faceOk).toBe(true);
    expect(ev.centre?.y).toBeCloseTo(0.68, 2);
    // Size computed in pixels: max(0.16 * 1920, 0.24 * 1080) = max(307.2, 259.2)
    expect(ev.sizePx).toBeCloseTo(0.16 * 1920, 0);
  });

  it("accepts a small face as long as landmarks are inside 3% margin and centre within 0.15–0.85", () => {
    const pts = syntheticLandmarks478(0.5, 0.68, 0.04, 0.06);
    const ev = evaluateFaceInFrame(pts, 1920, 1080);
    expect(ev.faceOk).toBe(true);
  });

  it("rejects landmarks violating the 3% frame margin", () => {
    const pts = syntheticLandmarks478(0.5, 0.84, 0.1, 0.15); // maxY = 0.99 > 0.97
    const ev = evaluateFaceInFrame(pts, 1920, 1080);
    expect(ev.facePresent).toBe(true);
    expect(ev.faceOk).toBe(false);
  });

  it("rejects face centre outside 0.15–0.85", () => {
    const pts = syntheticLandmarks478(0.5, 0.87, 0.05, 0.06); // all inside 0.03 margin, but cy > 0.85
    const ev = evaluateFaceInFrame(pts, 1920, 1080);
    expect(ev.faceOk).toBe(false);
  });
});

describe("2 s green median baseline (06.0g)", () => {
  it("keeps only the last 2 s and computes median", () => {
    const samples: TimedDistanceSample[] = [];
    pushTimedDistance(samples, 0, 400); // will be pruned
    pushTimedDistance(samples, 1000, 500);
    pushTimedDistance(samples, 1500, 520);
    pushTimedDistance(samples, 2500, 510);
    expect(samples).toHaveLength(3);
    expect(medianDistanceMm(samples)).toBe(510);
  });
});

describe("cause-specific pause & resume (06.0g)", () => {
  it("distance drift threshold is 15% (50 cm -> 58 cm triggers)", () => {
    expect(DISTANCE_DRIFT_PAUSE_FRAC).toBe(0.15);
    expect(Math.abs(580 - 500) / 500).toBeGreaterThan(DISTANCE_DRIFT_PAUSE_FRAC);
    expect(Math.abs(570 - 500) / 500).toBeLessThan(DISTANCE_DRIFT_PAUSE_FRAC);
  });

  it("resumes distance_drift only after staying within 8% for 1 s", () => {
    // 55 cm is 10% from 50 cm → does not advance resume
    const r0 = evaluatePauseResume({
      pauseReason: "distance_drift",
      pausedAtMs: 1000,
      resumeHoldSinceMs: null,
      facePresent: true,
      distanceMm: 550,
      distanceBaselineMm: 500,
      tPerfMs: 2000,
    });
    expect(r0.shouldResume).toBe(false);
    expect(r0.progress).toBe(0);

    // 53 cm is 6% from 50 cm (≤ 8%) → starts hold
    const r1 = evaluatePauseResume({
      pauseReason: "distance_drift",
      pausedAtMs: 1000,
      resumeHoldSinceMs: null,
      facePresent: true,
      distanceMm: 530,
      distanceBaselineMm: 500,
      tPerfMs: 2000,
    });
    expect(r1.resumeHoldSinceMs).toBe(2000);
    expect(r1.shouldResume).toBe(false);

    // 500 ms later → 50% progress
    const r2 = evaluatePauseResume({
      pauseReason: "distance_drift",
      pausedAtMs: 1000,
      resumeHoldSinceMs: r1.resumeHoldSinceMs,
      facePresent: true,
      distanceMm: 530,
      distanceBaselineMm: 500,
      tPerfMs: 2500,
    });
    expect(r2.progress).toBeCloseTo(0.5, 2);
    expect(r2.shouldResume).toBe(false);

    // 1000 ms later → resumes
    const r3 = evaluatePauseResume({
      pauseReason: "distance_drift",
      pausedAtMs: 1000,
      resumeHoldSinceMs: r1.resumeHoldSinceMs,
      facePresent: true,
      distanceMm: 530,
      distanceBaselineMm: 500,
      tPerfMs: 3000,
    });
    expect(r3.progress).toBe(1);
    expect(r3.shouldResume).toBe(true);
  });

  it("resumes face_lost after face is present for 500 ms (regardless of distance/lighting)", () => {
    const r1 = evaluatePauseResume({
      pauseReason: "face_lost",
      pausedAtMs: 1000,
      resumeHoldSinceMs: null,
      facePresent: true,
      distanceMm: 700, // outside setup band — irrelevant for face_lost resume
      distanceBaselineMm: 500,
      tPerfMs: 2000,
    });
    expect(r1.shouldResume).toBe(false);
    expect(r1.resumeHoldSinceMs).toBe(2000);

    const r2 = evaluatePauseResume({
      pauseReason: "face_lost",
      pausedAtMs: 1000,
      resumeHoldSinceMs: r1.resumeHoldSinceMs,
      facePresent: true,
      distanceMm: 700,
      distanceBaselineMm: 500,
      tPerfMs: 2500,
    });
    expect(r2.shouldResume).toBe(true);
  });

  it("enables Continue from here after 5 s paused", () => {
    const before = evaluatePauseResume({
      pauseReason: "distance_drift",
      pausedAtMs: 1000,
      resumeHoldSinceMs: null,
      facePresent: true,
      distanceMm: 610,
      distanceBaselineMm: 500,
      tPerfMs: 5999,
    });
    expect(before.canRebaseline).toBe(false);

    const after = evaluatePauseResume({
      pauseReason: "distance_drift",
      pausedAtMs: 1000,
      resumeHoldSinceMs: null,
      facePresent: true,
      distanceMm: 610,
      distanceBaselineMm: 500,
      tPerfMs: 6000,
    });
    expect(after.canRebaseline).toBe(true);
  });

  it("formats pause reasons clearly", () => {
    expect(formatPauseReason("face_lost", 520, 610)).toBe("face not visible");
    expect(formatPauseReason("distance_drift", 520, 610)).toBe(
      "you moved: was 52 cm, now 61 cm",
    );
  });
});
