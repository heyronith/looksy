/**
 * Seeded gaze-swipe simulator (port of ml/looksy_ml/decoder/simulate.py).
 *
 * Same trajectory model as Python, but the RNG is mulberry32 + Box–Muller,
 * not NumPy PCG64 — traces are statistically equivalent, not bit-identical.
 * Cross-language parity uses the traces stored in the Python golden.
 */

import type { GazeTrace, KeyCentreMap } from "./types";

export type { GazeTrace } from "./types";

/** Median bias magnitude 1.5° for an isotropic 2-D Gaussian ⇒ σ = 1.5 / √(2 ln 2). */
export const BIAS_SIGMA_1X_DEG = 1.5 / Math.sqrt(2.0 * Math.log(2.0));
export const JITTER_SIGMA_1X_DEG = 1.0;
const BLINK_DROPOUT_RATE = 0.02;
const BLINK_RUN_MIN = 3;
const BLINK_RUN_MAX = 6;
const DWELL_MS_MIN = 150.0;
const DWELL_MS_MAX = 300.0;
const SACCADE_MS = 40.0;

/** Consecutive duplicate letters share one fixation (SHARK-style). */
export function collapseDuplicateLetters(word: string): string {
  if (!word) return word;
  let out = word[0]!;
  for (let i = 1; i < word.length; i += 1) {
    const ch = word[i]!;
    if (ch !== out[out.length - 1]) out += ch;
  }
  return out;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng: () => number): number {
  let u = 0;
  while (u === 0) u = rng();
  const v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

type Segment = { t0: number; t1: number; x0: number; y0: number; x1: number; y1: number };

/**
 * Fixation on each letter key (consecutive duplicates collapsed), dwell
 * U[150, 300] ms, 40 ms straight saccades, sampled at `sampleHz`, then
 * per-trace bias, per-sample jitter and ~2% blink dropout.
 */
export function simulateWordTrace(options: {
  word: string;
  sampleHz: 15 | 30;
  noiseScale?: number;
  seed: number;
  keys: KeyCentreMap;
  zeroNoise?: boolean;
}): GazeTrace & { t_ms: Float64Array; x_deg: Float64Array; y_deg: Float64Array } {
  const { sampleHz, seed, keys } = options;
  const noiseScale = options.noiseScale ?? 1.0;
  if (sampleHz !== 15 && sampleHz !== 30) {
    throw new Error("sampleHz must be 15 or 30");
  }
  const w = options.word.toLowerCase();
  if (!/^[a-z]+$/.test(w)) throw new Error(`word must be a–z: ${options.word}`);
  const letters = collapseDuplicateLetters(w);
  for (const ch of letters) {
    if (!keys[ch]) throw new Error(`missing key centre for '${ch}'`);
  }
  const rng = mulberry32(seed);

  const timeline: Segment[] = [];
  let t = 0;
  for (let i = 0; i < letters.length; i += 1) {
    const k = keys[letters[i]!]!;
    const dwell = DWELL_MS_MIN + rng() * (DWELL_MS_MAX - DWELL_MS_MIN);
    timeline.push({ t0: t, t1: t + dwell, x0: k.x_deg, y0: k.y_deg, x1: k.x_deg, y1: k.y_deg });
    t += dwell;
    if (i + 1 < letters.length) {
      const nk = keys[letters[i + 1]!]!;
      timeline.push({
        t0: t,
        t1: t + SACCADE_MS,
        x0: k.x_deg,
        y0: k.y_deg,
        x1: nk.x_deg,
        y1: nk.y_deg,
      });
      t += SACCADE_MS;
    }
  }
  const durationMs = t;
  const dt = 1000.0 / sampleHz;
  const nMax = Math.max(2, Math.floor(durationMs / dt) + 1);
  const tList: number[] = [];
  for (let i = 0; i < nMax; i += 1) {
    const ti = i * dt;
    if (ti <= durationMs + 1e-9) tList.push(ti);
  }
  if (!tList.length) tList.push(0);

  const n = tList.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  let segI = 0;
  for (let i = 0; i < n; i += 1) {
    const ti = tList[i]!;
    while (segI + 1 < timeline.length && ti > timeline[segI]!.t1) segI += 1;
    const seg = timeline[segI]!;
    const span = Math.max(1e-9, seg.t1 - seg.t0);
    const u = Math.min(1, Math.max(0, (ti - seg.t0) / span));
    xs[i] = seg.x0 + u * (seg.x1 - seg.x0);
    ys[i] = seg.y0 + u * (seg.y1 - seg.y0);
  }

  if (options.zeroNoise) {
    return { word: w, sampleHz, noiseScale, t_ms: Float64Array.from(tList), x_deg: xs, y_deg: ys };
  }

  const biasSigma = BIAS_SIGMA_1X_DEG * noiseScale;
  const jitterSigma = JITTER_SIGMA_1X_DEG * noiseScale;
  const biasX = gaussian(rng) * biasSigma;
  const biasY = gaussian(rng) * biasSigma;
  for (let i = 0; i < n; i += 1) xs[i] = xs[i]! + biasX + gaussian(rng) * jitterSigma;
  for (let i = 0; i < n; i += 1) ys[i] = ys[i]! + biasY + gaussian(rng) * jitterSigma;

  const keep = new Uint8Array(n).fill(1);
  const nDropTarget = Math.round(BLINK_DROPOUT_RATE * n);
  let dropped = 0;
  while (dropped < nDropTarget && n - dropped > 2) {
    const run = BLINK_RUN_MIN + Math.floor(rng() * (BLINK_RUN_MAX - BLINK_RUN_MIN + 1));
    const start = Math.floor(rng() * Math.max(1, n - run + 1));
    for (let j = start; j < Math.min(n, start + run); j += 1) {
      if (keep[j] && dropped < nDropTarget) {
        keep[j] = 0;
        dropped += 1;
      }
    }
  }
  const m = n - dropped;
  const tOut = new Float64Array(m);
  const xOut = new Float64Array(m);
  const yOut = new Float64Array(m);
  for (let i = 0, o = 0; i < n; i += 1) {
    if (!keep[i]) continue;
    tOut[o] = tList[i]!;
    xOut[o] = xs[i]!;
    yOut[o] = ys[i]!;
    o += 1;
  }
  return { word: w, sampleHz, noiseScale, t_ms: tOut, x_deg: xOut, y_deg: yOut };
}

export function asFloat64(a: ArrayLike<number>): Float64Array {
  return a instanceof Float64Array ? a : Float64Array.from(a as ArrayLike<number>);
}
