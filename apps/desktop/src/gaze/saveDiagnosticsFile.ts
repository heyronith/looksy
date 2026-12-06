import { invoke } from "@tauri-apps/api/core";
import {
  buildDiagnosticExport,
  diagnosticExportJson,
  type DiagnosticExportV1,
} from "./diagnosticExport";
import {
  buildSignalAuditExport,
  defaultSignalAuditFilename,
  signalAuditExportJson,
  type SignalAuditExportV1,
} from "./signalAuditExport";
import type { SignalAuditBundle } from "./signalAuditTypes";
import {
  buildStableGazeExport,
  defaultStableGazeFilename,
  stableGazeExportJson,
  type StableGazeExportV1,
} from "./stableGazeExport";
import type { StableGazeBundle } from "./stableGazeTypes";
import {
  buildHeadPoseExport,
  defaultHeadPoseFilename,
  headPoseExportJson,
  type HeadPoseExportV1,
} from "./headPoseExport";
import type { HeadPoseBundle } from "./headPoseTypes";
import {
  buildFullScreenFeasibilityExport,
  defaultFullScreenFeasibilityFilename,
  fullScreenFeasibilityExportJson,
  type FullScreenFeasibilityExportV1,
} from "./fullScreenFeasibilityExport";
import type { FullScreenFeasibilityBundle } from "./fullScreenFeasibilityTypes";
import {
  buildWebEyeTrackSpikeExport,
  defaultWebEyeTrackSpikeFilename,
  WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE,
  type WebEyeTrackSpikeExportV1,
  webEyeTrackSpikeExportJson,
} from "./webEyeTrackSpikeExport";
import type { WebEyeTrackSpikeBundle } from "./webEyeTrackSpikeSession";
import {
  ENGINE_BENCHMARK_BANNED_TERM_SOURCE,
  buildEngineBenchmarkExport,
  defaultEngineBenchmarkFilename,
  engineBenchmarkExportJson,
  type EngineBenchmarkExportV1,
} from "./engine/engineBenchmarkExport";
import type { EngineBenchmarkBundle } from "./engine/types";
import type { AccuracyReport, DiagnosticBundle } from "./types";

export type SaveDiagnosticsResult =
  | { status: "saved"; path: string; payload: DiagnosticExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

export type SaveSignalAuditResult =
  | { status: "saved"; path: string; payload: SignalAuditExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

export type SaveStableGazeResult =
  | { status: "saved"; path: string; payload: StableGazeExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

export type SaveHeadPoseResult =
  | { status: "saved"; path: string; payload: HeadPoseExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

export type SaveFullScreenFeasibilityResult =
  | { status: "saved"; path: string; payload: FullScreenFeasibilityExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

export type SaveWebEyeTrackSpikeResult =
  | { status: "saved"; path: string; payload: WebEyeTrackSpikeExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

export type SaveEngineBenchmarkResult =
  | { status: "saved"; path: string; payload: EngineBenchmarkExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

const isTauri = () =>
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

async function nativeSave(
  contents: string,
  defaultFilename: string,
  saveFn?: (contents: string, defaultFilename: string) => Promise<string | null>,
): Promise<string | null> {
  const fn =
    saveFn ??
    (async (text: string, name: string) => {
      if (!isTauri()) {
        throw new Error(
          "Native export requires the Looksy desktop app (Tauri Save dialog).",
        );
      }
      return invoke<string | null>("save_diagnostics_json", {
        contents: text,
        defaultFilename: name,
      });
    });
  return fn(contents, defaultFilename);
}

export function defaultDiagnosticsFilename(exportedAtMs: number): string {
  return `looksy-calibration-diagnostics-${exportedAtMs}.json`;
}

/**
 * Build aggregate-only diagnostics JSON and save via the native Tauri Save dialog.
 * Success is reported only after the Rust side confirms the file was written.
 */
export async function exportDiagnosticsToNativeFile(options: {
  diagnostics: DiagnosticBundle;
  accuracy?: AccuracyReport | null;
  nowMs?: number;
  /** Injectable for tests. */
  saveFn?: (
    contents: string,
    defaultFilename: string,
  ) => Promise<string | null>;
}): Promise<SaveDiagnosticsResult> {
  const payload = buildDiagnosticExport({
    diagnostics: options.diagnostics,
    accuracy: options.accuracy,
    nowMs: options.nowMs,
  });
  const contents = diagnosticExportJson(payload);
  const defaultFilename = defaultDiagnosticsFilename(payload.exported_at_ms);

  // Defense in depth: never serialize sample predictions from the UI path.
  if (contents.includes('"predictions"')) {
    return {
      status: "error",
      message:
        "Refusing export: sample-level predictions must not appear in diagnostics JSON.",
    };
  }

  try {
    const path = await nativeSave(contents, defaultFilename, options.saveFn);
    if (path == null || path === "") {
      return { status: "cancelled" };
    }
    return { status: "saved", path, payload };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : "Could not save diagnostics file.";
    return { status: "error", message };
  }
}

/**
 * Export Task 03.7 signal-audit aggregates via the native Save dialog.
 */
export async function exportSignalAuditToNativeFile(options: {
  audit: SignalAuditBundle;
  nowMs?: number;
  saveFn?: (
    contents: string,
    defaultFilename: string,
  ) => Promise<string | null>;
}): Promise<SaveSignalAuditResult> {
  const payload = buildSignalAuditExport({
    audit: options.audit,
    nowMs: options.nowMs,
  });
  const contents = signalAuditExportJson(payload);
  const defaultFilename = defaultSignalAuditFilename(payload.exported_at_ms);

  const forbidden = [
    '"face_landmarks"',
    '"predictions"',
    '"betaX"',
    '"featureNorm"',
    '"left_iris"',
    '"right_iris"',
  ];
  for (const needle of forbidden) {
    if (contents.includes(needle)) {
      return {
        status: "error",
        message: `Refusing export: biometric/model field ${needle} must not appear.`,
      };
    }
  }

  try {
    const path = await nativeSave(contents, defaultFilename, options.saveFn);
    if (path == null || path === "") {
      return { status: "cancelled" };
    }
    return { status: "saved", path, payload };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : "Could not save signal audit file.";
    return { status: "error", message };
  }
}

/**
 * Export Task 03.8 stable-gaze aggregates via the native Save dialog.
 */
export async function exportStableGazeToNativeFile(options: {
  bundle: StableGazeBundle;
  nowMs?: number;
  saveFn?: (
    contents: string,
    defaultFilename: string,
  ) => Promise<string | null>;
}): Promise<SaveStableGazeResult> {
  const payload = buildStableGazeExport({
    bundle: options.bundle,
    nowMs: options.nowMs,
  });
  const contents = stableGazeExportJson(payload);
  const defaultFilename = defaultStableGazeFilename(payload.exported_at_ms);

  const forbidden = [
    '"face_landmarks"',
    '"predictions"',
    '"betaX"',
    '"featureNorm"',
    '"uvNorm"',
    '"left_iris"',
    '"right_iris"',
  ];
  for (const needle of forbidden) {
    if (contents.includes(needle)) {
      return {
        status: "error",
        message: `Refusing export: biometric/model field ${needle} must not appear.`,
      };
    }
  }

  try {
    const path = await nativeSave(contents, defaultFilename, options.saveFn);
    if (path == null || path === "") {
      return { status: "cancelled" };
    }
    return { status: "saved", path, payload };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : "Could not save stable-gaze file.";
    return { status: "error", message };
  }
}

/**
 * Export Task 03.9 head-pose compensation aggregates via the native Save dialog.
 */
export async function exportHeadPoseToNativeFile(options: {
  bundle: HeadPoseBundle;
  nowMs?: number;
  saveFn?: (
    contents: string,
    defaultFilename: string,
  ) => Promise<string | null>;
}): Promise<SaveHeadPoseResult> {
  const payload = buildHeadPoseExport({
    bundle: options.bundle,
    nowMs: options.nowMs,
  });
  const contents = headPoseExportJson(payload);
  const defaultFilename = defaultHeadPoseFilename(payload.exported_at_ms);

  const forbidden = [
    '"face_landmarks"',
    '"predictions"',
    '"betaX"',
    '"featureNorm"',
    '"featNorm"',
    '"uvNorm"',
    '"left_iris"',
    '"right_iris"',
  ];
  for (const needle of forbidden) {
    if (contents.includes(needle)) {
      return {
        status: "error",
        message: `Refusing export: biometric/model field ${needle} must not appear.`,
      };
    }
  }

  try {
    const path = await nativeSave(contents, defaultFilename, options.saveFn);
    if (path == null || path === "") {
      return { status: "cancelled" };
    }
    return { status: "saved", path, payload };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : "Could not save head-pose file.";
    return { status: "error", message };
  }
}

/**
 * Export Task 03.11 fullscreen feasibility aggregates via the native Save dialog.
 */
export async function exportFullScreenFeasibilityToNativeFile(options: {
  bundle: FullScreenFeasibilityBundle;
  nowMs?: number;
  saveFn?: (
    contents: string,
    defaultFilename: string,
  ) => Promise<string | null>;
}): Promise<SaveFullScreenFeasibilityResult> {
  const payload = buildFullScreenFeasibilityExport({
    bundle: options.bundle,
    nowMs: options.nowMs,
  });
  const contents = fullScreenFeasibilityExportJson(payload);
  const defaultFilename = defaultFullScreenFeasibilityFilename(
    payload.exported_at_ms,
  );

  const forbidden = [
    '"face_landmarks"',
    '"predictions"',
    '"betaX"',
    '"featureNorm"',
    '"featNorm"',
    '"uvNorm"',
    '"left_iris"',
    '"right_iris"',
  ];
  for (const needle of forbidden) {
    if (contents.includes(needle)) {
      return {
        status: "error",
        message: `Refusing export: biometric/model field ${needle} must not appear.`,
      };
    }
  }

  try {
    const path = await nativeSave(contents, defaultFilename, options.saveFn);
    if (path == null || path === "") {
      return { status: "cancelled" };
    }
    return { status: "saved", path, payload };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : "Could not save fullscreen-feasibility file.";
    return { status: "error", message };
  }
}

export async function exportEngineBenchmarkToNativeFile(options: {
  bundle: EngineBenchmarkBundle;
  nowMs?: number;
  saveFn?: (
    contents: string,
    defaultFilename: string,
  ) => Promise<string | null>;
}): Promise<SaveEngineBenchmarkResult> {
  const payload = buildEngineBenchmarkExport({
    bundle: options.bundle,
    nowMs: options.nowMs,
  });
  const contents = engineBenchmarkExportJson(payload);
  const defaultFilename = defaultEngineBenchmarkFilename(payload.exportedAtMs);
  const forbiddenPattern = new RegExp(ENGINE_BENCHMARK_BANNED_TERM_SOURCE, "i");
  if (forbiddenPattern.test(contents)) {
    return {
      status: "error",
      message:
        "Refusing export: raw biometric fields or frame payload appeared in engine benchmark JSON.",
    };
  }
  try {
    const path = await nativeSave(contents, defaultFilename, options.saveFn);
    if (path == null || path === "") return { status: "cancelled" };
    return { status: "saved", path, payload };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : "Could not save engine benchmark file.";
    return { status: "error", message };
  }
}

export async function exportWebEyeTrackSpikeToNativeFile(options: {
  bundle: WebEyeTrackSpikeBundle;
  nowMs?: number;
  saveFn?: (
    contents: string,
    defaultFilename: string,
  ) => Promise<string | null>;
}): Promise<SaveWebEyeTrackSpikeResult> {
  const payload = buildWebEyeTrackSpikeExport({
    bundle: options.bundle,
    nowMs: options.nowMs,
  });
  const contents = webEyeTrackSpikeExportJson(payload);
  const defaultFilename = defaultWebEyeTrackSpikeFilename(payload.exportedAtMs);
  // Fresh RegExp each call — do not use /g (lastIndex) with .test().
  const forbiddenPattern = new RegExp(WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE, "i");
  if (forbiddenPattern.test(contents)) {
    return {
      status: "error",
      message:
        "Refusing export: raw biometric fields or per-frame payload appeared in spike JSON.",
    };
  }
  try {
    const path = await nativeSave(contents, defaultFilename, options.saveFn);
    if (path == null || path === "") return { status: "cancelled" };
    return { status: "saved", path, payload };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : "Could not save webeyetrack spike file.";
    return { status: "error", message };
  }
}
