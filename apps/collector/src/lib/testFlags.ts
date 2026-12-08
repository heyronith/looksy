/**
 * Test-only flags. Production Pages builds never set VITE_ACCEPTANCE.
 * Enabled via `vite build --mode acceptance` (.env.acceptance).
 */

export type TestFlags = {
  /** Full acceptance harness (synthetic meters/landmarks, hooks). */
  acceptance: boolean;
  /** Multiply dwells/countdowns (e.g. 0.05). */
  timeScale: number;
  /** Short owner verify path. */
  verifyShort: boolean;
  /** Long owner verify path. */
  longVerify: boolean;
};

function readQuery(): URLSearchParams {
  try {
    return new URLSearchParams(window.location.search);
  } catch {
    return new URLSearchParams();
  }
}

export function readTestFlags(): TestFlags {
  const q = typeof window !== "undefined" ? readQuery() : new URLSearchParams();
  const acceptanceEnv = import.meta.env.VITE_ACCEPTANCE === "1";
  const acceptance = acceptanceEnv || q.get("accept") === "1";
  const scaleRaw =
    q.get("timeScale") ??
    (import.meta.env.VITE_TIME_SCALE as string | undefined) ??
    (acceptance ? "0.05" : "1");
  const timeScale = Math.max(0.01, Math.min(1, Number(scaleRaw) || 1));
  const longVerify = q.get("long") === "1";
  const verifyShort = q.get("verify") === "1" && !longVerify;
  return { acceptance, timeScale, verifyShort, longVerify };
}

export function scaledMs(ms: number, flags: TestFlags): number {
  return Math.max(1, Math.round(ms * flags.timeScale));
}
