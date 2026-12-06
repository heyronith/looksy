import { describe, expect, it } from "vitest";
import {
  GLANCE_LAB_TIMING,
  medianSmoothedGlance,
  samplesInGlanceWindow,
} from "./glanceLabWindows";

describe("glance lab windows (05.5)", () => {
  it("extracts samples in the typing glance window 150–450 ms", () => {
    const onset = 1000;
    const samples = [];
    for (let t = onset; t <= onset + 500; t += 20) {
      samples.push({ tMs: t, xDeg: 1, yDeg: 2 });
    }
    const inWin = samplesInGlanceWindow({
      samples,
      onsetMs: onset,
      windowStartMs: GLANCE_LAB_TIMING.typingWindowStartMs,
      windowEndMs: GLANCE_LAB_TIMING.typingWindowEndMs,
    });
    // 20 ms grid: first t ≥ 1150 is 1160; last ≤ 1450 is 1440.
    expect(inWin[0]!.tMs).toBe(1160);
    expect(inWin[inWin.length - 1]!.tMs).toBe(1440);
    expect(
      inWin.every((s) => s.tMs >= onset + 150 && s.tMs <= onset + 450),
    ).toBe(true);
  });

  it("median smoothed glance uses the window only", () => {
    const onset = 0;
    const samples = [];
    for (let t = 0; t <= 450; t += 30) {
      samples.push({
        tMs: t,
        xDeg: t < 150 ? 99 : 1.5,
        yDeg: t < 150 ? 99 : -0.5,
      });
    }
    const g = medianSmoothedGlance({
      samples,
      onsetMs: onset,
      block: "typing",
    });
    expect(g).not.toBeNull();
    expect(g!.xDeg).toBeCloseTo(1.5, 1);
    expect(g!.yDeg).toBeCloseTo(-0.5, 1);
  });
});
