/**
 * SHARK²-style geometric template decoder (port of
 * ml/looksy_ml/decoder/shark.py, vectorized `decode_points` path).
 *
 * Polylines are flat Float64Arrays [x0, y0, x1, y1, …] in visual degrees.
 * Reductions follow NumPy's order (pairwise along contiguous axes,
 * sequential otherwise) so scores match Python to the last few ulps.
 */

import type { Lexicon } from "./lexicon";
import {
  argsortTopK,
  convolveEdgePadded,
  hypot2,
  interpSorted,
  linspace,
  pairwiseMean,
  pairwiseSum,
} from "./numeric";
import { DEFAULT_SHARK_PARAMS } from "./params";
import { collapseDuplicateLetters } from "./simulate";
import type { GazeTrace, KeyCentreMap, SharkCandidate, SharkParams } from "./types";

export const N_RESAMPLE = 32;
const TEMPLATE_STRIDE = N_RESAMPLE * 2;
const SMOOTH_KERNEL = Float64Array.from([1, 2, 3, 2, 1], (k) => k / 9.0);

/** Arc-length resample of a polyline to `n` points (`_resample_polyline`). */
export function resamplePolyline(points: Float64Array, n = N_RESAMPLE): Float64Array {
  const m = points.length >> 1;
  const out = new Float64Array(n * 2);
  if (m === 0) return out;
  if (m === 1) {
    for (let i = 0; i < n; i += 1) {
      out[i * 2] = points[0]!;
      out[i * 2 + 1] = points[1]!;
    }
    return out;
  }
  const cum = new Float64Array(m);
  for (let i = 1; i < m; i += 1) {
    const dx = points[i * 2]! - points[(i - 1) * 2]!;
    const dy = points[i * 2 + 1]! - points[(i - 1) * 2 + 1]!;
    cum[i] = cum[i - 1]! + hypot2(dx, dy);
  }
  const total = cum[m - 1]!;
  if (total <= 1e-12) {
    for (let i = 0; i < n; i += 1) {
      out[i * 2] = points[0]!;
      out[i * 2 + 1] = points[1]!;
    }
    return out;
  }
  const targets = linspace(0.0, total, n);
  let j = 0;
  for (let i = 0; i < n; i += 1) {
    const t = targets[i]!;
    while (j + 1 < m && cum[j + 1]! < t) j += 1;
    if (j + 1 >= m) {
      out[i * 2] = points[(m - 1) * 2]!;
      out[i * 2 + 1] = points[(m - 1) * 2 + 1]!;
      continue;
    }
    const span = cum[j + 1]! - cum[j]!;
    const u = span <= 1e-12 ? 0.0 : (t - cum[j]!) / span;
    out[i * 2] = points[j * 2]! + u * (points[(j + 1) * 2]! - points[j * 2]!);
    out[i * 2 + 1] = points[j * 2 + 1]! + u * (points[(j + 1) * 2 + 1]! - points[j * 2 + 1]!);
  }
  return out;
}

function deinterleave(pts: Float64Array): [Float64Array, Float64Array] {
  const m = pts.length >> 1;
  const xs = new Float64Array(m);
  const ys = new Float64Array(m);
  for (let i = 0; i < m; i += 1) {
    xs[i] = pts[i * 2]!;
    ys[i] = pts[i * 2 + 1]!;
  }
  return [xs, ys];
}

function interleave(xs: Float64Array, ys: Float64Array): Float64Array {
  const out = new Float64Array(xs.length * 2);
  for (let i = 0; i < xs.length; i += 1) {
    out[i * 2] = xs[i]!;
    out[i * 2 + 1] = ys[i]!;
  }
  return out;
}

/** 1-2-3-2-1 edge-padded smoothing (`_smooth_trace`). */
function smoothTrace(pts: Float64Array): Float64Array {
  if (pts.length >> 1 < 5) return pts;
  const [xs, ys] = deinterleave(pts);
  return interleave(convolveEdgePadded(xs, SMOOTH_KERNEL), convolveEdgePadded(ys, SMOOTH_KERNEL));
}

/** Sum of segment lengths of an `n`-point polyline at `offset` (pairwise sum). */
function pathLength(pts: Float64Array, offset = 0, n = (pts.length - offset) >> 1): number {
  if (n < 2) return 0.0;
  const seg = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    const o = offset + i * 2;
    seg[i] = hypot2(pts[o + 2]! - pts[o]!, pts[o + 3]! - pts[o + 1]!);
  }
  return pairwiseSum(seg, 0, n - 1);
}

/** `pts.mean(axis=0)` on an (n, 2) array — NumPy reduces this axis sequentially. */
function centroidSequential(pts: Float64Array, offset: number, n: number): [number, number] {
  let sx = 0.0;
  let sy = 0.0;
  for (let i = 0; i < n; i += 1) {
    sx += pts[offset + i * 2]!;
    sy += pts[offset + i * 2 + 1]!;
  }
  return [sx / n, sy / n];
}

/** Centre and scale to unit RMS radius (`_normalize_shape`). */
function normalizeShape(pts: Float64Array): Float64Array {
  const n = pts.length >> 1;
  const [cx, cy] = centroidSequential(pts, 0, n);
  const out = new Float64Array(pts.length);
  const sq = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = pts[i * 2]! - cx;
    const y = pts[i * 2 + 1]! - cy;
    out[i * 2] = x;
    out[i * 2 + 1] = y;
    sq[i] = x * x + y * y;
  }
  const rms = Math.sqrt(pairwiseMean(sq, 0, n));
  if (rms <= 1e-12) return out;
  for (let i = 0; i < out.length; i += 1) out[i] = out[i]! / rms;
  return out;
}

/** Resampled key-centre polyline for a word (collapsed duplicate letters). */
export function wordTemplate(word: string, keys: KeyCentreMap, n = N_RESAMPLE): Float64Array {
  const letters = collapseDuplicateLetters(word.toLowerCase());
  const pts = new Float64Array(letters.length * 2);
  for (let i = 0; i < letters.length; i += 1) {
    const k = keys[letters[i]!];
    if (!k) throw new Error(`missing key centre for '${letters[i]}'`);
    pts[i * 2] = k.x_deg;
    pts[i * 2 + 1] = k.y_deg;
  }
  return resamplePolyline(pts, n);
}

/** Upsample sparse traces (typical 15 Hz swipes) before smoothing/matching. */
function upsampleSparse(pts: Float64Array): Float64Array {
  const m = pts.length >> 1;
  if (m < 2 || m >= 28) return pts;
  const nUp = Math.min(72, m * 3);
  const tOld = linspace(0.0, 1.0, m);
  const tNew = linspace(0.0, 1.0, nUp);
  const [xs, ys] = deinterleave(pts);
  return interleave(interpSorted(tNew, tOld, xs), interpSorted(tNew, tOld, ys));
}

export class SharkDecoder {
  readonly lexicon: Lexicon;
  readonly params: SharkParams;
  readonly keys: KeyCentreMap;

  private readonly words: string[];
  /** (N, 32, 2) templates, row-major. */
  private readonly templates: Float64Array;
  /** (N, 32, 2) centred, unit-RMS templates. */
  private readonly tmplShape: Float64Array;
  private readonly tmplCx: Float64Array;
  private readonly tmplCy: Float64Array;
  private readonly tmplLens: Float64Array;
  private readonly negLog: Float64Array;

  constructor(options: {
    lexicon: Lexicon;
    keys: KeyCentreMap;
    params?: SharkParams;
    candidateWords?: readonly string[];
  }) {
    this.lexicon = options.lexicon;
    this.params = options.params ?? DEFAULT_SHARK_PARAMS;
    this.keys = options.keys;
    const source = options.candidateWords ?? this.lexicon.words();

    const words: string[] = [];
    for (const w of source) {
      if (!/^[A-Za-z]+$/.test(w)) continue;
      const letters = collapseDuplicateLetters(w);
      let ok = true;
      for (const ch of letters) {
        if (!this.keys[ch]) {
          ok = false;
          break;
        }
      }
      if (ok) words.push(w);
    }
    this.words = words;
    const nW = words.length;
    this.templates = new Float64Array(nW * TEMPLATE_STRIDE);
    this.tmplShape = new Float64Array(nW * TEMPLATE_STRIDE);
    this.tmplCx = new Float64Array(nW);
    this.tmplCy = new Float64Array(nW);
    this.tmplLens = new Float64Array(nW);
    this.negLog = new Float64Array(nW);
    const sq = new Float64Array(N_RESAMPLE);

    for (let k = 0; k < nW; k += 1) {
      const w = words[k]!;
      const off = k * TEMPLATE_STRIDE;
      this.templates.set(wordTemplate(w, this.keys), off);
      this.negLog[k] = -this.lexicon.logProb(w);
      this.tmplLens[k] = pathLength(this.templates, off, N_RESAMPLE);
      const [cx, cy] = centroidSequential(this.templates, off, N_RESAMPLE);
      this.tmplCx[k] = cx;
      this.tmplCy[k] = cy;
      for (let i = 0; i < N_RESAMPLE; i += 1) {
        const x = this.templates[off + i * 2]! - cx;
        const y = this.templates[off + i * 2 + 1]! - cy;
        this.tmplShape[off + i * 2] = x;
        this.tmplShape[off + i * 2 + 1] = y;
        sq[i] = x * x + y * y;
      }
      const rms = Math.max(Math.sqrt(pairwiseMean(sq, 0, N_RESAMPLE)), 1e-12);
      for (let i = 0; i < TEMPLATE_STRIDE; i += 1) {
        this.tmplShape[off + i] = this.tmplShape[off + i]! / rms;
      }
    }
  }

  get candidateCount(): number {
    return this.words.length;
  }

  decodeTrace(trace: GazeTrace, topK?: number): SharkCandidate[] {
    const n = trace.x_deg.length;
    const pts = new Float64Array(n * 2);
    for (let i = 0; i < n; i += 1) {
      pts[i * 2] = trace.x_deg[i]!;
      pts[i * 2 + 1] = trace.y_deg[i]!;
    }
    return this.decodePoints(pts, topK);
  }

  /** `points` is a flat [x0, y0, x1, y1, …] gaze polyline in degrees. */
  decodePoints(points: Float64Array, topK?: number): SharkCandidate[] {
    const p = this.params;
    const kOut = topK ?? p.top_k;
    const nCand = this.words.length;
    if (points.length >> 1 < 2 || nCand === 0) return [];

    const traceRs = resamplePolyline(smoothTrace(upsampleSparse(points)), N_RESAMPLE);
    const last = (N_RESAMPLE - 1) * 2;
    const firstX = traceRs[0]!;
    const firstY = traceRs[1]!;
    const lastX = traceRs[last]!;
    const lastY = traceRs[last + 1]!;
    const spanX = lastX - firstX;
    const spanY = lastY - firstY;
    const prune = p.prune_first_last_deg;
    const traceLen = pathLength(traceRs);
    const lenTol = Math.max(6.0, 0.75 * traceLen + 3.0);

    const tmpl = this.templates;
    const spanErr = new Float64Array(nCand);
    const keepBuf = new Uint32Array(nCand);
    let nKeep = 0;
    for (let k = 0; k < nCand; k += 1) {
      const off = k * TEMPLATE_STRIDE;
      const fx = tmpl[off]!;
      const fy = tmpl[off + 1]!;
      const lx = tmpl[off + last]!;
      const ly = tmpl[off + last + 1]!;
      const se = hypot2(lx - fx - spanX, ly - fy - spanY);
      spanErr[k] = se;
      if (!(Math.abs(this.tmplLens[k]! - traceLen) <= lenTol)) continue;
      if (
        se <= prune ||
        (hypot2(fx - firstX, fy - firstY) <= prune && hypot2(lx - lastX, ly - lastY) <= prune)
      ) {
        keepBuf[nKeep++] = k;
      }
    }
    let keep: Uint32Array = keepBuf.subarray(0, nKeep);
    if (nKeep < 8) {
      nKeep = 0;
      const wide = prune * 1.75;
      for (let k = 0; k < nCand; k += 1) {
        if (spanErr[k]! <= wide && Math.abs(this.tmplLens[k]! - traceLen) <= lenTol) {
          keepBuf[nKeep++] = k;
        }
      }
      keep = keepBuf.subarray(0, nKeep);
    }
    if (nKeep === 0) {
      keep = argsortTopK(spanErr, Math.max(80, kOut));
      nKeep = keep.length;
    }

    const [tcx, tcy] = centroidSequential(traceRs, 0, N_RESAMPLE);
    const traceShape = normalizeShape(traceRs);
    let traceMeanX = NaN;
    let traceMeanY = NaN;

    const loc = new Float64Array(nKeep);
    const shp = new Float64Array(nKeep);
    const nlp = new Float64Array(nKeep);
    const scores = new Float64Array(nKeep);
    const dU = new Float64Array(N_RESAMPLE);
    const dA = new Float64Array(N_RESAMPLE);
    const dS = new Float64Array(N_RESAMPLE);
    for (let q = 0; q < nKeep; q += 1) {
      const k = keep[q]!;
      const off = k * TEMPLATE_STRIDE;
      const shiftX = tcx - this.tmplCx[k]!;
      const shiftY = tcy - this.tmplCy[k]!;
      for (let i = 0; i < N_RESAMPLE; i += 1) {
        const tx = traceRs[i * 2]!;
        const ty = traceRs[i * 2 + 1]!;
        const mx = tmpl[off + i * 2]!;
        const my = tmpl[off + i * 2 + 1]!;
        dU[i] = hypot2(tx - mx, ty - my);
        dA[i] = hypot2(tx - (mx + shiftX), ty - (my + shiftY));
        dS[i] = hypot2(
          traceShape[i * 2]! - this.tmplShape[off + i * 2]!,
          traceShape[i * 2 + 1]! - this.tmplShape[off + i * 2 + 1]!,
        );
      }
      const unaligned = pairwiseMean(dU, 0, N_RESAMPLE);
      const alignedD = pairwiseMean(dA, 0, N_RESAMPLE);
      const len = this.tmplLens[k]!;
      // Short / near-stationary templates lean on absolute location
      // (centroid alignment alone cannot separate single-key words).
      const absW = Math.min(Math.max(1.0 - len / 6.0, 0.35), 0.95);
      loc[q] = absW * unaligned + (1.0 - absW) * alignedD;
      if (len < 1e-6) {
        if (Number.isNaN(traceMeanX)) {
          traceMeanX = pairwiseMean(traceRs, 0, N_RESAMPLE, 2);
          traceMeanY = pairwiseMean(traceRs, 1, N_RESAMPLE, 2);
        }
        shp[q] = hypot2(traceMeanX - this.tmplCx[k]!, traceMeanY - this.tmplCy[k]!) / 10.0;
      } else {
        shp[q] = pairwiseMean(dS, 0, N_RESAMPLE);
      }
      nlp[q] = this.negLog[k]!;
      scores[q] = p.w_location * loc[q]! + p.w_shape * shp[q]! + p.lambda_lm * nlp[q]!;
    }

    const order = argsortTopK(scores, kOut);
    const out: SharkCandidate[] = new Array(order.length);
    for (let r = 0; r < order.length; r += 1) {
      const q = order[r]!;
      out[r] = {
        word: this.words[keep[q]!]!,
        score: scores[q]!,
        location_dist: loc[q]!,
        shape_dist: shp[q]!,
        neg_log_prob: nlp[q]!,
      };
    }
    return out;
  }
}
