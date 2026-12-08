import type { SessionJson } from "../../storage/sessionStore";
import { useScreenEntry } from "../acceptance";
import { ZipProgressBar } from "./Overlays";

export function DoneScreen(props: {
  zipSize: number | null;
  zipReady: boolean;
  zipProgress: number;
  stats: SessionJson | null;
  onDownload: () => void;
  onDownloadSessionJson: () => void;
  onDelete: () => void;
}) {
  useScreenEntry("done");
  const mb =
    props.zipSize != null ? (props.zipSize / (1024 * 1024)).toFixed(2) : "—";
  const s = props.stats;
  const fmt = (n: number | null | undefined, digits = 1) =>
    n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits);
  const fmtBytes = (n: number | null | undefined) => {
    if (n == null || !Number.isFinite(n)) return "—";
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)} MB`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)} KB`;
    return `${n} B`;
  };
  return (
    <div className="screen">
      <h1 className="brand">Looksy</h1>
      {!props.zipReady ? (
        <ZipProgressBar progress={props.zipProgress} label="Building your file…" />
      ) : null}
      <button
        className="btn"
        data-primary
        type="button"
        disabled={!props.zipReady}
        onClick={props.onDownload}
        style={{ fontSize: 22, padding: "16px 28px" }}
      >
        Download your data ({mb} MB)
      </button>
      <button
        className="btn btn-ghost"
        type="button"
        disabled={!s}
        onClick={props.onDownloadSessionJson}
        data-testid="download-session-json"
      >
        Download session.json only
      </button>
      {s ? (
        <div
          className="card"
          data-testid="session-stats"
          style={{
            fontFamily: "var(--mono)",
            fontSize: 12,
            lineHeight: 1.55,
            textAlign: "left",
          }}
        >
          <strong style={{ fontFamily: "var(--sans)", fontSize: 14 }}>
            Session stats
          </strong>
          <div>median Hz {fmt(s.medianFrameHz, 2)} · p10 {fmt(s.p10FrameHz, 2)}</div>
          <div>
            store {fmt(s.storeMedianMs)}/{fmt(s.storeP90Ms)} ms (med/p90)
          </div>
          <div>
            queue max {s.maxQueueDepth ?? "—"} · backpressure{" "}
            {s.backpressureEvents ?? 0}
          </div>
          <div>
            frames {s.frameCount} · crops {s.cropCount ?? s.frameCount * 3} ·
            missing {s.framesWithCropsMissing ?? 0}
          </div>
          <div>
            pack {fmtBytes(s.packBytes)} · ZIP {fmtBytes(s.zipBytes)} · heap{" "}
            {fmtBytes(s.peakJsHeapBytes)}
          </div>
          <div>ZIP build {fmt(s.zipBuildMs, 0)} ms</div>
        </div>
      ) : null}
      <div className="card">
        <ol>
          <li>Download</li>
          <li>Upload to the shared Google Drive folder</li>
          <li>Done</li>
        </ol>
      </div>
      <button className="btn btn-danger" type="button" onClick={props.onDelete}>
        Delete my data from this browser
      </button>
    </div>
  );
}
