/**
 * Pure gate for the GazeEngine video pump (Task 05.3i).
 * Separated so tests can assert the create-engine → epoch → pump sequence.
 */

export type GazePumpMode = "idle" | "quick_calib" | "eyeswipe";

export function resolveGazePumpMode(options: {
  runMode: string;
  quickCheckActive: boolean;
}): GazePumpMode {
  if (options.runMode === "eyeswipe") return "eyeswipe";
  if (options.runMode === "wetspike" && options.quickCheckActive) {
    return "quick_calib";
  }
  return "idle";
}

export function canStartGazePump(options: {
  runMode: string;
  quickCheckActive: boolean;
  hasVideo: boolean;
  hasEngine: boolean;
}): boolean {
  const mode = resolveGazePumpMode(options);
  if (mode === "idle") return false;
  return options.hasVideo && options.hasEngine;
}

/**
 * Simulates the 05.3h regression + 05.3i fix: runMode flips before the engine
 * exists; bumping epoch (re-evaluating with hasEngine=true) starts the pump.
 */
export function pumpStartsAfterEngineEpoch(options: {
  runMode: "wetspike" | "eyeswipe";
  quickCheckActive: boolean;
}): { beforeEngine: boolean; afterEngineEpoch: boolean } {
  const beforeEngine = canStartGazePump({
    runMode: options.runMode,
    quickCheckActive: options.quickCheckActive,
    hasVideo: true,
    hasEngine: false,
  });
  const afterEngineEpoch = canStartGazePump({
    runMode: options.runMode,
    quickCheckActive: options.quickCheckActive,
    hasVideo: true,
    hasEngine: true,
  });
  return { beforeEngine, afterEngineEpoch };
}
