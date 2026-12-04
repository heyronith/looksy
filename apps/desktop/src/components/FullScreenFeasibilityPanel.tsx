import { useState } from "react";
import { exportFullScreenFeasibilityToNativeFile } from "../gaze/saveDiagnosticsFile";
import type { FullScreenFeasibilityBundle } from "../gaze/fullScreenFeasibilityTypes";

type Props = { bundle: FullScreenFeasibilityBundle };

type ExportStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "ok"; message: string }
  | { kind: "warn"; message: string }
  | { kind: "error"; message: string };

function fmt(n: number | null | undefined, digits = 1): string {
  return n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits);
}

export function FullScreenFeasibilityPanel({ bundle }: Props) {
  const [exportStatus, setExportStatus] = useState<ExportStatus>({
    kind: "idle",
  });
  const cov = bundle.trainPoseCoverage;

  async function onExport() {
    setExportStatus({ kind: "saving" });
    const result = await exportFullScreenFeasibilityToNativeFile({ bundle });
    if (result.status === "saved") {
      setExportStatus({
        kind: "ok",
        message: `Saved fullscreen feasibility to ${result.path}`,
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
      aria-labelledby="fullscreen-feasibility-heading"
    >
      <h3 id="fullscreen-feasibility-heading" className="subheading">
        Fullscreen gaze feasibility (Task 03.11)
      </h3>
      <p className="panel-copy">
        Pose convention <strong>{bundle.poseConventionVersion}</strong> · seed{" "}
        {bundle.experimentSeed} · display {fmt(bundle.physicalDisplay.widthMm, 0)}
        ×{fmt(bundle.physicalDisplay.heightMm, 0)} mm @{" "}
        {fmt(bundle.physicalDisplay.viewingDistanceMm, 0)} mm · angular{" "}
        {bundle.angularGeometry.quality} · DPR{" "}
        {fmt(bundle.frozenDisplay.devicePixelRatio, 2)}
      </p>

      <h4 className="diag-heading">Train pose coverage</h4>
      <pre className="accuracy-report" aria-label="Train pose coverage">
        {`sufficient ${cov.sufficient ? "Y" : "N"} · yawSpan ${fmt(cov.yawSpan)}° · pitchSpan ${fmt(cov.pitchSpan)}° · wellCond ${cov.design.wellConditioned ? "Y" : "N"}
poseVerify rejects ${bundle.poseVerifyRejectCount} · accepts ${bundle.poseVerifyAcceptedCount}${
          cov.unavailableReason ? `\n${cov.unavailableReason}` : ""
        }`}
      </pre>

      <h4 className="diag-heading">Estimators (val / head-test)</h4>
      <pre className="accuracy-report" aria-label="Fullscreen estimators">
        {[
          "id                       ok  val_px  val_deg  head_px  head_deg",
          ...bundle.estimators.map(
            (e) =>
              `${e.id.padEnd(24)} ${e.available ? "Y" : "N"}  ${fmt(e.heldOutUnits.medianPx).padStart(6)}  ${fmt(e.heldOutUnits.medianDeg, 2).padStart(7)}  ${fmt(e.headTestUnits.medianPx).padStart(7)}  ${fmt(e.headTestUnits.medianDeg, 2).padStart(8)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Iris jitter / drift</h4>
      <pre className="accuracy-report" aria-label="Jitter drift">
        {[
          "target            n  span10  u_rms  v_rms  earlyLate  uv_pred_rms",
          ...bundle.jitterDrift.map(
            (j) =>
              `${j.targetId.padEnd(16)} ${String(j.sampleCount).padStart(2)}  ${j.spanCovers10s ? "Y" : "N"}      ${fmt(j.irisURms, 3).padStart(5)}  ${fmt(j.irisVRms, 3).padStart(5)}  ${fmt(j.irisUvEarlyLateDrift, 3).padStart(9)}  ${fmt(j.predRmsPxByEstimator.std_affine_pose_train).padStart(11)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Signal gain (neutral pairs)</h4>
      <pre className="accuracy-report" aria-label="Signal gain">
        {[
          "axis         pairs  target_deg  gain/deg",
          ...bundle.signalGain.map(
            (g) =>
              `${g.axis.padEnd(12)} ${String(g.pairCount).padStart(5)}  ${fmt(g.targetAngleDeg, 2).padStart(10)}  ${fmt(g.gainPerDeg, 4).padStart(8)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Repeatability (per estimator, ray angles)</h4>
      <pre className="accuracy-report" aria-label="Repeatability">
        {[
          "estimator                 locs  med_px  p90_px  med_deg  p90_deg  keys",
          ...bundle.repeatabilitySummaries.map(
            (s) =>
              `${s.estimatorId.padEnd(24)} ${String(s.validLocationCount).padStart(4)}  ${fmt(s.medianPredDeltaMagPx).padStart(6)}  ${fmt(s.p90PredDeltaMagPx).padStart(6)}  ${fmt(s.medianPredDeltaDeg, 2).padStart(7)}  ${fmt(s.p90PredDeltaDeg, 2).padStart(7)}  ${fmt(s.medianPredDeltaKeys, 2).padStart(4)}`,
          ),
        ].join("\n")}
      </pre>

      <h4 className="diag-heading">Matched pose shifts (ray angles)</h4>
      <pre className="accuracy-report" aria-label="Matched pose shifts">
        {[
          "estimator                 pairs  med_px  med_deg  p90_deg  frac>within",
          ...bundle.matchedPoseShiftSummaries.map(
            (s) =>
              `${s.estimatorId.padEnd(24)} ${String(s.pairCount).padStart(5)}  ${fmt(s.medianPredDeltaMagPx).padStart(6)}  ${fmt(s.medianPredDeltaDeg, 2).padStart(7)}  ${fmt(s.p90PredDeltaDeg, 2).padStart(7)}  ${fmt(s.fractionShiftExceedsWithinVisit, 2).padStart(11)}`,
          ),
        ].join("\n")}
      </pre>

      {bundle.defectHypothesisNotes.length ? (
        <>
          <h4 className="diag-heading">Notes</h4>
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
