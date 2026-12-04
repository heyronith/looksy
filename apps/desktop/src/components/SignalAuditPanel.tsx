import { useState } from "react";
import { exportSignalAuditToNativeFile } from "../gaze/saveDiagnosticsFile";
import type { SignalAuditBundle } from "../gaze/signalAuditTypes";

type Props = {
  audit: SignalAuditBundle;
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

export function SignalAuditPanel({ audit }: Props) {
  const [exportStatus, setExportStatus] = useState<ExportStatus>({
    kind: "idle",
  });

  async function onExport() {
    setExportStatus({ kind: "saving" });
    const result = await exportSignalAuditToNativeFile({ audit });
    if (result.status === "saved") {
      setExportStatus({
        kind: "ok",
        message: `Saved signal audit to ${result.path}`,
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
    <section className="diagnostics-panel" aria-labelledby="signal-audit-heading">
      <h3 id="signal-audit-heading" className="subheading">
        Gaze signal audit (Task 03.7)
      </h3>
      <p className="panel-copy">
        Controlled diagnostic — not a λ sweep. Source:{" "}
        <strong>{audit.dataSource}</strong> · recorded seed{" "}
        <strong>{audit.auditSeed}</strong> · collection gate{" "}
        {audit.collectionGate}. Camera freeze:{" "}
        {audit.protocol.cameraFreezeEnforced ? "yes" : "no"}. Median target
        mismatch:{" "}
        {audit.protocol.medianPositionMismatchPx == null
          ? "—"
          : `${audit.protocol.medianPositionMismatchPx.toFixed(1)} px`}
        .
      </p>

      <h4 className="diag-heading">Estimator comparison (held-out)</h4>
      <pre className="accuracy-report" aria-label="Estimator comparison">
        {[
          "id                              med_px  p90_px  |dx|  |dy|  bias_x  bias_y  base_med",
          ...audit.estimators.map(
            (e) =>
              `${e.id.padEnd(32)} ${fmt(e.heldOut.medianPx).padStart(6)}  ${fmt(e.heldOut.p90Px).padStart(6)}  ${fmt(e.heldOut.medianAbsDxPx).padStart(4)}  ${fmt(e.heldOut.medianAbsDyPx).padStart(4)}  ${fmt(e.heldOut.signedBiasDxPx).padStart(6)}  ${fmt(e.heldOut.signedBiasDyPx).padStart(6)}  ${fmt(e.baselineCenter.medianPx).padStart(7)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">H/V correlations (fit targets only)</h4>
      <pre className="accuracy-report" aria-label="Correlations">
        {[
          "channel             frame_x  frame_y  fix_x   fix_y",
          ...audit.correlations.map(
            (c) =>
              `${c.channel.padEnd(18)} ${fmt(c.frameVsTargetX, 2).padStart(7)}  ${fmt(c.frameVsTargetY, 2).padStart(7)}  ${fmt(c.fixationVsTargetX, 2).padStart(6)}  ${fmt(c.fixationVsTargetY, 2).padStart(6)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Rejection coverage</h4>
      <ul className="diag-list">
        {audit.rejectionCoverage.map((r) => (
          <li key={r.extractor}>
            {r.extractor}: accepted {r.acceptedCount} · rejected {r.rejectedCount}{" "}
            · rate {(r.acceptRate * 100).toFixed(0)}%
          </li>
        ))}
      </ul>

      <h4 className="diag-heading">Temporal drift (revisits)</h4>
      {audit.drift.length === 0 ? (
        <p className="fine-print">No revisit pairs available.</p>
      ) : (
        <ul className="diag-list">
          {audit.drift.map((d) => (
            <li key={d.revisitTargetId}>
              {d.locationKey}: gap {fmt(d.gapMs, 0)} ms · Δpred (
              {fmt(d.predDeltaPx?.x)}, {fmt(d.predDeltaPx?.y)}) px · {d.note}
            </li>
          ))}
        </ul>
      )}

      <h4 className="diag-heading">Landmark vs protocol hypotheses</h4>
      <ul className="diag-list">
        {audit.defectHypothesisNotes.map((n) => (
          <li key={n}>{n}</li>
        ))}
        {audit.weakAxisNotes.map((n) => (
          <li key={n}>{n}</li>
        ))}
        {audit.notes.slice(0, 6).map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>

      <div className="button-row">
        <button
          type="button"
          className="ghost-btn"
          onClick={() => void onExport()}
          disabled={exportStatus.kind === "saving"}
        >
          {exportStatus.kind === "saving" ? "Saving…" : "Export signal audit JSON"}
        </button>
      </div>
      {exportStatus.kind === "ok" ? (
        <p className="fine-print" role="status">
          {exportStatus.message}
        </p>
      ) : null}
      {exportStatus.kind === "warn" ? (
        <p className="warn-text" role="status">
          {exportStatus.message}
        </p>
      ) : null}
      {exportStatus.kind === "error" ? (
        <p className="error-text" role="alert">
          {exportStatus.message}
        </p>
      ) : null}
      {exportStatus.kind === "idle" || exportStatus.kind === "saving" ? (
        <p className="fine-print">
          Aggregate statistics only — no video, landmarks, or raw FaceFeatures.
        </p>
      ) : null}
    </section>
  );
}
