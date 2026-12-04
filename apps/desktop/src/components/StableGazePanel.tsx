import { useState } from "react";
import { exportStableGazeToNativeFile } from "../gaze/saveDiagnosticsFile";
import type { StableGazeBundle } from "../gaze/stableGazeTypes";

type Props = {
  bundle: StableGazeBundle;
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

export function StableGazePanel({ bundle }: Props) {
  const [exportStatus, setExportStatus] = useState<ExportStatus>({
    kind: "idle",
  });

  async function onExport() {
    setExportStatus({ kind: "saving" });
    const result = await exportStableGazeToNativeFile({ bundle });
    if (result.status === "saved") {
      setExportStatus({
        kind: "ok",
        message: `Saved stable-gaze experiment to ${result.path}`,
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
    <section
      className="diagnostics-panel"
      aria-labelledby="stable-gaze-heading"
    >
      <h3 id="stable-gaze-heading" className="subheading">
        Stable gaze estimator (Task 03.8)
      </h3>
      <p className="panel-copy">
        Focused experiment — legacy control vs eye-width UV + train-only
        standardization; independent-axis vs minimal affine. Source:{" "}
        <strong>{bundle.dataSource}</strong> · seed{" "}
        <strong>{bundle.experimentSeed}</strong> · camera freeze:{" "}
        {bundle.cameraFreezeEnforced ? "yes" : "no"} · key width:{" "}
        {bundle.meanKeyWidthPx == null
          ? "—"
          : `${bundle.meanKeyWidthPx.toFixed(1)} px`}
        . No poly expansion / λ sweep.
      </p>
      <p className="fine-print">{bundle.midRevisitNote}</p>

      <h4 className="diag-heading">Estimator comparison (held-out val-*)</h4>
      <pre className="accuracy-report" aria-label="Stable gaze estimators">
        {[
          "id                        ok  med_px  p90_px  |dx|  |dy|",
          ...bundle.estimators.map(
            (e) =>
              `${e.id.padEnd(25)} ${e.available ? "Y" : "N"}  ${fmt(e.heldOut.medianPx).padStart(6)}  ${fmt(e.heldOut.p90Px).padStart(6)}  ${fmt(e.heldOut.medianAbsDxPx).padStart(4)}  ${fmt(e.heldOut.medianAbsDyPx).padStart(4)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">
        Early→late repeatability (per estimator, shared obs)
      </h4>
      <pre className="accuracy-report" aria-label="Repeatability summaries">
        {[
          "estimator                 ok  n_ok  med_dpx  p90_dpx  late_err",
          ...bundle.repeatabilitySummaries.map(
            (s) =>
              `${s.estimatorId.padEnd(25)} ${s.available ? "Y" : "N"}  ${String(s.validLocationCount).padStart(4)}  ${fmt(s.medianPredDeltaMagPx).padStart(7)}  ${fmt(s.p90PredDeltaMagPx).padStart(7)}  ${fmt(s.medianLateAbsErrorPx).padStart(8)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Protocol (Task 03.7 evidence)</h4>
      <pre className="accuracy-report" aria-label="Protocol summary">
        {[
          `accepted ${bundle.protocol.totalAccepted} · rejected ${bundle.protocol.totalRejected}`,
          `median target mismatch ${fmt(bundle.protocol.medianPositionMismatchPx)} px`,
          `missing measurements ${bundle.protocol.points.filter((p) => p.measurementStatus === "missing").length}`,
          ...bundle.rejectionCoverage.map(
            (c) =>
              `${c.extractor}: accept ${c.acceptedCount}/${c.acceptedCount + c.rejectedCount} (${(c.acceptRate * 100).toFixed(0)}%)`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Drift covariates (exploratory)</h4>
      <pre className="accuracy-report" aria-label="Drift covariates">
        {[
          `locations: ${bundle.driftCovariates.locationPairCount} · predΔ model: ${bundle.driftCovariates.predDeltaEstimatorId ?? "—"}`,
          `predΔ vs headΔ r=${fmt(bundle.driftCovariates.predDeltaVsHeadDeltaCorr, 2)} (n=${bundle.driftCovariates.predDeltaVsHeadPairCount})`,
          `predΔ vs eyelidΔ r=${fmt(bundle.driftCovariates.predDeltaVsEyelidDeltaCorr, 2)} (n=${bundle.driftCovariates.predDeltaVsEyelidPairCount})`,
          `predΔy vs pitch r=${fmt(bundle.driftCovariates.predDeltaYVsHeadPitchCorr, 2)} (n=${bundle.driftCovariates.predDeltaYVsHeadPitchPairCount})`,
          `predΔy vs eyelid r=${fmt(bundle.driftCovariates.predDeltaYVsEyelidDeltaCorr, 2)} (n=${bundle.driftCovariates.predDeltaYVsEyelidPairCount})`,
          ...bundle.driftCovariates.notes.map((n) => `· ${n}`),
        ].join("\n")}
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
