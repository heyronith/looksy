import { useState } from "react";
import { exportHeadPoseToNativeFile } from "../gaze/saveDiagnosticsFile";
import type { HeadPoseBundle } from "../gaze/headPoseTypes";

type Props = { bundle: HeadPoseBundle };

type ExportStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "ok"; message: string }
  | { kind: "warn"; message: string }
  | { kind: "error"; message: string };

function fmt(n: number | null | undefined, digits = 1): string {
  return n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits);
}

export function HeadPosePanel({ bundle }: Props) {
  const [exportStatus, setExportStatus] = useState<ExportStatus>({
    kind: "idle",
  });

  async function onExport() {
    setExportStatus({ kind: "saving" });
    const result = await exportHeadPoseToNativeFile({ bundle });
    if (result.status === "saved") {
      setExportStatus({
        kind: "ok",
        message: `Saved head-pose experiment to ${result.path}`,
      });
      return;
    }
    if (result.status === "cancelled") {
      setExportStatus({
        kind: "warn",
        message: "Export cancelled — no file was written.",
      });
      return;
    }
    setExportStatus({ kind: "error", message: result.message });
  }

  return (
    <section className="diagnostics-panel" aria-labelledby="head-pose-heading">
      <h3 id="head-pose-heading" className="subheading">
        Head-pose compensation (Task 03.9)
      </h3>
      <p className="panel-copy">
        Control = standardized affine; candidate adds yaw+pitch. Seed{" "}
        <strong>{bundle.experimentSeed}</strong> · camera freeze:{" "}
        {bundle.cameraFreezeEnforced ? "yes" : "no"}. No λ sweep / no adaptive
        val correction.
      </p>

      <h4 className="diag-heading">Held-out val-* comparison</h4>
      <pre className="accuracy-report" aria-label="Head-pose estimators">
        {[
          "id                       ok  med_px  p90  bias_y",
          ...bundle.estimators.map(
            (e) =>
              `${e.id.padEnd(24)} ${e.available ? "Y" : "N"}  ${fmt(e.heldOut.medianPx).padStart(6)}  ${fmt(e.heldOut.p90Px).padStart(4)}  ${fmt(e.heldOutSignedBiasDyPx).padStart(6)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Repeatability (neutral train → repeat)</h4>
      <pre className="accuracy-report" aria-label="Repeatability">
        {[
          "estimator                ok  n  med_dpx  late_err",
          ...bundle.repeatabilitySummaries.map(
            (s) =>
              `${s.estimatorId.padEnd(24)} ${s.available ? "Y" : "N"}  ${String(s.validLocationCount).padStart(1)}  ${fmt(s.medianPredDeltaMagPx).padStart(7)}  ${fmt(s.medianLateAbsErrorPx).padStart(8)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Head-pose sensitivity</h4>
      <pre className="accuracy-report" aria-label="Sensitivity">
        {[
          "estimator                head_med  neut_med  Δ  dy~pitch  dx~yaw",
          ...bundle.headPoseSensitivity.map(
            (s) =>
              `${s.estimatorId.padEnd(24)} ${fmt(s.headTestMedianPx).padStart(8)}  ${fmt(s.neutralRepeatMedianPx).padStart(8)}  ${fmt(s.headMinusNeutralMedianPx).padStart(4)}  ${fmt(s.signedDyVsPitchCorr, 2).padStart(8)}  ${fmt(s.signedDxVsYawCorr, 2).padStart(6)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Protocol</h4>
      <pre className="accuracy-report" aria-label="Protocol">
        {`accepted ${bundle.protocol.totalAccepted} · rejected ${bundle.protocol.totalRejected} · mismatch ${fmt(bundle.protocol.medianPositionMismatchPx)} px`}
      </pre>

      {bundle.defectHypothesisNotes.length ? (
        <>
          <h4 className="diag-heading">Defect hypotheses</h4>
          <ul className="diag-list">
            {bundle.defectHypothesisNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      ) : null}

      <button type="button" className="btn" onClick={() => void onExport()}>
        Export aggregate JSON
      </button>
      {exportStatus.kind === "saving" ? (
        <p className="panel-copy">Saving…</p>
      ) : null}
      {exportStatus.kind === "ok" ? (
        <p className="panel-copy ok">{exportStatus.message}</p>
      ) : null}
      {exportStatus.kind === "warn" ? (
        <p className="panel-copy warn">{exportStatus.message}</p>
      ) : null}
      {exportStatus.kind === "error" ? (
        <p className="panel-copy error">{exportStatus.message}</p>
      ) : null}
    </section>
  );
}
