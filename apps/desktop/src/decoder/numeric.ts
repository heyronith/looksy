/**
 * NumPy-compatible float64 primitives for decoder parity (Task 05.3).
 *
 * NumPy reduces contiguous / last-axis float64 sums with an 8-way unrolled
 * pairwise sum, and other axes sequentially. Matching the order keeps TS
 * results bit-identical to Python wherever NumPy does not use FMA.
 */

const PW_BLOCKSIZE = 128;

/** `np.sum` over `n` elements of `a` starting at `offset` with `stride`. */
export function pairwiseSum(
  a: ArrayLike<number>,
  offset: number,
  n: number,
  stride = 1,
): number {
  if (n < 8) {
    let res = 0;
    for (let i = 0; i < n; i += 1) res += a[offset + i * stride]!;
    return res;
  }
  if (n <= PW_BLOCKSIZE) {
    let r0 = a[offset]!;
    let r1 = a[offset + stride]!;
    let r2 = a[offset + 2 * stride]!;
    let r3 = a[offset + 3 * stride]!;
    let r4 = a[offset + 4 * stride]!;
    let r5 = a[offset + 5 * stride]!;
    let r6 = a[offset + 6 * stride]!;
    let r7 = a[offset + 7 * stride]!;
    const end = n - (n % 8);
    let i = 8;
    for (; i < end; i += 8) {
      const o = offset + i * stride;
      r0 += a[o]!;
      r1 += a[o + stride]!;
      r2 += a[o + 2 * stride]!;
      r3 += a[o + 3 * stride]!;
      r4 += a[o + 4 * stride]!;
      r5 += a[o + 5 * stride]!;
      r6 += a[o + 6 * stride]!;
      r7 += a[o + 7 * stride]!;
    }
    let res = ((r0 + r1) + (r2 + r3)) + ((r4 + r5) + (r6 + r7));
    for (; i < n; i += 1) res += a[offset + i * stride]!;
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return (
    pairwiseSum(a, offset, n2, stride) +
    pairwiseSum(a, offset + n2 * stride, n - n2, stride)
  );
}

/** `np.mean` over a 1-D (possibly strided) view. */
export function pairwiseMean(
  a: ArrayLike<number>,
  offset: number,
  n: number,
  stride = 1,
): number {
  return pairwiseSum(a, offset, n, stride) / n;
}

/** `np.hypot` — sqrt form matches libm hypot far more often than Math.hypot. */
export function hypot2(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

/** `np.linspace(start, stop, n)` (endpoint=True). */
export function linspace(start: number, stop: number, n: number): Float64Array {
  const out = new Float64Array(n);
  if (n === 0) return out;
  if (n === 1) {
    out[0] = start;
    return out;
  }
  const delta = stop - start;
  const step = delta / (n - 1);
  if (step === 0) {
    for (let i = 0; i < n; i += 1) out[i] = (i / (n - 1)) * delta + start;
  } else {
    for (let i = 0; i < n; i += 1) out[i] = i * step + start;
  }
  out[n - 1] = stop;
  return out;
}

/** `np.interp(x, xp, fp)` for monotonically increasing `x` and `xp`. */
export function interpSorted(
  x: Float64Array,
  xp: Float64Array,
  fp: ArrayLike<number>,
): Float64Array {
  const m = xp.length;
  const out = new Float64Array(x.length);
  const left = fp[0]!;
  const right = fp[m - 1]!;
  let j = 0;
  for (let i = 0; i < x.length; i += 1) {
    const xv = x[i]!;
    if (xv < xp[0]!) {
      out[i] = left;
      continue;
    }
    if (xv > xp[m - 1]!) {
      out[i] = right;
      continue;
    }
    while (j + 1 < m && xp[j + 1]! <= xv) j += 1;
    if (j === m - 1 || xp[j] === xv) {
      out[i] = fp[j]!;
      continue;
    }
    const slope = (fp[j + 1]! - fp[j]!) / (xp[j + 1]! - xp[j]!);
    out[i] = slope * (xv - xp[j]!) + fp[j]!;
  }
  return out;
}

/**
 * `np.convolve(np.pad(v, k//2, mode="edge"), kernel, mode="valid")` for an
 * odd, symmetric kernel. NumPy's inner dot may fuse multiply-adds, so results
 * can differ from Python in the last ulp.
 */
export function convolveEdgePadded(
  v: ArrayLike<number>,
  kernel: ArrayLike<number>,
): Float64Array {
  const n = v.length;
  const k = kernel.length;
  const pad = (k - 1) >> 1;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let acc = 0;
    for (let m = 0; m < k; m += 1) {
      const idx = Math.min(n - 1, Math.max(0, i + m - pad));
      acc += v[idx]! * kernel[k - 1 - m]!;
    }
    out[i] = acc;
  }
  return out;
}

/** Indices of `values` ordered ascending (ties by index), truncated to `k`. */
export function argsortTopK(
  values: Float64Array,
  k: number,
): Uint32Array {
  const idx = new Uint32Array(values.length);
  for (let i = 0; i < idx.length; i += 1) idx[i] = i;
  idx.sort((a, b) => values[a]! - values[b]! || a - b);
  return k < idx.length ? idx.slice(0, k) : idx;
}
