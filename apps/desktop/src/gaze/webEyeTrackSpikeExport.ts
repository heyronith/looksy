import type { WebEyeTrackSpikeBundle } from "./webEyeTrackSpikeSession";

export type WebEyeTrackSpikeExportV1 = {
  schemaVersion: 1;
  exportedAtMs: number;
  privacy: {
    containsRawBiometric: false;
    containsPerFrameSeries: false;
    note: string;
  };
  experiment: WebEyeTrackSpikeBundle;
};

/** Banned biometric / payload terms that must never appear in spike export JSON. */
export const WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE =
  "landmark|patch|image|pixel|tensor|frameData|left_iris|right_iris|face_landmarks";

/** Replace banned words in error text so export guards cannot be blocked by messages. */
export function sanitizeSpikeErrorMessage(
  message: string | null | undefined,
): string | null {
  if (message == null) return null;
  // Fresh RegExp each call — global lastIndex must not leak across sanitizations.
  return message.replace(new RegExp(WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE, "gi"), "***");
}

function sanitizeSpikeBundle(bundle: WebEyeTrackSpikeBundle): WebEyeTrackSpikeBundle {
  return {
    ...bundle,
    lastErrorMessage: sanitizeSpikeErrorMessage(bundle.lastErrorMessage),
  };
}

export function buildWebEyeTrackSpikeExport(options: {
  bundle: WebEyeTrackSpikeBundle;
  nowMs?: number;
}): WebEyeTrackSpikeExportV1 {
  return {
    schemaVersion: 1,
    exportedAtMs: options.nowMs ?? Date.now(),
    privacy: {
      containsRawBiometric: false,
      containsPerFrameSeries: false,
      note: "Aggregate-only pass/dot summaries and protocol metadata.",
    },
    experiment: sanitizeSpikeBundle(structuredClone(options.bundle)),
  };
}

export function webEyeTrackSpikeExportJson(payload: WebEyeTrackSpikeExportV1): string {
  // Compact JSON — schema v2 per-dot medians must stay under the 80 KB export guard.
  return `${JSON.stringify(payload)}\n`;
}

export function defaultWebEyeTrackSpikeFilename(exportedAtMs: number): string {
  return `looksy-webeyetrack-spike-${exportedAtMs}.json`;
}
