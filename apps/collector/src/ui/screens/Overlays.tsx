import type { RefObject } from "react";
import { formatPauseReason } from "../../capture/facePausePolicy";
import { useMetersUi } from "../useMetersUi";
import type { MetersRef } from "../types";
import { PositionOverlay } from "./PositionOverlay";

/** Hz chip always; delegate + stage timings only when `?debug=1` (06.0f). */
export function MeterHud(props: { metersRef: MetersRef; debug?: boolean }) {
  const meters = useMetersUi(props.metersRef);
  const liveHz = meters?.liveHz ?? null;
  const belowHz = meters?.belowTargetHz ?? false;
  const debug = Boolean(props.debug);
  return (
    <>
      {liveHz != null ? (
        <span className={belowHz ? "hz hz-bad" : "hz"}>
          {liveHz.toFixed(0)} Hz{belowHz ? " (<27)" : ""}
        </span>
      ) : null}
      {debug && meters?.mediapipeDelegate ? (
        <span className="hz" data-testid="mp-delegate">
          {meters.mediapipeDelegate}
        </span>
      ) : null}
      {debug && meters?.stageTimings ? (
        <div className="timing-overlay" data-testid="stage-timings">
          <div>
            q {meters.queueDepth}/{meters.maxQueueDepth}
            {meters.backpressureEvents > 0
              ? ` · bp ${meters.backpressureEvents}`
              : ""}
          </div>
          {(["draw", "detect", "crop", "encode", "store"] as const).map((k) => {
            const s = meters.stageTimings?.[k];
            return (
              <div key={k}>
                {k} {s?.medianMs?.toFixed(1) ?? "—"}/{s?.p90Ms?.toFixed(1) ?? "—"} ms
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

export function RestOverlay(props: {
  left: number;
  canSkip: boolean;
  onContinue: () => void;
}) {
  return (
    <div className="overlay" role="dialog" aria-label="Rest" data-testid="rest-overlay">
      <h1 className="brand">Looksy</h1>
      <p>Look away and blink</p>
      <p style={{ fontSize: 48, margin: 0 }} data-testid="rest-left">
        {props.left}
      </p>
      {props.canSkip ? (
        <button
          className="btn"
          data-primary
          type="button"
          data-testid="rest-continue"
          onClick={props.onContinue}
        >
          Continue
        </button>
      ) : null}
    </div>
  );
}

export function FullscreenOverlay(props: { onReturn: () => void }) {
  return (
    <div
      className="overlay"
      role="alertdialog"
      aria-label="Return to fullscreen"
      data-testid="fullscreen-overlay"
    >
      <h1 className="brand">Looksy</h1>
      <p>Fullscreen is required for this part. Your progress is paused.</p>
      <button
        className="btn"
        data-primary
        type="button"
        data-testid="fullscreen-return"
        onClick={props.onReturn}
      >
        Return to fullscreen
      </button>
    </div>
  );
}

export function ZipProgressBar(props: { progress: number; label?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, props.progress)) * 100);
  return (
    <div className="zip-progress" data-testid="zip-progress" data-progress={props.progress}>
      <div className="zip-progress-label">
        {props.label ?? "Building your file…"} {pct}%
      </div>
      <div
        className="zip-progress-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function FinishingOverlay(props: { progress: number }) {
  return (
    <div className="overlay" data-testid="finishing-overlay">
      <h1 className="brand">Looksy</h1>
      <p>Saving your session — keep this tab open.</p>
      <ZipProgressBar progress={props.progress} />
    </div>
  );
}

export function PauseOverlay(props: {
  metersRef: MetersRef;
  videoRef: RefObject<HTMLVideoElement | null>;
  onContinueFromHere: () => void;
}) {
  const m = useMetersUi(props.metersRef);
  const reason = formatPauseReason(
    m?.pauseReason ?? null,
    m?.distanceBaselineMm ?? null,
    m?.distanceMm ?? null,
  );
  const progress = Math.max(0, Math.min(1, m?.pauseResumeProgress ?? 0));
  const pct = Math.round(progress * 100);
  const hint =
    progress > 0
      ? `Hold steady to resume… ${pct}%`
      : m?.pauseReason === "face_lost"
        ? "Look back at the camera to resume"
        : "Move back near your starting distance to resume";

  return (
    <div
      className="overlay overlay-pause"
      role="alertdialog"
      aria-label="Capture paused"
      data-testid="pause-overlay"
    >
      <PositionOverlay metersRef={props.metersRef} videoRef={props.videoRef} />
      <p className="pause-reason" data-testid="pause-reason">
        {reason}
      </p>
      <div
        className="zip-progress"
        data-testid="pause-resume-progress"
        data-progress={progress}
      >
        <div className="zip-progress-label">{hint}</div>
        <div
          className="zip-progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>
      {m?.canRebaseline ? (
        <button
          className="btn"
          data-primary
          type="button"
          data-testid="continue-from-here"
          onClick={props.onContinueFromHere}
        >
          Continue from here
        </button>
      ) : null}
    </div>
  );
}
