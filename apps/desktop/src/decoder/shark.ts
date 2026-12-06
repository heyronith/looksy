import type { Lexicon } from "./lexicon";
import { asFloat64, collapseDuplicateLetters } from "./simulate";
import type {
  GazeTrace,
  KeyCentreDegrees,
  SharkCandidate,
  SharkParams,
} from "./types";

export const N_RESAMPLE = 32;

const DEFAULT_SHARK: SharkParams = {
  lambda_lm: 0.1,
  w_location: 1.0,
  w_shape: 2.8,
  prune_first_last_deg: 12.0,
  top_k: 5,
};

function resamplePolyline(points: Float64Array, n: number): Float64Array {
  // points is flat [x0,y0,x1,y1,...]
  const m = points.length / 2;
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
  cum[0] = 0;
  for (let i = 1; i < m; i += 1) {
    const dx = points[i * 2]! - points[(i - 1) * 2]!;
    const dy = points[i * 2 + 1]! - points[(i - 1) * 2 + 1]!;
    cum[i] = cum[i - 1]! + Math.hypot(dx, dy);
  }
  const total = cum[m - 1]!;
  if (total <= 1e-12) {
    for (let i = 0; i < n; i += 1) {
      out[i * 2] = points[0]!;
      out[i * 2 + 1] = points[1]!;
    }
    return out;
  }
  let j = 0;
  for (let i = 0; i < n; i += 1) {
    const t = (total * i) / (n - 1);
    while (j + 1 < m && cum[j + 1]! < t) j += 1;
    if (j + 1 >= m) {
      out[i * 2] = points[(m - 1) * 2]!;
      out[i * 2 + 1] = points[(m - 1) * 2 + 1]!;
      continue;
    }
    const span = cum[j + 1]! - cum[j]!;
    const u = span <= 1e-12 ? 0 : (t - cum[j]!) / span;
    out[i * 2] =
      points[j * 2]! + u * (points[(j + 1) * 2]! - points[j * 2]!);
    out[i * 2 + 1] =
      points[j * 2 + 1]! +
      u * (points[(j + 1) * 2 + 1]! - points[j * 2 + 1]!);
  }
  return out;
}

function smoothTrace(pts: Float64Array): Float64Array {
  const m = pts.length / 2;
  if (m < 5) return pts;
  const ker = [1, 2, 3, 2, 1];
  const ksum = 9;
  const out = new Float64Array(pts.length);
  for (let i = 0; i < m; i += 1) {
    let sx = 0;
    let sy = 0;
    for (let k = -2; k <= 2; k += 1) {
      const idx = Math.min(m - 1, Math.max(0, i + k));
      sx += pts[idx * 2]! * ker[k + 2]!;
      sy += pts[idx * 2 + 1]! * ker[k + 2]!;
    }
    out[i * 2] = sx / ksum;
    out[i * 2 + 1] = sy / ksum;
  }
  return out;
}

function pathLength(pts: Float64Array): number {
  const m = pts.length / 2;
  if (m < 2) return 0;
  let s = 0;
  for (let i = 1; i < m; i += 1) {
    s += Math.hypot(
      pts[i * 2]! - pts[(i - 1) * 2]!,
      pts[i * 2 + 1]! - pts[(i - 1) * 2 + 1]!,
    );
  }
  return s;
}

function normalizeShape(pts: Float64Array): Float64Array {
  const m = pts.length / 2;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < m; i += 1) {
    cx += pts[i * 2]!;
    cy += pts[i * 2 + 1]!;
  }
  cx /= m;
  cy /= m;
  const out = new Float64Array(pts.length);
  let sumSq = 0;
  for (let i = 0; i < m; i += 1) {
    const x = pts[i * 2]! - cx;
    const y = pts[i * 2 + 1]! - cy;
    out[i * 2] = x;
    out[i * 2 + 1] = y;
    sumSq += x * x + y * y;
  }
  const rms = Math.sqrt(sumSq / m);
  if (rms <= 1e-12) return out;
  for (let i = 0; i < out.length; i += 1) out[i]! /= rms;
  return out;
}

export function wordTemplate(
  word: string,
  keys: Record<string, KeyCentreDegrees>,
  n = N_RESAMPLE,
): Float64Array {
  const letters = collapseDuplicateLetters(word.toLowerCase());
  const pts = new Float64Array(letters.length * 2);
  for (let i = 0; i < letters.length; i += 1) {
    const k = keys[letters[i]!]!;
    pts[i * 2] = k.x_deg;
    pts[i * 2 + 1] = k.y_deg;
  }
  return resamplePolyline(pts, n);
}

export class SharkDecoder {
  readonly params: SharkParams;
  readonly keys: Record<string, KeyCentreDegrees>;
  private readonly words: string[];
  private readonly templates: Float64Array; // N * 32 * 2 flat
  private readonly firsts: Float64Array; // N * 2
  private readonly lasts: Float64Array;
  private readonly tmplSpans: Float64Array;
  private readonly tmplLens: Float64Array;
  private readonly tmplShape: Float64Array;
  private readonly negLog: Float64Array;
  private readonly nCand: number;

  constructor(options: {
    lexicon: Lexicon;
    params?: SharkParams;
    keys: Record<string, KeyCentreDegrees>;
    candidateWords?: string[];
  }) {
    this.params = options.params ?? DEFAULT_SHARK;
    this.keys = options.keys;
    const src =
      options.candidateWords ?? options.lexicon.words();
    const wordList: string[] = [];
    const tmpls: Float64Array[] = [];
    for (const w of src) {
      if (!/^[a-z]+$/.test(w)) continue;
      const letters = collapseDuplicateLetters(w);
      let ok = true;
      for (const ch of letters) {
        if (!(ch in this.keys)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      wordList.push(w);
      tmpls.push(wordTemplate(w, this.keys));
    }
    this.words = wordList;
    this.nCand = wordList.length;
    this.templates = new Float64Array(this.nCand * N_RESAMPLE * 2);
    this.firsts = new Float64Array(this.nCand * 2);
    this.lasts = new Float64Array(this.nCand * 2);
    this.tmplSpans = new Float64Array(this.nCand * 2);
    this.tmplLens = new Float64Array(this.nCand);
    this.tmplShape = new Float64Array(this.nCand * N_RESAMPLE * 2);
    this.negLog = new Float64Array(this.nCand);

    for (let i = 0; i < this.nCand; i += 1) {
      const tmpl = tmpls[i]!;
      const base = i * N_RESAMPLE * 2;
      this.templates.set(tmpl, base);
      this.firsts[i * 2] = tmpl[0]!;
      this.firsts[i * 2 + 1] = tmpl[1]!;
      this.lasts[i * 2] = tmpl[(N_RESAMPLE - 1) * 2]!;
      this.lasts[i * 2 + 1] = tmpl[(N_RESAMPLE - 1) * 2 + 1]!;
      this.tmplSpans[i * 2] = this.lasts[i * 2]! - this.firsts[i * 2]!;
      this.tmplSpans[i * 2 + 1] =
        this.lasts[i * 2 + 1]! - this.firsts[i * 2 + 1]!;
      this.tmplLens[i] = pathLength(tmpl);
      this.negLog[i] = -options.lexicon.logProb(wordList[i]!);

      let cx = 0;
      let cy = 0;
      for (let s = 0; s < N_RESAMPLE; s += 1) {
        cx += tmpl[s * 2]!;
        cy += tmpl[s * 2 + 1]!;
      }
      cx /= N_RESAMPLE;
      cy /= N_RESAMPLE;
      let sumSq = 0;
      const shapeBase = i * N_RESAMPLE * 2;
      for (let s = 0; s < N_RESAMPLE; s += 1) {
        const x = tmpl[s * 2]! - cx;
        const y = tmpl[s * 2 + 1]! - cy;
        this.tmplShape[shapeBase + s * 2] = x;
        this.tmplShape[shapeBase + s * 2 + 1] = y;
        sumSq += x * x + y * y;
      }
      const rms = Math.max(1e-12, Math.sqrt(sumSq / N_RESAMPLE));
      for (let s = 0; s < N_RESAMPLE * 2; s += 1) {
        this.tmplShape[shapeBase + s]! /= rms;
      }
    }
  }

  decodeTrace(trace: GazeTrace, topK?: number): SharkCandidate[] {
    const x = asFloat64(trace.x_deg);
    const y = asFloat64(trace.y_deg);
    const pts = new Float64Array(x.length * 2);
    for (let i = 0; i < x.length; i += 1) {
      pts[i * 2] = x[i]!;
      pts[i * 2 + 1] = y[i]!;
    }
    return this.decodePoints(pts, topK);
  }

  decodePoints(pointsIn: Float64Array, topK?: number): SharkCandidate[] {
    const p = this.params;
    const kOut = topK ?? p.top_k;
    if (pointsIn.length < 4 || this.nCand === 0) return [];

    let pts = pointsIn;
    const m0 = pts.length / 2;
    if (m0 >= 2 && m0 < 28) {
      const nUp = Math.min(72, m0 * 3);
      const up = new Float64Array(nUp * 2);
      for (let i = 0; i < nUp; i += 1) {
        const t = i / (nUp - 1);
        const src = t * (m0 - 1);
        const j = Math.min(m0 - 2, Math.floor(src));
        const u = src - j;
        up[i * 2] =
          pts[j * 2]! + u * (pts[(j + 1) * 2]! - pts[j * 2]!);
        up[i * 2 + 1] =
          pts[j * 2 + 1]! +
          u * (pts[(j + 1) * 2 + 1]! - pts[j * 2 + 1]!);
      }
      pts = up;
    }
    pts = smoothTrace(pts);
    const traceRs = resamplePolyline(pts, N_RESAMPLE);
    const firstX = traceRs[0]!;
    const firstY = traceRs[1]!;
    const lastX = traceRs[(N_RESAMPLE - 1) * 2]!;
    const lastY = traceRs[(N_RESAMPLE - 1) * 2 + 1]!;
    const spanX = lastX - firstX;
    const spanY = lastY - firstY;
    const prune = p.prune_first_last_deg;
    const traceLen = pathLength(traceRs);
    const lenBand = Math.max(6.0, 0.75 * traceLen + 3.0);

    const keep: number[] = [];
    const spanErr = new Float64Array(this.nCand);
    for (let i = 0; i < this.nCand; i += 1) {
      const se = Math.hypot(
        this.tmplSpans[i * 2]! - spanX,
        this.tmplSpans[i * 2 + 1]! - spanY,
      );
      spanErr[i] = se;
      const d0 = Math.hypot(
        this.firsts[i * 2]! - firstX,
        this.firsts[i * 2 + 1]! - firstY,
      );
      const d1 = Math.hypot(
        this.lasts[i * 2]! - lastX,
        this.lasts[i * 2 + 1]! - lastY,
      );
      const lenOk = Math.abs(this.tmplLens[i]! - traceLen) <= lenBand;
      if (((se <= prune) || (d0 <= prune && d1 <= prune)) && lenOk) {
        keep.push(i);
      }
    }
    if (keep.length < 8) {
      keep.length = 0;
      for (let i = 0; i < this.nCand; i += 1) {
        const lenOk = Math.abs(this.tmplLens[i]! - traceLen) <= lenBand;
        if (spanErr[i]! <= prune * 1.75 && lenOk) keep.push(i);
      }
    }
    if (keep.length === 0) {
      const order = Array.from({ length: this.nCand }, (_, i) => i).sort(
        (a, b) => spanErr[a]! - spanErr[b]!,
      );
      keep.push(...order.slice(0, Math.max(80, kOut)));
    }

    let tx = 0;
    let ty = 0;
    for (let s = 0; s < N_RESAMPLE; s += 1) {
      tx += traceRs[s * 2]!;
      ty += traceRs[s * 2 + 1]!;
    }
    tx /= N_RESAMPLE;
    ty /= N_RESAMPLE;
    const traceShape = normalizeShape(traceRs);

    const scores = new Float64Array(keep.length);
    const locs = new Float64Array(keep.length);
    const shps = new Float64Array(keep.length);
    for (let ki = 0; ki < keep.length; ki += 1) {
      const i = keep[ki]!;
      const base = i * N_RESAMPLE * 2;
      let unaligned = 0;
      let mx = 0;
      let my = 0;
      for (let s = 0; s < N_RESAMPLE; s += 1) {
        const kx = this.templates[base + s * 2]!;
        const ky = this.templates[base + s * 2 + 1]!;
        mx += kx;
        my += ky;
        unaligned += Math.hypot(
          traceRs[s * 2]! - kx,
          traceRs[s * 2 + 1]! - ky,
        );
      }
      unaligned /= N_RESAMPLE;
      mx /= N_RESAMPLE;
      my /= N_RESAMPLE;
      const shiftX = tx - mx;
      const shiftY = ty - my;
      let aligned = 0;
      for (let s = 0; s < N_RESAMPLE; s += 1) {
        aligned += Math.hypot(
          traceRs[s * 2]! - (this.templates[base + s * 2]! + shiftX),
          traceRs[s * 2 + 1]! - (this.templates[base + s * 2 + 1]! + shiftY),
        );
      }
      aligned /= N_RESAMPLE;
      const tmplLen = this.tmplLens[i]!;
      // Vectorized path uses /6.0 clip 0.35..0.95 (not the helper's /8).
      const absW = Math.min(0.95, Math.max(0.35, 1.0 - tmplLen / 6.0));
      const loc = absW * unaligned + (1 - absW) * aligned;
      let shp: number;
      if (tmplLen < 1e-6) {
        shp = Math.hypot(tx - mx, ty - my) / 10.0;
      } else {
        let ssum = 0;
        const sb = i * N_RESAMPLE * 2;
        for (let s = 0; s < N_RESAMPLE; s += 1) {
          ssum += Math.hypot(
            traceShape[s * 2]! - this.tmplShape[sb + s * 2]!,
            traceShape[s * 2 + 1]! - this.tmplShape[sb + s * 2 + 1]!,
          );
        }
        shp = ssum / N_RESAMPLE;
      }
      locs[ki] = loc;
      shps[ki] = shp;
      scores[ki] =
        p.w_location * loc + p.w_shape * shp + p.lambda_lm * this.negLog[i]!;
    }

    const order = Array.from({ length: keep.length }, (_, i) => i).sort(
      (a, b) => scores[a]! - scores[b]!,
    );
    const out: SharkCandidate[] = [];
    for (let r = 0; r < Math.min(kOut, order.length); r += 1) {
      const j = order[r]!;
      const idx = keep[j]!;
      out.push({
        word: this.words[idx]!,
        score: scores[j]!,
        location_dist: locs[j]!,
        shape_dist: shps[j]!,
        neg_log_prob: this.negLog[idx]!,
      });
    }
    return out;
  }
}
