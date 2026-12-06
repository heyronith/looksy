import type { WebEyeTrackSpikePhase } from "./webEyeTrackSpikeSession";

export const WET_SPIKE_INSTRUCTION_TEXT =
  "Look at each dot. When you are looking right at it, press Space. Keep your head still.";

export function isValidationPhaseName(phase: string): boolean {
  return /^validation_pass\d+$/.test(phase);
}

/** Phases that should receive camera frames for collection / timeout. */
export function wetSpikeAcceptsFrames(phase: WebEyeTrackSpikePhase | string): boolean {
  return phase === "calibration" || isValidationPhaseName(phase);
}

/** Phases where the spike owns the fullscreen fixation overlay. */
export function isWetSpikeOverlayActive(phase: WebEyeTrackSpikePhase | string): boolean {
  return (
    phase === "preparing" ||
    phase === "instructions" ||
    phase === "calibration" ||
    isValidationPhaseName(phase) ||
    phase === "break" ||
    phase === "break_ready" ||
    phase === "analyzing"
  );
}

/** Dot-only phases: no cue/progress/diagnostics text (Cancel stays). */
export function isWetSpikeDotOnlyPhase(phase: WebEyeTrackSpikePhase | string): boolean {
  return phase === "calibration" || isValidationPhaseName(phase);
}

/** Break / instructions / preparing / analyzing — progress + diagnostics allowed. */
export function isWetSpikeInfoPhase(phase: WebEyeTrackSpikePhase | string): boolean {
  return (
    phase === "preparing" ||
    phase === "instructions" ||
    phase === "break" ||
    phase === "break_ready" ||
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

/**
 * While the spike is running, Space must be captured so it cannot activate
 * the still-focused "Start WebEyeTrack spike" button behind the overlay.
 */
export function isWetSpikeSpaceCaptureActive(phase: WebEyeTrackSpikePhase | string): boolean {
  return phase !== "idle" && phase !== "complete" && phase !== "cancelled";
}

export function shouldConfirmWetSpikeSpace(
  phase: WebEyeTrackSpikePhase | string,
  awaitingConfirm: boolean,
): boolean {
  return phase === "instructions" || phase === "break_ready" || awaitingConfirm;
}

/**
 * Handle a Space keydown during an active wetspike run.
 * Always preventDefault when capturing; confirm only on a non-repeat press
 * during instructions, break_ready, or awaitingConfirm.
 */
export function handleWetSpikeSpaceKey(options: {
  phase: WebEyeTrackSpikePhase | string;
  awaitingConfirm: boolean;
  repeat: boolean;
  preventDefault: () => void;
  confirm: () => void;
}): { prevented: boolean; confirmed: boolean } {
  if (!isWetSpikeSpaceCaptureActive(options.phase)) {
    return { prevented: false, confirmed: false };
  }
  options.preventDefault();
  if (options.repeat) {
    return { prevented: true, confirmed: false };
  }
  if (!shouldConfirmWetSpikeSpace(options.phase, options.awaitingConfirm)) {
    return { prevented: true, confirmed: false };
  }
  options.confirm();
  return { prevented: true, confirmed: true };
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
