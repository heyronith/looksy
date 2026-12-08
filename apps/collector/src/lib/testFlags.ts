/**
 * Query / build flags for the collector.
 *
 * - `?debug=1` — HUD diagnostics (any build).
 * - `accept` / `timeScale` — only honored when the bundle was built with
 *   `--mode acceptance` (`VITE_ACCEPTANCE=1`). Production Pages builds ignore them.
 */

export type TestFlags = {
  /** Show stage-timing overlay + MediaPipe/SYNTHETIC delegate chip. */
  debug: boolean;
  /** Full acceptance harness (synthetic meters/landmarks, hooks). */
  acceptance: boolean;
  /** Multiply dwells/countdowns (e.g. 0.05). Only in acceptance builds. */
  timeScale: number;
  /** Short owner verify path. */
  verifyShort: boolean;
  /** Long owner verify path. */
  longVerify: boolean;
};

export type TestFlagSources = {
  search?: string;
  /** `import.meta.env.VITE_ACCEPTANCE` */
  viteAcceptance?: string;
  /** `import.meta.env.VITE_TIME_SCALE` */
  viteTimeScale?: string;
};

/** Pure resolver — unit-tested. */
export function resolveTestFlags(sources: TestFlagSources = {}): TestFlags {
  const q = new URLSearchParams(sources.search ?? "");
  const acceptanceBuild = sources.viteAcceptance === "1";
  const debug = q.get("debug") === "1";

  // Production Pages builds ignore accept / timeScale entirely.
  const acceptance = acceptanceBuild && q.get("accept") === "1";
  let timeScale = 1;
  if (acceptanceBuild) {
    const scaleRaw =
      q.get("timeScale") ??
      sources.viteTimeScale ??
      (acceptance ? "0.05" : "1");
    const n = Number(scaleRaw);
    timeScale = Math.max(0.01, Math.min(1, Number.isFinite(n) && n > 0 ? n : 1));
  }

  const longVerify = q.get("long") === "1";
  const verifyShort = q.get("verify") === "1" && !longVerify;
  return { debug, acceptance, timeScale, verifyShort, longVerify };
}

export function readTestFlags(): TestFlags {
  let search = "";
  try {
    if (typeof window !== "undefined") search = window.location.search;
  } catch {
    search = "";
  }
  return resolveTestFlags({
    search,
    viteAcceptance: import.meta.env.VITE_ACCEPTANCE as string | undefined,
    viteTimeScale: import.meta.env.VITE_TIME_SCALE as string | undefined,
  });
}

export function scaledMs(ms: number, flags: TestFlags): number {
  return Math.max(1, Math.round(ms * flags.timeScale));
}
