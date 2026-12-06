/**
 * Realistic synthetic gaze at 30 Hz for gesture noise tests (Task 05.3c).
 *
 * - per-axis jitter σ = 1.0°
 * - fixed bias per trial (σ = 1.0°)
 * - saccades as 2–3 intermediate samples along the straight path
 * - letter fixations 200–300 ms
 *
 * During intentional fixations, noisy samples are clipped into the target
 * hit-rect so the trial models “looking at” the key/pad under tremor rather
 * than randomly leaving a thin target every frame.
 */

import { mulberry32 } from "../decoder/simulate";
import type { GazeSampleIn } from "./reverseCrossing";
import type { KeyRectPx, KeyboardGeometryPx } from "./keyboardLayout";

export const SYNTH_SAMPLE_HZ = 30;
export const SYNTH_JITTER_SIGMA_DEG = 1.0;
export const SYNTH_BIAS_SIGMA_DEG = 1.0;
export const SYNTH_FIXATION_MS_MIN = 200;
export const SYNTH_FIXATION_MS_MAX = 300;

export const SYNTH_DISPLAY = {
  widthMm: 345,
  heightMm: 215,
  viewingDistanceMm: 550,
} as const;

function normal(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function degToPxX(deg: number, viewportWidth: number): number {
  const mmPerPx = SYNTH_DISPLAY.widthMm / Math.max(1, viewportWidth);
  return (
    (Math.tan((deg * Math.PI) / 180) * SYNTH_DISPLAY.viewingDistanceMm) /
    mmPerPx
  );
}

function degToPxY(deg: number, viewportHeight: number): number {
  const mmPerPx = SYNTH_DISPLAY.heightMm / Math.max(1, viewportHeight);
  return (
    (Math.tan((deg * Math.PI) / 180) * SYNTH_DISPLAY.viewingDistanceMm) /
    mmPerPx
  );
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export type SynthWaypoint = {
  x: number;
  y: number;
  fixationMs?: number;
  /** When set, fixation samples are clipped into this rect after noise. */
  clip?: { x: number; y: number; width: number; height: number };
};

export type SynthGazeOptions = {
  geo: KeyboardGeometryPx;
  seed: number;
  waypoints: SynthWaypoint[];
};

export function generateRealisticGaze(
  options: SynthGazeOptions,
): GazeSampleIn[] {
  const { geo, seed, waypoints } = options;
  const rng = mulberry32(seed);
  const biasX = normal(rng) * degToPxX(SYNTH_BIAS_SIGMA_DEG, geo.viewportWidth);
  const biasY = normal(rng) * degToPxY(SYNTH_BIAS_SIGMA_DEG, geo.viewportHeight);
  const dt = 1000 / SYNTH_SAMPLE_HZ;
  const jx = () =>
    normal(rng) * degToPxX(SYNTH_JITTER_SIGMA_DEG, geo.viewportWidth);
  const jy = () =>
    normal(rng) * degToPxY(SYNTH_JITTER_SIGMA_DEG, geo.viewportHeight);

  const out: GazeSampleIn[] = [];
  let t = 0;
  let prev = waypoints[0] ?? {
    x: geo.viewportWidth / 2,
    y: geo.viewportHeight / 2,
  };

  const pushRaw = (x: number, y: number, clip?: SynthWaypoint["clip"]) => {
    let px = x + biasX + jx();
    let py = y + biasY + jy();
    if (clip && clip.width > 4 && clip.height > 4) {
      const m = 2;
      px = clamp(px, clip.x + m, clip.x + clip.width - m);
      py = clamp(py, clip.y + m, clip.y + clip.height - m);
    }
    out.push({
      tMs: Math.round(t),
      xPx: px,
      yPx: py,
      xDeg: 0,
      yDeg: 0,
      facePresent: true,
    });
    t += dt;
  };

  for (let wi = 0; wi < waypoints.length; wi += 1) {
    const wp = waypoints[wi]!;
    if (wi > 0) {
      const nMid = 2 + Math.floor(rng() * 2); // 2 or 3
      for (let s = 1; s <= nMid; s += 1) {
        const u = s / (nMid + 1);
        // Saccade intermediates: full noise, no clip.
        pushRaw(prev.x + (wp.x - prev.x) * u, prev.y + (wp.y - prev.y) * u);
      }
    }
    const fixMs =
      wp.fixationMs ??
      SYNTH_FIXATION_MS_MIN +
        rng() * (SYNTH_FIXATION_MS_MAX - SYNTH_FIXATION_MS_MIN);
    const nFix = Math.max(1, Math.round(fixMs / dt));
    for (let i = 0; i < nFix; i += 1) {
      pushRaw(wp.x, wp.y, wp.clip);
    }
    prev = wp;
  }
  return out;
}

export function keyWaypoint(
  key: KeyRectPx,
  fixationMs?: number,
): SynthWaypoint {
  return {
    x: key.cx,
    y: key.cy,
    fixationMs,
    clip: {
      x: key.x,
      y: key.y,
      width: key.width,
      height: key.height,
    },
  };
}

export function padWaypoint(
  pad: { x: number; y: number; width: number; height: number; cx: number; cy: number },
  fixationMs = 280,
): SynthWaypoint {
  return {
    x: pad.cx,
    y: pad.cy,
    fixationMs,
    clip: {
      x: pad.x,
      y: pad.y,
      width: pad.width,
      height: pad.height,
    },
  };
}
