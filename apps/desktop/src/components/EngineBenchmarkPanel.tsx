import { useState } from "react";
import type { EngineBenchmarkBundle, EngineBenchmarkRow } from "../gaze/engine";
import {
  buildEngineBenchmarkExport,
  engineBenchmarkExportJson,
  engineBenchmarkPassesAggregateGuard,
} from "../gaze/engine";
import { exportEngineBenchmarkToNativeFile } from "../gaze/saveDiagnosticsFile";

type Props = {
  bundle: EngineBenchmarkBundle | null;
  running: boolean;
  progressMessage: string;
  workerNote: string | null;
  onStart: () => void;
};

type ExportStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "ok"; message: string }
  | { kind: "warn"; message: string }
  | { kind: "error"; message: string };

function fmt(n: number | null | undefined, digits = 1): string {
  return n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits);
}

function rowLine(r: EngineBenchmarkRow): string {
  if (r.error) return `${r.configId} ERROR ${r.error}`;
  const target = r.meetsTarget ? "PASS target" : "below target";
  return [
    `${r.configId} delegate=${r.delegateUsed ?? "?"} worker=${r.worker ? "yes" : "no"} · ${target}`,
    `  e2e med/p95 ${fmt(r.endToEnd.medianMs)}/${fmt(r.endToEnd.p95Ms)} ms · fps ${fmt(r.effectiveOutputFps, 1)} · cam ${fmt(r.cameraFps, 1)} · pump ${r.pump}`,
    `  mp ${fmt(r.stages.mediapipe.medianMs)} · wet ${fmt(r.stages.wet.medianMs)} · grab ${fmt(r.stages.frameGrab.medianMs)}`,
    `  drops ${r.droppedFrames} · busy ${r.droppedBusy} · dup ${r.droppedDuplicate} · unique ${r.uniqueCameraFrames} · longTasks>50ms ${r.longTasksOver50ms} · faceOpen ${fmt(r.faceDetectedFraction * 100, 0)}%`,
    r.workerFailureReason ? `  workerFail: ${r.workerFailureReason}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

export function EngineBenchmarkPanel({
  bundle,
  running,
  progressMessage,
  workerNote,
  onStart,
}: Props) {
  const [status, setStatus] = useState<ExportStatus>({ kind: "idle" });

  async function onExport() {
    if (!bundle) return;
    setStatus({ kind: "saving" });
    const out = await exportEngineBenchmarkToNativeFile({ bundle });
    if (out.status === "saved") {
      setStatus({ kind: "ok", message: `Saved engine benchmark to ${out.path}` });
    } else if (out.status === "cancelled") {
      setStatus({ kind: "warn", message: "Export cancelled — no file was written." });
    } else {
      setStatus({ kind: "error", message: out.message });
    }
  }

  const previewJson =
    bundle != null
      ? engineBenchmarkExportJson(buildEngineBenchmarkExport({ bundle }))
      : "";
  const guardOk =
    !previewJson || engineBenchmarkPassesAggregateGuard(previewJson);

  return (
    <section className="diagnostics-panel" aria-labelledby="engine-bench-heading">
      <h3 id="engine-bench-heading" className="subheading">
        Engine benchmark (Task 04.3a)
      </h3>
      <p className="panel-copy">
        Runs C4 → C6 → C7 → C8 for 15 s each (~60 s) with your face in view. Target:
        effective fps ≥ 28 and end-to-end p95 ≤ 66 ms. C8 matches C4 but feeds
        MediaPipe the full camera resolution.
      </p>
      {workerNote ? <p className="panel-copy warn">{workerNote}</p> : null}
      <div className="button-row">
        <button
          type="button"
          className="primary-btn"
          onClick={onStart}
          disabled={running}
        >
          {running ? "Benchmark running…" : "Run engine benchmark"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => void onExport()}
          disabled={!bundle || running || !guardOk}
        >
          Export aggregate JSON
        </button>
      </div>
      {running ? <p className="panel-copy">{progressMessage}</p> : null}
      {bundle ? (
        <pre className="accuracy-report" aria-label="Engine benchmark results">
          {[
            `target fps≥${bundle.target.minEffectiveFps} e2e_p95≤${bundle.target.maxEndToEndP95Ms}ms · sha ${bundle.appGitSha}`,
            ...bundle.rows.map(rowLine),
          ].join("\n\n")}
        </pre>
      ) : null}
      {status.kind === "saving" ? <p className="panel-copy">Saving…</p> : null}
      {status.kind === "ok" ? <p className="panel-copy ok">{status.message}</p> : null}
      {status.kind === "warn" ? <p className="panel-copy warn">{status.message}</p> : null}
      {status.kind === "error" ? <p className="panel-copy error">{status.message}</p> : null}
    </section>
  );
}
