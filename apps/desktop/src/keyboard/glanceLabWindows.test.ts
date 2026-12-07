import { describe, expect, it } from "vitest";
import {
  GLANCE_LAB_TIMING,
  medianSmoothedGlance,
  samplesInGlanceWindow,
} from "./glanceLabWindows";

describe("glance lab windows (05.5a)", () => {
  it("typing highlight is 700 ms with primary window 350–700 ms", () => {
    expect(GLANCE_LAB_TIMING.typingHighlightMs).toBe(700);
    expect(GLANCE_LAB_TIMING.typingWindowStartMs).toBe(350);
    expect(GLANCE_LAB_TIMING.typingWindowEndMs).toBe(700);
    expect(GLANCE_LAB_TIMING.stareHighlightMs).toBe(1_200);
    expect(GLANCE_LAB_TIMING.stareWindowStartMs).toBe(300);
    expect(GLANCE_LAB_TIMING.stareWindowEndMs).toBe(1_200);
  });

  it("extracts samples in the typing glance window 350–700 ms", () => {
    const onset = 1000;
    const samples = [];
    for (let t = onset; t <= onset + 700; t += 20) {
      samples.push({ tMs: t, xDeg: 1, yDeg: 2 });
    }
    const inWin = samplesInGlanceWindow({
      samples,
      onsetMs: onset,
      windowStartMs: GLANCE_LAB_TIMING.typingWindowStartMs,
      windowEndMs: GLANCE_LAB_TIMING.typingWindowEndMs,
    });
    // 20 ms grid: first t ≥ 1350 is 1360; last ≤ 1700 is 1700.
    expect(inWin[0]!.tMs).toBe(1360);
    expect(inWin[inWin.length - 1]!.tMs).toBe(1700);
    expect(
      inWin.every((s) => s.tMs >= onset + 350 && s.tMs <= onset + 700),
    ).toBe(true);
  });

  it("median smoothed glance uses the typing window only", () => {
    const onset = 0;
    const samples = [];
    for (let t = 0; t <= 700; t += 30) {
      samples.push({
        tMs: t,
        xDeg: t < 350 ? 99 : 1.5,
        yDeg: t < 350 ? 99 : -0.5,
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
