import { describe, expect, it } from "vitest";
import {
  aggregateArrivalCurve,
  arrivalBinStartsMs,
  computeGlanceArrivalBins,
} from "./glanceLabArrival";

describe("glance lab arrival curve (05.5a)", () => {
  it("bins every 100 ms from 0 to 700", () => {
    expect(arrivalBinStartsMs()).toEqual([0, 100, 200, 300, 400, 500, 600]);
  });

  it("computes per-bin median error to current and previous targets", () => {
    const onset = 1000;
    const samples = [];
    // 0–200 ms: near previous (0,0); 200–700 ms: near current (10,0).
    for (let t = 0; t < 700; t += 20) {
      samples.push({
        tMs: onset + t,
        xDeg: t < 200 ? 0.5 : 9.5,
        yDeg: 0,
      });
    }
    const bins = computeGlanceArrivalBins({
      samples,
      onsetMs: onset,
      current: { xDeg: 10, yDeg: 0 },
      previous: { xDeg: 0, yDeg: 0 },
    });
    expect(bins).toHaveLength(7);
    expect(bins[0]!.binStartMs).toBe(0);
    expect(bins[0]!.errPreviousDeg).toBeLessThan(bins[0]!.errCurrentDeg!);
    expect(bins[5]!.errCurrentDeg).toBeLessThan(bins[5]!.errPreviousDeg!);
  });

  it("aggregates per-bin medians across glances", () => {
    const g1 = computeGlanceArrivalBins({
      samples: [
        { tMs: 50, xDeg: 1, yDeg: 0 },
        { tMs: 150, xDeg: 2, yDeg: 0 },
      ],
      onsetMs: 0,
      current: { xDeg: 0, yDeg: 0 },
      previous: null,
    });
    const g2 = computeGlanceArrivalBins({
      samples: [
        { tMs: 50, xDeg: 3, yDeg: 0 },
        { tMs: 150, xDeg: 4, yDeg: 0 },
      ],
      onsetMs: 0,
      current: { xDeg: 0, yDeg: 0 },
      previous: null,
    });
    const agg = aggregateArrivalCurve([g1, g2]);
    expect(agg[0]!.medianErrCurrentDeg).toBeCloseTo(2, 6); // median of 1,3
    expect(agg[1]!.medianErrCurrentDeg).toBeCloseTo(3, 6); // median of 2,4
    expect(agg[0]!.n).toBe(2);
    expect(agg[0]!.medianErrPreviousDeg).toBeNull();
  });
});
