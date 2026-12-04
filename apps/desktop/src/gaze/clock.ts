/**
 * Single monotonic clock for calibration timing.
 *
 * Prefer `performance.now()` (page-relative, monotonic). Never mix with
 * `Date.now()` (Unix wall clock) — comparing the two breaks settle countdowns.
 */
export function monotonicNow(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  // Non-browser fallback for exotic test hosts only.
  return Date.now();
}
