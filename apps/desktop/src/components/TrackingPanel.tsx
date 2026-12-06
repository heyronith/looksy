import { useEffect, useEffectEvent, useRef, useState } from "react";
import { LandmarkOverlay } from "./LandmarkOverlay";
import { orientationDiagnosticHints } from "../tracking/headPoseGeometry";
import {
  TrackingController,
  type TrackingCaptureFrame,
} from "../tracking/trackingController";
import {
  EMPTY_METRICS,
  type TrackingSnapshot,
  type TrackingState,
} from "../tracking/types";

export type TrackingCaptureApi = {
  setCaptureMode: (enabled: boolean) => void;
  getLatestCapture: () => TrackingCaptureFrame | null;
  isCaptureMode: () => boolean;
  setInferenceIntervalMs: (ms: number) => void;
  getInferenceIntervalMs: () => number;
  setLandmarkerPaused: (paused: boolean) => void;
  setMediapipeDownscale: (enabled: boolean) => void;
};

const STATE_LABEL: Record<TrackingState, string> = {
  idle: "Idle",
  loading: "Loading model…",
  ready: "Ready",
  tracking: "Tracking",
  no_face: "No face detected",
  permission_denied: "Permission denied",
  device_error: "Camera error",
  model_error: "Model error",
};

const initialSnapshot: TrackingSnapshot = {
  state: "idle",
  error: null,
  metrics: { ...EMPTY_METRICS },
  features: null,
  landmarkerResult: null,
  devices: [],
  selectedDeviceId: null,
  previewHidden: false,
};

type Props = {
  onStateChange?: (state: TrackingState) => void;
  onSnapshot?: (snapshot: TrackingSnapshot) => void;
  onVideoElement?: (video: HTMLVideoElement | null) => void;
  onTrackingApi?: (api: TrackingCaptureApi | null) => void;
};

export function TrackingPanel({
  onStateChange,
  onSnapshot,
  onVideoElement,
  onTrackingApi,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<TrackingController | null>(null);
  const [snap, setSnap] = useState<TrackingSnapshot>(initialSnapshot);
  const [displaySize, setDisplaySize] = useState({ width: 640, height: 360 });

  const emitState = useEffectEvent((state: TrackingState) => {
    onStateChange?.(state);
  });
  const emitSnapshot = useEffectEvent((snapshot: TrackingSnapshot) => {
    onSnapshot?.(snapshot);
  });
  const emitTrackingApi = useEffectEvent((api: TrackingCaptureApi | null) => {
    onTrackingApi?.(api);
  });

  useEffect(() => {
    onVideoElement?.(videoRef.current);
    return () => onVideoElement?.(null);
  }, [onVideoElement]);

  useEffect(() => {
    const controller = new TrackingController({
      onUpdate: (next) => {
        setSnap(next);
        emitState(next.state);
        emitSnapshot(next);
      },
    });
    controllerRef.current = controller;
    emitTrackingApi({
      setCaptureMode: (enabled) => controller.setCaptureMode(enabled),
      getLatestCapture: () => controller.getLatestCapture(),
      isCaptureMode: () => controller.isCaptureMode(),
      setInferenceIntervalMs: (ms) => controller.setInferenceIntervalMs(ms),
      getInferenceIntervalMs: () => controller.getInferenceIntervalMs(),
      setLandmarkerPaused: (paused) => controller.setLandmarkerPaused(paused),
      setMediapipeDownscale: (enabled) => controller.setMediapipeDownscale(enabled),
    });
    void controller.refreshDevices();
    return () => {
      emitTrackingApi(null);
      void controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const el = previewRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setDisplaySize({
        width: Math.max(1, Math.round(rect.width)),
        height: Math.max(1, Math.round(rect.height)),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const active =
    snap.state === "loading" ||
    snap.state === "ready" ||
    snap.state === "tracking" ||
    snap.state === "no_face";

  async function onStart() {
    const video = videoRef.current;
    const controller = controllerRef.current;
    if (!video || !controller) return;
    await controller.start(video);
  }

  async function onStop() {
    await controllerRef.current?.stop();
  }

  const { metrics } = snap;
  const videoSize = {
    width: metrics.cameraWidth || 640,
    height: metrics.cameraHeight || 360,
  };

  return (
    <section className="panel tracking-panel" aria-labelledby="tracking-heading">
      <h2 id="tracking-heading">Tracking</h2>
      <p className="panel-copy">
        Local webcam + MediaPipe Face Landmarker. Landmarks are observed facial
        features. Use the calibration panel below for screen-gaze personalization —
        iris dots here remain raw image landmarks, not predicted gaze.
      </p>

      <div className="tracking-layout">
        <div className="tracking-preview-wrap">
          <div
            ref={previewRef}
            className={`tracking-preview${snap.previewHidden ? " tracking-preview--hidden-video" : ""}`}
          >
            <video
              ref={videoRef}
              className="tracking-video"
              playsInline
              muted
              aria-label="Webcam preview"
            />
            <LandmarkOverlay
              videoSize={videoSize}
              displaySize={displaySize}
              features={snap.features}
            />
            {snap.previewHidden ? (
              <div className="tracking-preview-mask" aria-hidden="true">
                Video preview hidden
              </div>
            ) : null}
          </div>
          <p className="fine-print tracking-legend">
            Mesh = face · Lavender = eye contours · Bright = iris (when available).
            Overlay uses the same cover-fit + mirror transform as the video.
          </p>
        </div>

        <div className="tracking-controls">
          <label>
            Camera
            <select
              value={snap.selectedDeviceId ?? ""}
              disabled={active}
              onChange={(e) =>
                controllerRef.current?.setSelectedDeviceId(e.target.value || null)
              }
            >
              <option value="">Default</option>
              {snap.devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>

          <div className="button-row">
            <button
              type="button"
              className="primary-btn"
              onClick={() => void onStart()}
              disabled={active}
            >
              {active ? "Running…" : "Start tracking"}
            </button>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => void onStop()}
              disabled={!active}
            >
              Stop
            </button>
            <button
              type="button"
              className="ghost-btn"
              onClick={() =>
                controllerRef.current?.setPreviewHidden(!snap.previewHidden)
              }
            >
              {snap.previewHidden ? "Show preview" : "Hide preview"}
            </button>
          </div>

          <dl className="meta-list tracking-metrics" aria-live="polite">
            <div>
              <dt>State</dt>
              <dd>{STATE_LABEL[snap.state]}</dd>
            </div>
            <div>
              <dt>Resolution</dt>
              <dd>
                {metrics.cameraWidth && metrics.cameraHeight
                  ? `${metrics.cameraWidth}×${metrics.cameraHeight}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Camera FPS</dt>
              <dd>{active ? metrics.cameraFps.toFixed(0) : "—"}</dd>
            </div>
            <div>
              <dt>Inference FPS</dt>
              <dd>{active ? metrics.inferenceFps.toFixed(0) : "—"}</dd>
            </div>
            <div>
              <dt>Inference latency</dt>
              <dd>{active ? `${metrics.latencyMs.toFixed(1)} ms` : "—"}</dd>
            </div>
            <div>
              <dt>Face</dt>
              <dd>{active ? (metrics.faceDetected ? "Detected" : "Not detected") : "—"}</dd>
            </div>
            <div>
              <dt>Eye openness</dt>
              <dd>
                {snap.features?.left_eye_openness != null &&
                snap.features?.right_eye_openness != null
                  ? `L ${snap.features.left_eye_openness.toFixed(2)} · R ${snap.features.right_eye_openness.toFixed(2)}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Head pose (experimental)</dt>
              <dd>
                {snap.features?.head_pose
                  ? `yaw ${snap.features.head_pose.yaw.toFixed(0)}° · pitch ${snap.features.head_pose.pitch.toFixed(0)}° · roll ${snap.features.head_pose.roll.toFixed(0)}°`
                  : "—"}
              </dd>
            </div>
          </dl>
          {(() => {
            const orient = orientationDiagnosticHints(
              snap.features?.head_pose ?? null,
            );
            return (
              <div className="orientation-diagnostic" aria-live="polite">
                <h4 className="diag-heading">Orientation check</h4>
                <p className="panel-copy">{orient.summary}</p>
                <ul className="diag-list">
                  {orient.cues.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            );
          })()}
          <p className="fine-print">
            Camera FPS counts delivered media frames (not UI rAF). Head-pose Euler
            angles use corrected YXZ labelling (Task 03.10) — experimental proxy,
            not calibrated optical gaze.
          </p>

          {snap.error ? (
            <p className="error-text" role="alert">
              {snap.error}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
