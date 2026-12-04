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
    experiment: structuredClone(options.bundle),
  };
}

export function webEyeTrackSpikeExportJson(payload: WebEyeTrackSpikeExportV1): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function defaultWebEyeTrackSpikeFilename(exportedAtMs: number): string {
  return `looksy-webeyetrack-spike-${exportedAtMs}.json`;
}

