/**
 * Per-key heat-map feedback during fixations (Task 05.6b).
 * Intensities = decoder posterior; top-5; opacity clamp; exp smoothing.
 */

import {
  keyLikelihoods,
  keyPosteriors,
  SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
} from "./swipeLabV2Noise";

export const SWIPE_LAB_V2_HEATMAP = {
  topK: 5,
  minOpacity: 0.15,
  maxOpacity: 0.6,
  /** Exponential smoothing time constant (ms). */
  tauMs: 120,
  /** Fade-out duration after fixation ends (ms). */
  fadeMs: 200,
  /** Minimum fixation duration before drawing (ms). */
  minFixationMs: 100,
} as const;

export type HeatmapKeyGlow = {
  id: string;
  /** Display opacity in [minOpacity, maxOpacity]. */
  opacity: number;
};

export type HeatmapNoise = {
  sigmaXDeg: number;
  sigmaYDeg: number;
  biasDxDeg: number;
  biasDyDeg: number;
};

/**
 * Instantaneous top-K posterior opacities for a fixation centre.
 * Returns [] during saccades / when inputs are invalid.
 */
export function heatmapTargetOpacities(options: {
  fixation: { xDeg: number; yDeg: number; durationMs: number } | null;
  keys: Record<string, { x_deg: number; y_deg: number }>;
  noise: HeatmapNoise;
  enabled: boolean;
}): HeatmapKeyGlow[] {
  if (!options.enabled || !options.fixation) return [];
  if (options.fixation.durationMs < SWIPE_LAB_V2_HEATMAP.minFixationMs) {
    return [];
  }
  const likes = keyLikelihoods({
    xDeg: options.fixation.xDeg,
    yDeg: options.fixation.yDeg,
    keys: options.keys,
    sigmaXDeg: Math.max(
      SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
      options.noise.sigmaXDeg,
    ),
    sigmaYDeg: Math.max(
      SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
      options.noise.sigmaYDeg,
    ),
    biasDxDeg: options.noise.biasDxDeg,
    biasDyDeg: options.noise.biasDyDeg,
  });
  const posts = keyPosteriors(likes, SWIPE_LAB_V2_HEATMAP.topK);
  if (!posts.length) return [];
  const pMax = posts[0]!.p;
  if (!(pMax > 0)) return [];
  const { minOpacity, maxOpacity } = SWIPE_LAB_V2_HEATMAP;
  return posts.map((p) => {
    const t = p.p / pMax;
    const opacity = minOpacity + t * (maxOpacity - minOpacity);
    return { id: p.id, opacity };
  });
}

/**
 * Smooth heatmap state toward targets with τ ≈ 120 ms; fade after fixation.
 */
export class HeatmapSmoother {
  private state = new Map<string, number>();
  private lastTMs: number | null = null;
  private fadingSinceMs: number | null = null;

  reset(): void {
    this.state.clear();
    this.lastTMs = null;
    this.fadingSinceMs = null;
  }

  /**
   * Advance to `tMs`. Pass `targets = null` when not in a fixation (saccade /
   * idle) so intensities fade out over fadeMs.
   */
  step(tMs: number, targets: HeatmapKeyGlow[] | null): HeatmapKeyGlow[] {
    const prevT = this.lastTMs;
    this.lastTMs = tMs;
    const dt = prevT == null ? 0 : Math.max(0, tMs - prevT);
    const alpha =
      dt <= 0
        ? 1
        : 1 - Math.exp(-dt / SWIPE_LAB_V2_HEATMAP.tauMs);

    if (targets && targets.length) {
      this.fadingSinceMs = null;
      const want = new Map(targets.map((t) => [t.id, t.opacity]));
      for (const id of new Set([...this.state.keys(), ...want.keys()])) {
        const cur = this.state.get(id) ?? 0;
        const tgt = want.get(id) ?? 0;
        this.state.set(id, cur + (tgt - cur) * alpha);
      }
    } else {
      if (this.fadingSinceMs == null) this.fadingSinceMs = tMs;
      const age = tMs - this.fadingSinceMs;
      if (age >= SWIPE_LAB_V2_HEATMAP.fadeMs) {
        this.state.clear();
      } else {
        const fade = 1 - age / SWIPE_LAB_V2_HEATMAP.fadeMs;
        for (const [id, v] of [...this.state.entries()]) {
          const next = v * fade * (1 - alpha) + 0 * alpha;
          if (next < 0.01) this.state.delete(id);
          else this.state.set(id, next);
        }
      }
    }

    const out: HeatmapKeyGlow[] = [];
    for (const [id, opacity] of this.state) {
      if (opacity >= 0.01) out.push({ id, opacity });
    }
    out.sort((a, b) => b.opacity - a.opacity);
    return out.slice(0, SWIPE_LAB_V2_HEATMAP.topK);
  }
}

/** Scored-word heat-map schedule: words 1–15 off, 16–30 on; practice always on. */
export function heatMapScheduledOn(options: {
  practice: boolean;
  /** 0-based index among scored words only. */
  scoredIndex: number;
  /** Manual H-key override; null = follow schedule. */
  toggleOverride: boolean | null;
}): boolean {
  if (options.toggleOverride != null) return options.toggleOverride;
  if (options.practice) return true;
  return options.scoredIndex >= 15;
}
