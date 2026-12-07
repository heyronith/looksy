import { describe, expect, it } from "vitest";
import {
  HeatmapSmoother,
  SWIPE_LAB_V2_HEATMAP,
  heatMapScheduledOn,
  heatmapTargetOpacities,
} from "./swipeLabV2Heatmap";
import { keyLikelihoods, keyPosteriors } from "./swipeLabV2Noise";

describe("swipe lab v2 heatmap (05.6b)", () => {
  const keys = {
    a: { x_deg: 0, y_deg: 0 },
    b: { x_deg: 3, y_deg: 0 },
    c: { x_deg: 6, y_deg: 0 },
    d: { x_deg: 0, y_deg: 3 },
    e: { x_deg: 3, y_deg: 3 },
    f: { x_deg: 6, y_deg: 3 },
  };

  it("intensities match the decoder posterior for a synthetic fixation", () => {
    const noise = {
      sigmaXDeg: 1.5,
      sigmaYDeg: 1.5,
      biasDxDeg: 0,
      biasDyDeg: 0,
    };
    const glows = heatmapTargetOpacities({
      fixation: { xDeg: 0, yDeg: 0, durationMs: 150 },
      keys,
      noise,
      enabled: true,
    });
    expect(glows.length).toBeLessThanOrEqual(SWIPE_LAB_V2_HEATMAP.topK);
    expect(glows[0]!.id).toBe("a");
    expect(glows[0]!.opacity).toBeCloseTo(SWIPE_LAB_V2_HEATMAP.maxOpacity, 5);

    const likes = keyLikelihoods({
      xDeg: 0,
      yDeg: 0,
      keys,
      ...noise,
    });
    const posts = keyPosteriors(likes, SWIPE_LAB_V2_HEATMAP.topK);
    expect(glows.map((g) => g.id)).toEqual(posts.map((p) => p.id));
  });

  it("renders nothing during a saccade (no stable fixation)", () => {
    const glows = heatmapTargetOpacities({
      fixation: null,
      keys,
      noise: {
        sigmaXDeg: 1.5,
        sigmaYDeg: 1.5,
        biasDxDeg: 0,
        biasDyDeg: 0,
      },
      enabled: true,
    });
    expect(glows).toEqual([]);

    const short = heatmapTargetOpacities({
      fixation: { xDeg: 0, yDeg: 0, durationMs: 40 },
      keys,
      noise: {
        sigmaXDeg: 1.5,
        sigmaYDeg: 1.5,
        biasDxDeg: 0,
        biasDyDeg: 0,
      },
      enabled: true,
    });
    expect(short).toEqual([]);

    const smoother = new HeatmapSmoother();
    expect(smoother.step(0, null)).toEqual([]);
  });

  it("A/B schedule: practice on, scored 1–15 off, 16–30 on", () => {
    expect(
      heatMapScheduledOn({
        practice: true,
        scoredIndex: 0,
        toggleOverride: null,
      }),
    ).toBe(true);
    expect(
      heatMapScheduledOn({
        practice: false,
        scoredIndex: 0,
        toggleOverride: null,
      }),
    ).toBe(false);
    expect(
      heatMapScheduledOn({
        practice: false,
        scoredIndex: 14,
        toggleOverride: null,
      }),
    ).toBe(false);
    expect(
      heatMapScheduledOn({
        practice: false,
        scoredIndex: 15,
        toggleOverride: null,
      }),
    ).toBe(true);
    expect(
      heatMapScheduledOn({
        practice: false,
        scoredIndex: 0,
        toggleOverride: true,
      }),
    ).toBe(true);
  });
});
