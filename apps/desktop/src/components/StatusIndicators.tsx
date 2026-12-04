import type { StatusSnapshot, SubsystemState } from "../lib/types";

const LABELS: Record<keyof StatusSnapshot, string> = {
  camera: "Camera",
  calibration: "Calibration",
  decoder: "AI decoder",
};

const STATE_TEXT: Record<SubsystemState, string> = {
  unavailable: "Not available yet",
  idle: "Idle",
  ready: "Ready",
  error: "Error",
};

type Props = {
  status: StatusSnapshot;
};

export function StatusIndicators({ status }: Props) {
  return (
    <ul className="status-list" aria-label="Subsystem status">
      {(Object.keys(LABELS) as Array<keyof StatusSnapshot>).map((key) => (
        <li key={key} className="status-item">
          <span className={`status-dot status-dot--${status[key]}`} aria-hidden="true" />
          <div>
            <div className="status-label">{LABELS[key]}</div>
            <div className="status-value">{STATE_TEXT[status[key]]}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
