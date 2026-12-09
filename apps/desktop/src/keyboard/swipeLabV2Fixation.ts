/**
 * Swipe-lab v2 fixation dispersion relative to key pitch (Task 05.6e).
 * Other labs keep the fixed V2_30 6° threshold.
 */

/** dispersion_deg = scale × key pitch (degrees). ≈2.7° at 60% width. */
export const SWIPE_LAB_V2_DISPERSION_KEY_PITCH_SCALE = 1.25;

/** Fallback pitch when key centres are missing (≈2.7 / 1.25). */
export const SWIPE_LAB_V2_KEY_PITCH_DEG_FALLBACK = 2.16;

const PITCH_PAIRS: readonly [string, string][] = [
  ["q", "w"],
  ["w", "e"],
  ["a", "s"],
  ["s", "d"],
];

/** Mean adjacent-letter spacing in degrees (horizontal key pitch). */
export function glanceLabKeyPitchDeg(
  keys: Record<string, { x_deg: number; y_deg: number }>,
): number {
  const pitches: number[] = [];
  for (const [a, b] of PITCH_PAIRS) {
    const ka = keys[a];
    const kb = keys[b];
    if (!ka || !kb) continue;
    pitches.push(Math.hypot(kb.x_deg - ka.x_deg, kb.y_deg - ka.y_deg));
  }
  if (!pitches.length) return SWIPE_LAB_V2_KEY_PITCH_DEG_FALLBACK;
  return pitches.reduce((s, p) => s + p, 0) / pitches.length;
}

export function swipeLabV2DispersionDeg(keyPitchDeg: number): number {
  return SWIPE_LAB_V2_DISPERSION_KEY_PITCH_SCALE * keyPitchDeg;
}

/** Median of consecutive sample intervals (ms); null if fewer than 2 samples. */
export function medianSampleIntervalMs(
  tMs: readonly number[],
): number | null {
  if (tMs.length < 2) return null;
  const intervals: number[] = [];
  for (let i = 1; i < tMs.length; i += 1) {
    const dt = tMs[i]! - tMs[i - 1]!;
    if (Number.isFinite(dt) && dt >= 0) intervals.push(dt);
  }
  if (!intervals.length) return null;
  const s = [...intervals].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
