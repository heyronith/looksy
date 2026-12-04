import { useState } from "react";
import { ErrorScatter } from "./ErrorScatter";
import { formatFeatureAblation } from "../gaze/featureAblation";
import { formatFitConfig } from "../gaze/fitConfig";
import { formatModelCompare } from "../gaze/modelCompare";
import { formatPerTargetSummaries } from "../gaze/perTargetDiagnostics";
import { exportDiagnosticsToNativeFile } from "../gaze/saveDiagnosticsFile";
import type { AccuracyReport, DiagnosticBundle } from "../gaze/types";

type Props = {
  diagnostics: DiagnosticBundle;
  accuracy: AccuracyReport | null;
};

type ExportStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "ok"; message: string }
  | { kind: "warn"; message: string }
  | { kind: "error"; message: string };

export function DiagnosticsPanel({ diagnostics, accuracy }: Props) {
  const [exportStatus, setExportStatus] = useState<ExportStatus>({
    kind: "idle",
  });

  async function onExport() {
    setExportStatus({ kind: "saving" });
    const result = await exportDiagnosticsToNativeFile({
      diagnostics,
      accuracy,
    });
    if (result.status === "saved") {
      setExportStatus({
        kind: "ok",
        message: `Saved aggregate diagnostics to ${result.path}`,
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

  const bestAlt = diagnostics.geometryHypotheses
    .filter((h) => h.id !== "identity" && h.deltaMedianPx != null)
    .sort((a, b) => (a.deltaMedianPx ?? 0) - (b.deltaMedianPx ?? 0))[0];

  return (
    <section className="diagnostics-panel" aria-labelledby="diagnostics-heading">
      <h3 id="diagnostics-heading" className="subheading">
        Accuracy diagnostics (Task 03.5)
      </h3>
      <p className="panel-copy">
        Held-out residual analysis to explain large calibration error. Source:{" "}
        <strong>{diagnostics.dataSource}</strong>. Primary fit:{" "}
        <strong>{formatFitConfig(diagnostics.fitConfig)}</strong>. Synthetic
        fixture wins are not real-webcam claims.
      </p>

      <h4 className="diag-heading">Target vs prediction scatter</h4>
      <p className="fine-print">
        Rings = intended fixations · dots = predictions · lines = mean bias
      </p>
      <ErrorScatter perTarget={diagnostics.perTarget} />

      <h4 className="diag-heading">Per-target errors</h4>
      <pre className="accuracy-report" aria-label="Per-target error table">
        {formatPerTargetSummaries(diagnostics.perTarget)}
      </pre>

      <h4 className="diag-heading">Geometry / feature hypotheses</h4>
      <ul className="diag-list">
        {diagnostics.geometryHypotheses.map((h) => (
          <li key={h.id}>
            <strong>{h.label}</strong>: med{" "}
            {h.medianErrorPx == null ? "—" : `${h.medianErrorPx.toFixed(1)} px`}
            {h.deltaMedianPx != null && h.id !== "identity"
              ? ` (Δ ${h.deltaMedianPx >= 0 ? "+" : ""}${h.deltaMedianPx.toFixed(1)} px)`
              : null}
            <span className="fine-print"> — {h.note}</span>
          </li>
        ))}
      </ul>
      {bestAlt && (bestAlt.deltaMedianPx ?? 0) < -5 ? (
        <p className="warn-text" role="status">
          Best alternate hypothesis: {bestAlt.label} (Δ{" "}
          {bestAlt.deltaMedianPx!.toFixed(1)} px). Investigate before trusting the
          fitted mapping.
        </p>
      ) : (
        <p className="fine-print">
          No simple inversion/mirror/eye-swap hypothesis beat identity by more than
          5 px on this held-out set.
        </p>
      )}

      <h4 className="diag-heading">Model comparison (fit-target CV selection)</h4>
      <p className="fine-print">
        Ranked by leave-one-fit-target-out CV only. Incomplete candidates are
        ineligible. Held-out column is exploratory — not used for selection. Apply
        an eligible candidate via the fit selector, then re-validate on a fresh Run B
        trial.
      </p>
      {diagnostics.selectedCandidate ? (
        <p className="fine-print">
          Best eligible CV candidate:{" "}
          <strong>{diagnostics.selectedCandidate.id}</strong> (cv{" "}
          {diagnostics.selectedCandidate.cvMedianPx.toFixed(1)} px · folds{" "}
          {diagnostics.selectedCandidate.foldsSucceeded}/
          {diagnostics.selectedCandidate.foldsAttempted} ·{" "}
          {diagnostics.selectedCandidate.featureSubset})
        </p>
      ) : (
        <p className="fine-print">No eligible CV candidate on this split.</p>
      )}
      <pre className="accuracy-report" aria-label="Model comparison table">
        {formatModelCompare(diagnostics.modelCompare)}
      </pre>

      <h4 className="diag-heading">Feature ablation (iris / head / combined)</h4>
      <p className="fine-print">
        CV = leave-one-target-out on fit targets only. Held-out column is the
        separate final validation set (not used for selection).
      </p>
      <pre className="accuracy-report" aria-label="Feature ablation table">
        {formatFeatureAblation(diagnostics.featureAblation)}
      </pre>
      {diagnostics.targetGroupedCv ? (
        <p className="fine-print">
          Primary-config target-grouped CV: folds{" "}
          {diagnostics.targetGroupedCv.foldsSucceeded}/
          {diagnostics.targetGroupedCv.foldsAttempted} (coverage{" "}
          {(diagnostics.targetGroupedCv.foldCoverage * 100).toFixed(0)}%) · med{" "}
          {diagnostics.targetGroupedCv.medianPx?.toFixed(1) ?? "—"} px · p90{" "}
          {diagnostics.targetGroupedCv.p90Px?.toFixed(1) ?? "—"} px
        </p>
      ) : null}

      {diagnostics.smoothing ? (
        <>
          <h4 className="diag-heading">Temporal smoothing probe</h4>
          <p className="fine-print">
            Window {diagnostics.smoothing.windowMs} ms · theoretical filter lag ≈{" "}
            {diagnostics.smoothing.theoreticalLagMs.toFixed(0)} ms · raw median{" "}
            {diagnostics.smoothing.rawMedianPx?.toFixed(1) ?? "—"} px → smoothed{" "}
            {diagnostics.smoothing.smoothedMedianPx?.toFixed(1) ?? "—"} px
          </p>
          <p className="fine-print">{diagnostics.smoothing.note}</p>
        </>
      ) : null}

      <ul className="diag-list">
        {diagnostics.notes.map((n) => (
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
          {exportStatus.kind === "saving"
            ? "Saving…"
            : "Export diagnostics JSON"}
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
          Opens a native Save dialog. Aggregate statistics only — no video,
          landmarks, or sample-level predictions. Success shows only after the
          file is written.
        </p>
      ) : null}
    </section>
  );
}
