import { useState } from "react";
import { ErrorScatter } from "./ErrorScatter";
import {
  buildDiagnosticExport,
  diagnosticExportJson,
} from "../gaze/diagnosticExport";
import { formatFitConfig } from "../gaze/fitConfig";
import { formatModelCompare } from "../gaze/modelCompare";
import { formatPerTargetSummaries } from "../gaze/perTargetDiagnostics";
import type { AccuracyReport, DiagnosticBundle } from "../gaze/types";

type Props = {
  diagnostics: DiagnosticBundle;
  accuracy: AccuracyReport | null;
};

export function DiagnosticsPanel({ diagnostics, accuracy }: Props) {
  const [exportNote, setExportNote] = useState<string | null>(null);

  function onExport() {
    const payload = buildDiagnosticExport({
      diagnostics,
      accuracy,
    });
    const text = diagnosticExportJson(payload);
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `looksy-calibration-diagnostics-${payload.exported_at_ms}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExportNote(
      "Exported aggregate statistics only (no video, landmarks, or sample predictions).",
    );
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

      <h4 className="diag-heading">Model comparison (exploratory on this split)</h4>
      <p className="fine-print">
        Use these scores to pick a Run B candidate only. Do not treat the Run A
        selection score as an independent generalization result — re-validate on a
        fresh trial with the selector above.
      </p>
      <pre className="accuracy-report" aria-label="Model comparison table">
        {formatModelCompare(diagnostics.modelCompare)}
      </pre>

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
        <button type="button" className="ghost-btn" onClick={onExport}>
          Export diagnostics JSON
        </button>
      </div>
      {exportNote ? (
        <p className="fine-print" role="status">
          {exportNote}
        </p>
      ) : (
        <p className="fine-print">
          Opt-in export is aggregate statistics only — no video, landmarks, or
          sample-level predictions (scatter points stay in-memory for the UI).
        </p>
      )}
    </section>
  );
}
