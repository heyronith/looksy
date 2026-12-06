/**
 * Realistic synthetic gaze at 30 Hz (Task 05.3e).
 *
 * Behaviour model (do not retune to make tests pass):
 * - jitter σ = 1.0° per axis; per-trial bias σ = 1.0°; unclipped
 * - 2–3 saccade samples per move
 * - ordinary letter fixations 200–300 ms
 * - deliberate gesture: anchor 350–500 ms, glance at 90–100% of the way to
 *   pad centre, pad fixation 150–300 ms, return to key centre ±0.1 key
 *   height for 300–400 ms
 */

import { mulberry32 } from "../decoder/simulate";
import type { GazeSampleIn } from "./reverseCrossing";
import type { KeyRectPx, KeyboardGeometryPx } from "./keyboardLayout";
import { actionPadInStrip } from "./keyboardLayout";

export const SYNTH_SAMPLE_HZ = 30;
export const SYNTH_JITTER_SIGMA_DEG = 1.0;
export const SYNTH_BIAS_SIGMA_DEG = 1.0;
export const SYNTH_FIXATION_MS_MIN = 200;
export const SYNTH_FIXATION_MS_MAX = 300;

export const SYNTH_GESTURE_ANCHOR_MS_MIN = 350;
export const SYNTH_GESTURE_ANCHOR_MS_MAX = 500;
export const SYNTH_GESTURE_PAD_MS_MIN = 150;
export const SYNTH_GESTURE_PAD_MS_MAX = 300;
export const SYNTH_GESTURE_RETURN_MS_MIN = 300;
export const SYNTH_GESTURE_RETURN_MS_MAX = 400;
export const SYNTH_GESTURE_GLANCE_FRAC_MIN = 0.9;
export const SYNTH_GESTURE_GLANCE_FRAC_MAX = 1.0;
export const SYNTH_GESTURE_RETURN_Y_JITTER_KEY_H = 0.1;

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

export type SynthWaypoint = {
  x: number;
  y: number;
  fixationMs?: number;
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

  const pushAt = (x: number, y: number) => {
    out.push({
      tMs: Math.round(t),
      xPx: x + biasX + jx(),
      yPx: y + biasY + jy(),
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
        pushAt(prev.x + (wp.x - prev.x) * u, prev.y + (wp.y - prev.y) * u);
      }
    }
    const fixMs =
      wp.fixationMs ??
      SYNTH_FIXATION_MS_MIN +
        rng() * (SYNTH_FIXATION_MS_MAX - SYNTH_FIXATION_MS_MIN);
    const nFix = Math.max(1, Math.round(fixMs / dt));
    for (let i = 0; i < nFix; i += 1) {
      pushAt(wp.x, wp.y);
    }
    prev = wp;
  }
  return out;
}

export function keyWaypoint(
  key: KeyRectPx,
  fixationMs?: number,
): SynthWaypoint {
  return { x: key.cx, y: key.cy, fixationMs };
}

export function padWaypoint(
  pad: { cx: number; cy: number },
  fixationMs = 280,
): SynthWaypoint {
  return { x: pad.cx, y: pad.cy, fixationMs };
}

/**
 * Deliberate reverse-crossing gesture waypoints (Task 05.3e behaviour model).
 */
export function gestureWaypoints(
  key: KeyRectPx,
  geo: KeyboardGeometryPx,
  rng: () => number,
): SynthWaypoint[] {
  const pad = actionPadInStrip(key, geo);
  const anchorMs =
    SYNTH_GESTURE_ANCHOR_MS_MIN +
    rng() * (SYNTH_GESTURE_ANCHOR_MS_MAX - SYNTH_GESTURE_ANCHOR_MS_MIN);
  const glanceFrac =
    SYNTH_GESTURE_GLANCE_FRAC_MIN +
    rng() * (SYNTH_GESTURE_GLANCE_FRAC_MAX - SYNTH_GESTURE_GLANCE_FRAC_MIN);
  const padMs =
    SYNTH_GESTURE_PAD_MS_MIN +
    rng() * (SYNTH_GESTURE_PAD_MS_MAX - SYNTH_GESTURE_PAD_MS_MIN);
  const returnMs =
    SYNTH_GESTURE_RETURN_MS_MIN +
    rng() * (SYNTH_GESTURE_RETURN_MS_MAX - SYNTH_GESTURE_RETURN_MS_MIN);
  const returnY =
    key.cy +
    (rng() * 2 - 1) * SYNTH_GESTURE_RETURN_Y_JITTER_KEY_H * key.height;
  return [
    { x: key.cx, y: key.cy, fixationMs: anchorMs },
    {
      x: key.cx + glanceFrac * (pad.cx - key.cx),
      y: key.cy + glanceFrac * (pad.cy - key.cy),
      fixationMs: padMs,
    },
    { x: key.cx, y: returnY, fixationMs: returnMs },
  ];
}

/** Full gaze stream for one deliberate start/end gesture on `key`. */
export function generateGestureGaze(options: {
  geo: KeyboardGeometryPx;
  seed: number;
  key: KeyRectPx;
}): GazeSampleIn[] {
  // Waypoint timing/geometry uses a derived stream so bias/jitter keep `seed`.
  const waypoints = gestureWaypoints(
    options.key,
    options.geo,
    mulberry32(options.seed ^ 0x9e3779b9),
  );
  return generateRealisticGaze({
    geo: options.geo,
    seed: options.seed,
    waypoints,
  });
}
