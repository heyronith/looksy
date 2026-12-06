import { describe, expect, it } from "vitest";
import {
  CalibrationRefreshSession,
  REFRESH_DOT_DURATION_MS,
  REFRESH_FAIL_MEDIAN_DEG,
  REFRESH_RECORD_MS,
  buildRefreshDots,
  updateAffineTranslationOnly,
} from "./calibrationRefresh";

const ctx = {
  quality: "unsupported" as const,
  mmPerPxX: null,
  mmPerPxY: null,
  eyeMm: null,
  note: "test",
};

describe("calibration refresh (05.3i)", () => {
  it("builds 4 inset corners + centre", () => {
    const dots = buildRefreshDots(0.15);
    expect(dots).toHaveLength(5);
    expect(dots.map((d) => d.id)).toEqual(["tl", "tr", "bl", "br", "c"]);
    expect(dots[0]).toMatchObject({ x: 0.15, y: 0.15 });
    expect(dots[4]).toMatchObject({ x: 0.5, y: 0.5 });
  });

  it("records the last 600 ms and updates translation only", () => {
    const matrix = [1, 0, 0, 0, 1, 0];
    const session = new CalibrationRefreshSession({
      matrix,
      plane: { left: 0, top: 0, width: 1000, height: 800 },
      ctx,
    });
    let t = 0;
    for (let d = 0; d < 5; d += 1) {
      const target = session.getSnapshot().current!;
      // Bias predictions by −0.05 in x so residual (target − pred) = +0.05.
      const pred = { x: target.x - 0.05, y: target.y };
      session.ensureStarted(t);
      t += REFRESH_DOT_DURATION_MS - REFRESH_RECORD_MS;
      for (let i = 0; i < 6; i += 1) {
        t += REFRESH_RECORD_MS / 6;
        session.pushSample({ tMs: t, planeNorm: pred });
      }
      // Ensure finish.
      session.tick(t + 1);
      t += 10;
    }
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("done");
    expect(snap.updatedMatrix).not.toBeNull();
    expect(snap.updatedMatrix![0]).toBe(1);
    expect(snap.updatedMatrix![4]).toBe(1);
    expect(snap.updatedMatrix![2]).toBeCloseTo(0.05, 2);
    expect(snap.needsRecalibratePrompt).toBe(
      (snap.medianErrDeg ?? 0) > REFRESH_FAIL_MEDIAN_DEG,
    );
  });

  it("shows the recalibrate prompt when median error exceeds 3°", () => {
    // Scale bias toward centre — translation-only update cannot fix it.
    const matrix = [1, 0, 0, 0, 1, 0];
    const session = new CalibrationRefreshSession({
      matrix,
      plane: { left: 0, top: 0, width: 1710, height: 1073 },
      ctx: {
        quality: "ray_based",
        mmPerPxX: 345 / 1710,
        mmPerPxY: 215 / 1073,
        eyeMm: { x: 172.5, y: 107.5, z: 550 },
        note: "test",
      },
    });
    let t = 0;
    for (let d = 0; d < 5; d += 1) {
      const target = session.getSnapshot().current!;
      const pred = {
        x: 0.5 + (target.x - 0.5) * 0.25,
        y: 0.5 + (target.y - 0.5) * 0.25,
      };
      session.ensureStarted(t);
      t += REFRESH_DOT_DURATION_MS - REFRESH_RECORD_MS;
      for (let i = 0; i < 6; i += 1) {
        t += REFRESH_RECORD_MS / 6;
        session.pushSample({ tMs: t, planeNorm: pred });
      }
      session.tick(t + 1);
      t += 10;
    }
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("done");
    expect(snap.medianErrDeg).not.toBeNull();
    expect(snap.medianErrDeg!).toBeGreaterThan(REFRESH_FAIL_MEDIAN_DEG);
    expect(snap.needsRecalibratePrompt).toBe(true);
  });

  it("updateAffineTranslationOnly is a pure translation edit", () => {
    const m = [2, 3, 4, 5, 6, 7];
    expect(updateAffineTranslationOnly(m, [{ dx: 1, dy: 2 }])).toEqual([
      2, 3, 5, 5, 6, 9,
    ]);
  });
});
