import type { FaceFeaturesV1 } from "../tracking/types";
import type { CalibrationModelV1, GazeEstimate, Point2 } from "../gaze/types";

type Props = {
  estimate: GazeEstimate | null;
  model: CalibrationModelV1 | null;
  /** Raw iris centers in calibration-plane space are not available; show image-normalized iris as chips. */
  features: FaceFeaturesV1 | null;
  /** Optional keyboard-plane point for dual marker. */
  keyboardPoint: Point2 | null;
};

/**
 * Diagnostic canvas: predicted calibration-plane gaze vs raw iris readouts.
 * Does not claim key-level typing accuracy.
 */
export function GazePreview({ estimate, model, features, keyboardPoint }: Props) {
  const cal = estimate?.valid ? estimate.calibration : null;
  const quality = model?.quality ?? "untested";

  return (
    <div className="gaze-preview" aria-label="Gaze calibration preview">
      <div className="gaze-preview-plane" role="img" aria-label="Calibration plane with gaze marker">
        {cal ? (
          <span
            className="gaze-marker gaze-marker--estimate"
            style={{ left: `${cal.x * 100}%`, top: `${cal.y * 100}%` }}
            title="Predicted screen gaze (calibration plane)"
          />
        ) : null}
        {keyboardPoint ? (
          <span
            className="gaze-marker gaze-marker--keyboard"
            style={{
              left: `${Math.min(1.05, Math.max(-0.05, keyboardPoint.x)) * 100}%`,
              top: `${Math.min(1.05, Math.max(-0.05, keyboardPoint.y)) * 100}%`,
            }}
            title="Keyboard-plane mapping (may leave the plane)"
          />
        ) : null}
        <div className="gaze-preview-caption">
          Lavender = predicted gaze · Outline = keyboard-plane map
        </div>
      </div>

      <dl className="meta-list gaze-preview-meta">
        <div>
          <dt>Model quality</dt>
          <dd>{quality.replace("_", " ")}</dd>
        </div>
        <div>
          <dt>Heuristic score</dt>
          <dd>
            {estimate ? estimate.heuristicQuality.toFixed(2) : "—"}
            <span className="fine-print"> (not calibrated probability)</span>
          </dd>
        </div>
        <div>
          <dt>Raw left iris</dt>
          <dd>
            {features?.left_iris?.[0]
              ? `${features.left_iris[0].x.toFixed(3)}, ${features.left_iris[0].y.toFixed(3)}`
              : "—"}
          </dd>
        </div>
        <div>
          <dt>Raw right iris</dt>
          <dd>
            {features?.right_iris?.[0]
              ? `${features.right_iris[0].x.toFixed(3)}, ${features.right_iris[0].y.toFixed(3)}`
              : "—"}
          </dd>
        </div>
        <div>
          <dt>Estimate</dt>
          <dd>
            {estimate?.valid
              ? `${estimate.calibration.x.toFixed(3)}, ${estimate.calibration.y.toFixed(3)}`
              : estimate?.reason ?? "—"}
          </dd>
        </div>
      </dl>
      {model && (model.quality === "insufficient" || model.quality === "marginal") ? (
        <p className="warn-text" role="status">
          Calibration quality is {model.quality.replace("_", " ")}. Do not treat the
          cursor demo as evidence of usable gaze typing.
        </p>
      ) : null}
    </div>
  );
}
