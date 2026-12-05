import type { WebEyeTrackSpikePhase } from "./webEyeTrackSpikeSession";

export const WET_SPIKE_INSTRUCTION_TEXT =
  "Look at each dot. When you are looking right at it, press Space. Keep your head still.";

/** Phases where the spike owns the fullscreen fixation overlay. */
export function isWetSpikeOverlayActive(phase: WebEyeTrackSpikePhase | string): boolean {
  return (
    phase === "preparing" ||
    phase === "instructions" ||
    phase === "calibration" ||
    phase === "validation_pass1" ||
    phase === "break" ||
    phase === "validation_pass2" ||
    phase === "analyzing"
  );
}

/** Dot-only phases: no cue/progress/diagnostics text (Cancel stays). */
export function isWetSpikeDotOnlyPhase(phase: WebEyeTrackSpikePhase | string): boolean {
  return (
    phase === "calibration" ||
    phase === "validation_pass1" ||
    phase === "validation_pass2"
  );
}

/** Break / instructions / preparing / analyzing — progress + diagnostics allowed. */
export function isWetSpikeInfoPhase(phase: WebEyeTrackSpikePhase | string): boolean {
  return (
    phase === "preparing" ||
    phase === "instructions" ||
    phase === "break" ||
    phase === "analyzing"
  );
}

/** Whether the calibration plane should use the edge-to-edge fullscreen class. */
export function shouldUseFullscreenCalibrationPlane(
  runMode: string,
  active: boolean,
): boolean {
  return (runMode === "fullscreen" || runMode === "wetspike") && active;
}

export function formatWetSpikeDiagnostics(options: {
  backend: "webgl" | "cpu" | null;
  accepted: number;
  noFace: number;
  closedEye: number;
  droppedBusy: number;
  engineErrors: number;
}): string {
  const backend = options.backend ?? "—";
  return `backend ${backend} · accepted ${options.accepted} · noFace ${options.noFace} · closedEye ${options.closedEye} · busy ${options.droppedBusy} · errors ${options.engineErrors}`;
}

export function truncateErrorMessage(err: unknown, max = 200): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw.replace(/\s+/g, " ").trim();
  return cleaned.length <= max ? cleaned : cleaned.slice(0, max);
}
