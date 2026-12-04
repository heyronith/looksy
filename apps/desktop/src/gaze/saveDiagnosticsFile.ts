import { invoke } from "@tauri-apps/api/core";
import {
  buildDiagnosticExport,
  diagnosticExportJson,
  type DiagnosticExportV1,
} from "./diagnosticExport";
import type { AccuracyReport, DiagnosticBundle } from "./types";

export type SaveDiagnosticsResult =
  | { status: "saved"; path: string; payload: DiagnosticExportV1 }
  | { status: "cancelled" }
  | { status: "error"; message: string };

const isTauri = () =>
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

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
    const saveFn =
      options.saveFn ??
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

    const path = await saveFn(contents, defaultFilename);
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
