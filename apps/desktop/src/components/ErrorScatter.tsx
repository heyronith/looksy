import type { PerTargetErrorSummary } from "../gaze/types";

type Props = {
  perTarget: PerTargetErrorSummary[];
};

/**
 * Intended fixation targets vs predicted points (numerical only — no video).
 */
export function ErrorScatter({ perTarget }: Props) {
  return (
    <svg
      className="error-scatter"
      viewBox="0 0 100 100"
      role="img"
      aria-label="Validation targets versus predicted gaze points"
    >
      <rect x="0" y="0" width="100" height="100" className="error-scatter-bg" />
      {perTarget.map((row) => (
        <g key={row.targetId}>
          <circle
            cx={row.target.x * 100}
            cy={row.target.y * 100}
            r="2.2"
            className="error-scatter-target"
          />
          {row.predictions.map((p, i) => (
            <circle
              key={`${row.targetId}-${i}`}
              cx={p.x * 100}
              cy={p.y * 100}
              r="1.1"
              className="error-scatter-pred"
            />
          ))}
          <line
            x1={row.target.x * 100}
            y1={row.target.y * 100}
            x2={row.meanPred.x * 100}
            y2={row.meanPred.y * 100}
            className="error-scatter-link"
          />
        </g>
      ))}
    </svg>
  );
}
