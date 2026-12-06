import { useState } from "react";
import type { WebEyeTrackSpikeBundle } from "../gaze/webEyeTrackSpikeSession";
import { exportWebEyeTrackSpikeToNativeFile } from "../gaze/saveDiagnosticsFile";

type Props = { bundle: WebEyeTrackSpikeBundle };

type ExportStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "ok"; message: string }
  | { kind: "warn"; message: string }
  | { kind: "error"; message: string };

function fmt(n: number | null | undefined, digits = 2): string {
  return n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits);
}

export function WebEyeTrackSpikePanel({ bundle }: Props) {
  const [status, setStatus] = useState<ExportStatus>({ kind: "idle" });
  async function onExport() {
    setStatus({ kind: "saving" });
    const out = await exportWebEyeTrackSpikeToNativeFile({ bundle });
    if (out.status === "saved") {
      setStatus({ kind: "ok", message: `Saved WebEyeTrack spike to ${out.path}` });
    } else if (out.status === "cancelled") {
      setStatus({ kind: "warn", message: "Export cancelled — no file was written." });
    } else {
      setStatus({ kind: "error", message: out.message });
    }
  }

  const methods = [
    "wet_raw",
    "wet_kalman",
    "uv_affine_baseline",
    "wet_refit",
    "fused",
  ] as const;

  return (
    <section className="diagnostics-panel" aria-labelledby="wet-spike-heading">
      <h3 id="wet-spike-heading" className="subheading">
        WebEyeTrack spike (Task 04.2)
      </h3>
      <p className="panel-copy">
        Backend <strong>{bundle.tfjsBackend}</strong> · upstream{" "}
        <strong>{bundle.upstreamCommit.slice(0, 7)}</strong> · app SHA{" "}
        <strong>{bundle.appGitSha}</strong> · protocol{" "}
        <strong>{bundle.protocol.kind}</strong>
      </p>
      <pre className="accuracy-report" aria-label="Timing and counts">
        {`stepWithLandmarks ms median ${fmt(bundle.timing.medianStepMs)} · p90 ${fmt(bundle.timing.p90StepMs)} · session fps (incl. idle) ${fmt(bundle.timing.effectiveFps, 1)} · record-window fps ${fmt(bundle.timing.recordWindowFps, 1)}
engine ${bundle.engineConfigId ?? "—"} · MP ${bundle.engineConfig?.mediapipeInput ?? "—"}
reject counts: noFace ${bundle.counts.noFace} · closedEye ${bundle.counts.closedEye} · skippedDots ${bundle.counts.skippedDots} · busy ${bundle.counts.droppedBusy} · engineErrors ${bundle.counts.engineErrors} · calibAdapted ${bundle.counts.calibDotsAdapted}
lastError: ${bundle.lastErrorMessage ?? "—"}`}
      </pre>

      {bundle.passes.map((pass) => (
        <pre key={pass.pass} className="accuracy-report" aria-label={`Pass ${pass.pass}`}>
          {[
            `Pass ${pass.pass} · ${fmt(pass.minutesSinceCalibration, 2)} min since calib`,
            "method              med_deg  p90_deg  med_h  med_v  med_jitter",
            ...methods.map((m) => {
              const s = pass.summaryByMethod[m];
              return `${m.padEnd(19)} ${fmt(s.median).padStart(7)}  ${fmt(s.p90).padStart(7)}  ${fmt(s.medianH).padStart(5)}  ${fmt(s.medianV).padStart(5)}  ${fmt(s.medianJitter).padStart(10)}`;
            }),
          ].join("\n")}
        </pre>
      ))}

      <button type="button" className="btn" onClick={() => void onExport()}>
        Export aggregate JSON
      </button>
      {status.kind === "saving" ? <p className="panel-copy">Saving…</p> : null}
      {status.kind === "ok" ? <p className="panel-copy ok">{status.message}</p> : null}
      {status.kind === "warn" ? <p className="panel-copy warn">{status.message}</p> : null}
      {status.kind === "error" ? <p className="panel-copy error">{status.message}</p> : null}
    </section>
  );
}
