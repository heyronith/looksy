import { useEffect, useEffectEvent, useRef, useState } from "react";
import { GazePreview } from "./GazePreview";
import {
  CalibrationSession,
  type SessionSnapshot,
} from "../gaze/calibrationSession";
import { estimateGaze } from "../gaze/gazeEstimator";
import {
  assessDisplayPolicy,
  boundsFromDomRect,
} from "../gaze/screenMapping";
import {
  clearCalibrationLocally,
  loadCalibrationLocally,
  saveCalibrationLocally,
} from "../gaze/storage";
import { formatAccuracySummary } from "../gaze/evaluateCalibration";
import type { CalibrationModelV1, PlaneBounds } from "../gaze/types";
import type { FaceFeaturesV1, TrackingMetrics, TrackingState } from "../tracking/types";

type Props = {
  features: FaceFeaturesV1 | null;
  trackingState: TrackingState;
  metrics: TrackingMetrics;
  keyboardPlaneEl: HTMLElement | null;
  onModelChange?: (model: CalibrationModelV1 | null) => void;
};

const emptySession: SessionSnapshot = {
  phase: "idle",
  targets: [],
  index: 0,
  current: null,
  collected: 0,
  needed: 8,
  rejectedForPoint: 0,
  message: null,
  model: null,
  report: null,
  progress: 0,
};

export function CalibrationPanel({
  features,
  trackingState,
  metrics,
  keyboardPlaneEl,
  onModelChange,
}: Props) {
  const planeRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef(new CalibrationSession({ samplesPerPoint: 8 }));
  const [session, setSession] = useState<SessionSnapshot>(emptySession);
  const [model, setModel] = useState<CalibrationModelV1 | null>(
    () => loadCalibrationLocally()?.model ?? null,
  );
  const [includeExtras, setIncludeExtras] = useState(false);
  const [displayNote] = useState<string | null>(() => {
    const policy = assessDisplayPolicy();
    return policy.supported ? null : policy.reason;
  });
  const [saveNote, setSaveNote] = useState<string | null>(() => {
    const stored = loadCalibrationLocally();
    return stored?.model
      ? `Loaded local calibration (${stored.model.quality}).`
      : null;
  });
  const [calibrationPlane, setCalibrationPlane] = useState<PlaneBounds | null>(
    null,
  );
  const [keyboardPlane, setKeyboardPlane] = useState<PlaneBounds | null>(null);

  const notifyModel = useEffectEvent((m: CalibrationModelV1 | null) => {
    onModelChange?.(m);
  });

  useEffect(() => {
    notifyModel(model);
  }, [model]);

  useEffect(() => {
    const el = planeRef.current;
    if (!el) return;
    const update = () => {
      const bounds = boundsFromDomRect(el.getBoundingClientRect());
      setCalibrationPlane(bounds);
      sessionRef.current.setPlane(bounds);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!keyboardPlaneEl) return;
    const update = () => {
      setKeyboardPlane(boundsFromDomRect(keyboardPlaneEl.getBoundingClientRect()));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(keyboardPlaneEl);
    return () => ro.disconnect();
  }, [keyboardPlaneEl]);

  const ingestFrame = useEffectEvent((frame: FaceFeaturesV1 | null) => {
    if (sessionRef.current.getSnapshot().phase !== "point_collecting") return;
    const next = sessionRef.current.ingestFeatures(frame);
    setSession(next);
    if (next.phase === "complete" && next.model) {
      setModel(next.model);
      setSaveNote(null);
    }
  });

  useEffect(() => {
    ingestFrame(features);
  }, [features]);

  const trackingLive =
    trackingState === "tracking" || trackingState === "no_face";

  const mappedKeyboardPlane = keyboardPlaneEl ? keyboardPlane : null;

  const estimate = estimateGaze({
    features,
    model,
    calibrationPlane,
    keyboardPlane: mappedKeyboardPlane,
  });

  function refreshSession() {
    setSession(sessionRef.current.getSnapshot());
  }

  function onStart() {
    if (!trackingLive) {
      setSaveNote("Start landmark tracking before calibration.");
      return;
    }
    const policy = assessDisplayPolicy();
    if (!policy.supported) {
      setSaveNote(policy.reason);
      return;
    }
    sessionRef.current.start({ includeExtras });
    setSaveNote(null);
    refreshSession();
  }

  function onCancel() {
    sessionRef.current.cancel();
    refreshSession();
  }

  function onRetry() {
    sessionRef.current.retryPoint();
    refreshSession();
  }

  function onSave() {
    if (!model) return;
    saveCalibrationLocally(model, "user-saved");
    setSaveNote("Calibration saved locally on this device only.");
  }

  function onClear() {
    clearCalibrationLocally();
    setModel(null);
    setSaveNote("Local calibration cleared.");
  }

  const active =
    session.phase === "point_collecting" ||
    session.phase === "point_failed" ||
    session.phase === "fitting";

  return (
    <section className="panel calibration-panel" aria-labelledby="calibration-heading">
      <h2 id="calibration-heading">Gaze calibration</h2>
      <p className="panel-copy">
        Guided 9-point personalization maps iris/eye geometry to a calibration
        plane via ridge regression (CPU). This is <strong>not</strong> neural-network
        training and does not prove usable gaze typing by itself. Validation points
        are held out of the fit.
      </p>

      {displayNote ? (
        <p className="error-text" role="alert">
          {displayNote}
        </p>
      ) : (
        <p className="fine-print">Single-display mode. Multi-monitor setups are rejected.</p>
      )}

      <div
        ref={planeRef}
        className={`calibration-plane${active ? " calibration-plane--active" : ""}`}
        aria-label="Calibration fixation plane"
      >
        {session.targets.map((t) => {
          const isCurrent = session.current?.id === t.id && active;
          const done =
            session.targets.findIndex((x) => x.id === t.id) < session.index;
          return (
            <span
              key={t.id}
              className={`calibration-target${isCurrent ? " is-current" : ""}${done ? " is-done" : ""}${t.validationOnly ? " is-validation" : ""}`}
              style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }}
              aria-hidden={!isCurrent}
            >
              <span className="calibration-target-dot" />
              {isCurrent ? (
                <span className="calibration-target-label">
                  Fixate · {session.collected}/{session.needed}
                </span>
              ) : null}
            </span>
          );
        })}
        {!active && estimate.valid ? (
          <span
            className="gaze-marker gaze-marker--estimate"
            style={{
              left: `${estimate.calibration.x * 100}%`,
              top: `${estimate.calibration.y * 100}%`,
            }}
          />
        ) : null}
      </div>

      <div
        className="calibration-progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(session.progress * 100)}
        role="progressbar"
      >
        <div
          className="calibration-progress-bar"
          style={{ width: `${session.progress * 100}%` }}
        />
      </div>

      <div className="button-row">
        <button
          type="button"
          className="primary-btn"
          onClick={onStart}
          disabled={active || !trackingLive}
        >
          {active ? "Calibrating…" : model ? "Recalibrate" : "Start calibration"}
        </button>
        <button type="button" className="ghost-btn" onClick={onCancel} disabled={!active}>
          Cancel
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={onRetry}
          disabled={session.phase !== "point_failed"}
        >
          Retry point
        </button>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={includeExtras}
            disabled={active}
            onChange={(e) => setIncludeExtras(e.target.checked)}
          />
          Extra fit points
        </label>
      </div>

      {session.message ? (
        <p
          className={session.phase === "point_failed" ? "error-text" : "fine-print"}
          role="status"
        >
          {session.message}
          {session.phase === "point_collecting" && session.current
            ? ` · rejected this point: ${session.rejectedForPoint}`
            : null}
        </p>
      ) : null}

      {session.report ? (
        <pre className="accuracy-report" aria-label="Accuracy report">
          {formatAccuracySummary(session.report)}
          {"\n"}
          Train median norm (fit data, not held-out):{" "}
          {session.report.train.medianNorm?.toFixed(3) ?? "—"}
          {"\n"}
          Inference FPS {metrics.inferenceFps || "—"} · latency{" "}
          {metrics.latencyMs || "—"} ms
          {"\n"}
          {session.report.headMovementNote}
        </pre>
      ) : null}

      <div className="button-row">
        <button type="button" className="ghost-btn" onClick={onSave} disabled={!model}>
          Save locally
        </button>
        <button type="button" className="ghost-btn" onClick={onClear}>
          Clear saved
        </button>
      </div>
      {saveNote ? (
        <p className="fine-print" role="status">
          {saveNote}
        </p>
      ) : (
        <p className="fine-print">
          Nothing is saved until you click Save. Video and landmarks are never uploaded.
        </p>
      )}

      <h3 className="subheading">Live preview</h3>
      <GazePreview
        estimate={estimate}
        model={model}
        features={features}
        keyboardPoint={estimate.keyboard}
      />
    </section>
  );
}
