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
        {bundle.cameraFreezeEnforced ? "yes" : "no"}. No poly expansion / λ
        sweep.
      </p>

      <h4 className="diag-heading">Estimator comparison (held-out val-*)</h4>
      <pre className="accuracy-report" aria-label="Stable gaze estimators">
        {[
          "id                        med_px  p90_px  |dx|  |dy|  bias_x  bias_y",
          ...bundle.estimators.map(
            (e) =>
              `${e.id.padEnd(25)} ${fmt(e.heldOut.medianPx).padStart(6)}  ${fmt(e.heldOut.p90Px).padStart(6)}  ${fmt(e.heldOut.medianAbsDxPx).padStart(4)}  ${fmt(e.heldOut.medianAbsDyPx).padStart(4)}  ${fmt(e.heldOut.signedBiasDxPx).padStart(6)}  ${fmt(e.heldOut.signedBiasDyPx).padStart(6)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Block repeatability (early → late)</h4>
      <pre className="accuracy-report" aria-label="Block repeatability">
        {[
          "location     gap_ms  dpx_x  dpx_y  du     dv     d_head  d_lid",
          ...bundle.blockRepeatability.map((r) => {
            const head = r.headDelta
              ? Math.hypot(r.headDelta.yaw, r.headDelta.pitch, r.headDelta.roll)
              : null;
            return `${r.locationKey.padEnd(12)} ${fmt(r.gapMs, 0).padStart(6)}  ${fmt(r.predDeltaPx?.x).padStart(5)}  ${fmt(r.predDeltaPx?.y).padStart(5)}  ${fmt(r.featureDeltaUv?.u, 3).padStart(5)}  ${fmt(r.featureDeltaUv?.v, 3).padStart(5)}  ${fmt(head, 2).padStart(6)}  ${fmt(r.eyelidOpenDelta, 3).padStart(5)}`;
          }),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Drift covariates</h4>
      <pre className="accuracy-report" aria-label="Drift covariates">
        {[
          `pairs: ${bundle.driftCovariates.pairCount}`,
          `predΔ vs headΔ r: ${fmt(bundle.driftCovariates.predDeltaVsHeadDeltaCorr, 2)}`,
          `predΔ vs eyelidΔ r: ${fmt(bundle.driftCovariates.predDeltaVsEyelidDeltaCorr, 2)}`,
          `featΔ vs headΔ r: ${fmt(bundle.driftCovariates.featureDeltaVsHeadDeltaCorr, 2)}`,
          `featΔ vs eyelidΔ r: ${fmt(bundle.driftCovariates.featureDeltaVsEyelidDeltaCorr, 2)}`,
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
