import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { GazePreview } from "./GazePreview";
import { SignalAuditPanel } from "./SignalAuditPanel";
import { StableGazePanel } from "./StableGazePanel";
import { HeadPosePanel } from "./HeadPosePanel";
import { FullScreenFeasibilityPanel } from "./FullScreenFeasibilityPanel";
import { WebEyeTrackSpikePanel } from "./WebEyeTrackSpikePanel";
import { EngineBenchmarkPanel } from "./EngineBenchmarkPanel";
import { EyeSwipeHost } from "../keyboard/EyeSwipeHost";
import { SwipeLabHost } from "../keyboard/SwipeLabHost";
import { SwipeLabV2Host } from "../keyboard/SwipeLabV2Host";
import { GlanceLabHost } from "../keyboard/GlanceLabHost";
import type {
  CalibrationSource,
  EyeSwipeMode,
} from "../keyboard/eyeSwipeSession";
import type { SwipeLabSession } from "../keyboard/swipeLabSession";
import { swipeLabFullscreenGate } from "../keyboard/swipeLabSession";
import type { SwipeLabV2Session } from "../keyboard/swipeLabV2Session";
import type { GlanceLabSession } from "../keyboard/glanceLabSession";
import { glanceLabFullscreenGate } from "../keyboard/glanceLabSession";
import type { GlanceLabWidthMode } from "../keyboard/glanceLabLayout";
import {
  defaultSwipeLabFilename,
} from "../keyboard/swipeLabExport";
import { defaultSwipeLabV2Filename } from "../keyboard/swipeLabV2Export";
import { defaultGlanceLabFilename } from "../keyboard/glanceLabExport";
import { irisDiameterPx, median as irisMedian } from "../keyboard/glanceLabDistance";
import {
  medianSessionQuality,
  snapshotFromFeatures,
  type SessionQualitySnapshot,
} from "../keyboard/sessionQuality";
import { preferCameraResolution } from "../tracking/cameraResolution";
import { invoke } from "@tauri-apps/api/core";
import {
  CalibrationRefreshSession,
  type CalibrationRefreshSnapshot,
} from "../gaze/calibrationRefresh";
import {
  buildSavedKeyboardCalibration,
  deleteKeyboardCalibration,
  geometryMatchesSaved,
  loadKeyboardCalibration,
  saveKeyboardCalibration,
  type SavedKeyboardCalibrationV1,
} from "../gaze/savedKeyboardCalibration";
import {
  ENGINE_BENCHMARK_SUITE,
  GazeEngine,
  QUICK_CHECK_ENGINE_CONFIGS,
  isWorkerSupported,
  runEngineBenchmarkSuite,
  type EngineBenchmarkBundle,
} from "../gaze/engine";
import {
  gazeEnginePointToGazeResult,
  makeGazeEngineWetBridge,
} from "../gaze/engine/gazeEngineBridge";
import {
  CalibrationSession,
  type SessionSnapshot,
} from "../gaze/calibrationSession";
import {
  SignalAuditSession,
  type AuditSessionSnapshot,
} from "../gaze/signalAuditSession";
import {
  StableGazeSession,
  type StableGazeSessionSnapshot,
} from "../gaze/stableGazeSession";
import {
  HeadPoseSession,
  type HeadPoseSessionSnapshot,
} from "../gaze/headPoseSession";
import {
  FullScreenFeasibilitySession,
  type FullscreenSessionSnapshot,
} from "../gaze/fullScreenFeasibilitySession";
import { monotonicNow } from "../gaze/clock";
import type { PhysicalDisplayConfig } from "../gaze/fullScreenFeasibilityTypes";
import {
  buildAngularGeometryContext,
  type FrozenDisplayGeometry,
} from "../gaze/physicalDisplayGeometry";
import {
  enterFeasibilityFullscreen,
  readWindowGeometry,
  restoreWindowGeometry,
  type WindowGeometrySnapshot,
} from "../lib/windowGeometry";
import { FullscreenTransitionController } from "../lib/fullscreenLifecycle";
import { measureTargetAgainstFrozenPlane } from "../gaze/signalAudit";
import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import {
  WebEyeTrackSpikeSession,
  type WebEyeTrackSpikeSnapshot,
} from "../gaze/webEyeTrackSpikeSession";
import {
  formatWetSpikeDiagnostics,
  handleWetSpikeSpaceKey,
  isWetSpikeDotOnlyPhase,
  isWetSpikeOverlayActive,
  isWetSpikeSpaceCaptureActive,
  shouldUseFullscreenCalibrationPlane,
  wetSpikeAcceptsFrames,
  WET_SPIKE_INSTRUCTION_TEXT,
} from "../gaze/webEyeTrackSpikeUi";
import {
  SPIKE_MAX_POINTS,
  WET_SPIKE_BREAK_CONTINUE_TEXT,
  WET_SPIKE_BREAK_TEXT,
} from "../gaze/webEyeTrackSpikeTargets";
import { estimateGaze } from "../gaze/gazeEstimator";
import {
  assessDisplayPolicy,
  boundsFromDomRect,
  meanKeyWidthPx,
  resolveKeyboardPlaneElement,
} from "../gaze/screenMapping";
import {
  clearCalibrationLocally,
  loadCalibrationLocally,
  saveCalibrationLocally,
} from "../gaze/storage";
import { formatAccuracySummary } from "../gaze/evaluateCalibration";
import {
  DEFAULT_FIT_CONFIG,
  FEATURE_SUBSET_CHOICES,
  FIT_LAMBDA_CHOICES,
  formatFitConfig,
  type CalibrationFitConfig,
} from "../gaze/fitConfig";
import type { FeatureSubset } from "../gaze/featureMasks";
import type { BasisKind, CalibrationModelV1, PlaneBounds } from "../gaze/types";
import type { KeyboardLayout } from "../lib/types";
import type { FaceFeaturesV1, TrackingMetrics, TrackingState } from "../tracking/types";
import type { TrackingCaptureApi } from "./TrackingPanel";

type Props = {
  features: FaceFeaturesV1 | null;
  landmarkerResult: FaceLandmarkerResult | null;
  trackingVideoEl: HTMLVideoElement | null;
  trackingApi: TrackingCaptureApi | null;
  trackingState: TrackingState;
  metrics: TrackingMetrics;
  /** Wrapper that contains VisualKeyboard; the active `.keyboard-plane` is resolved inside. */
  keyboardHostEl: HTMLElement | null;
  layout: KeyboardLayout | null;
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
  settleRemainingMs: 0,
  awaitingDisplay: false,
  message: null,
  model: null,
  report: null,
  diagnostics: null,
  fitConfig: { ...DEFAULT_FIT_CONFIG },
  progress: 0,
  frozenPlane: null,
  planeDriftWarning: false,
};

const emptyAudit: AuditSessionSnapshot = {
  phase: "idle",
  mode: "signal_audit",
  targets: [],
  index: 0,
  current: null,
  collected: 0,
  needed: 8,
  rejectedForPoint: 0,
  settleRemainingMs: 0,
  awaitingDisplay: false,
  message: null,
  audit: null,
  progress: 0,
  frozenPlane: null,
  frozenCameraFrame: null,
  auditSeed: 0,
  rawObservationCount: 0,
  requiresRestart: false,
};

const emptyStable: StableGazeSessionSnapshot = {
  phase: "idle",
  mode: "stable_gaze",
  targets: [],
  index: 0,
  current: null,
  collected: 0,
  needed: 8,
  rejectedForPoint: 0,
  settleRemainingMs: 0,
  awaitingDisplay: false,
  message: null,
  bundle: null,
  progress: 0,
  frozenPlane: null,
  frozenCameraFrame: null,
  experimentSeed: 0,
  rawObservationCount: 0,
  requiresRestart: false,
};

const emptyHeadPose: HeadPoseSessionSnapshot = {
  phase: "idle",
  mode: "head_pose",
  targets: [],
  index: 0,
  current: null,
  collected: 0,
  needed: 8,
  rejectedForPoint: 0,
  settleRemainingMs: 0,
  awaitingDisplay: false,
  message: null,
  bundle: null,
  progress: 0,
  frozenPlane: null,
  frozenCameraFrame: null,
  experimentSeed: 0,
  rawObservationCount: 0,
  requiresRestart: false,
};

const emptyFullscreen: FullscreenSessionSnapshot = {
  phase: "idle",
  mode: "fullscreen_feasibility",
  targets: [],
  index: 0,
  current: null,
  collected: 0,
  needed: 8,
  rejectedForPoint: 0,
  settleRemainingMs: 0,
  awaitingDisplay: false,
  message: null,
  bundle: null,
  progress: 0,
  frozenPlane: null,
  frozenCameraFrame: null,
  frozenWindow: null,
  experimentSeed: 0,
  rawObservationCount: 0,
  requiresRestart: false,
  poseVerifyRejectCount: 0,
  poseVerifyAcceptedCount: 0,
  poseFeedback: null,
};

const emptyWetSpike: WebEyeTrackSpikeSnapshot = {
  mode: "webeyetrack_spike",
  phase: "idle",
  message: null,
  progress: 0,
  current: null,
  targets: [],
  awaitingDisplay: false,
  awaitingConfirm: false,
  rejectedForPoint: 0,
  frozenPlane: null,
  index: 0,
  collected: 0,
  needed: 0,
  settleRemainingMs: 0,
  breakRemainingMs: 0,
  bundle: null,
  tfjsBackend: null,
  acceptedTotal: 0,
  counts: {
    noFace: 0,
    closedEye: 0,
    skippedDots: 0,
    droppedBusy: 0,
    engineErrors: 0,
    calibDotsAdapted: 0,
  },
  lastErrorMessage: null,
};

type RunMode =
  | "calibration"
  | "audit"
  | "stable"
  | "headpose"
  | "fullscreen"
  | "wetspike"
  | "eyeswipe"
  | "calib_refresh";

function isCollectingPhase(phase: string): boolean {
  return (
    phase === "settling" ||
    phase === "point_collecting" ||
    phase === "point_failed" ||
    phase === "analyzing" ||
    phase === "fitting"
  );
}

function isFullscreenPresenting(phase: string): boolean {
  return phase === "preparing" || isCollectingPhase(phase);
}

function observeBounds(
  el: Element,
  onBounds: (b: PlaneBounds) => void,
): () => void {
  const update = () => {
    onBounds(boundsFromDomRect(el.getBoundingClientRect()));
  };
  update();
  const ro = new ResizeObserver(update);
  ro.observe(el);
  window.addEventListener("scroll", update, true);
  window.addEventListener("resize", update);
  return () => {
    ro.disconnect();
    window.removeEventListener("scroll", update, true);
    window.removeEventListener("resize", update);
  };
}

export function CalibrationPanel({
  features,
  trackingVideoEl,
  trackingApi,
  trackingState,
  metrics,
  keyboardHostEl,
  layout,
  onModelChange,
}: Props) {
  const planeRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef(
    new CalibrationSession({
      samplesPerPoint: 8,
      settleMs: 600,
      minSampleSpacingMs: 80,
    }),
  );
  const auditRef = useRef(
    new SignalAuditSession({
      samplesPerPoint: 8,
      settleMs: 600,
      minSampleSpacingMs: 80,
    }),
  );
  const stableRef = useRef(
    new StableGazeSession({
      samplesPerPoint: 8,
      settleMs: 600,
      minSampleSpacingMs: 80,
    }),
  );
  const headPoseRef = useRef(
    new HeadPoseSession({
      samplesPerPoint: 8,
      settleMs: 600,
      minSampleSpacingMs: 80,
    }),
  );
  const fullscreenRef = useRef(
    new FullScreenFeasibilitySession({
      samplesPerPoint: 8,
      settleMs: 600,
      minSampleSpacingMs: 80,
    }),
  );
  const wetSpikeRef = useRef(
    new WebEyeTrackSpikeSession({
      nowMs: monotonicNow,
      appGitSha: import.meta.env.VITE_GIT_SHA ?? "unknown",
    }),
  );
  const gazeEngineRef = useRef<GazeEngine | null>(null);
  /** Bumped on GazeEngine create/dispose so the pump effect re-runs (Task 05.3i). */
  const [gazeEngineEpoch, setGazeEngineEpoch] = useState(0);
  const quickCheckActiveRef = useRef(false);
  const eyeswipeAfterCalibRef = useRef<EyeSwipeMode | null>(null);
  const eyeswipeSessionRef = useRef<import("../keyboard/eyeSwipeSession").EyeSwipeSession | null>(
    null,
  );
  const swipeLabSessionRef = useRef<SwipeLabSession | null>(null);
  const swipeLabV2SessionRef = useRef<SwipeLabV2Session | null>(null);
  const glanceLabSessionRef = useRef<GlanceLabSession | null>(null);
  const glanceIrisPxSamplesRef = useRef<number[]>([]);
  const glanceQualitySamplesRef = useRef<SessionQualitySnapshot[]>([]);
  /** Throttle eye-crop lighting scans (Task 05.6e) — pose still every frame. */
  const qualityLightingAtMsRef = useRef(0);
  const [glanceIrisPxCal, setGlanceIrisPxCal] = useState<number | null>(null);
  const [sessionQualityBaseline, setSessionQualityBaseline] =
    useState<SessionQualitySnapshot | null>(null);
  /** Swipe-lab v2 crop-readback A/B (Task 05.6f); default on. */
  const [swipeLabV2CropReadback, setSwipeLabV2CropReadback] = useState(true);
  const swipeLabV2CropReadbackRef = useRef(true);
  /** Swipe-lab v2 keyboard width (Task 05.6g); default 60%. */
  const [swipeLabV2KeyboardWidthMode, setSwipeLabV2KeyboardWidthMode] =
    useState<GlanceLabWidthMode>("pct60");
  const [cameraTrackFrameRate, setCameraTrackFrameRate] = useState<
    number | null
  >(null);
  const [glanceCameraSize, setGlanceCameraSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const eyeswipeFrozenWindowRef = useRef<WindowGeometrySnapshot | null>(null);
  const [eyeswipeFrozenWindow, setEyeswipeFrozenWindow] =
    useState<WindowGeometrySnapshot | null>(null);
  const [eyeswipeMode, setEyeswipeMode] = useState<EyeSwipeMode | null>(null);
  const [eyeswipeCalibSource, setEyeswipeCalibSource] =
    useState<CalibrationSource>("full");
  const [eyeswipeRefreshMedianDeg, setEyeswipeRefreshMedianDeg] = useState<
    number | null
  >(null);
  const [refreshSnap, setRefreshSnap] =
    useState<CalibrationRefreshSnapshot | null>(null);
  const refreshSessionRef = useRef<CalibrationRefreshSession | null>(null);
  const refreshFinishedRef = useRef(false);
  const finishCalibrationRefreshRef = useRef<
    (snap: CalibrationRefreshSnapshot) => void
  >(() => {});
  const [recalibratePromptMedian, setRecalibratePromptMedian] = useState<
    number | null
  >(null);
  const pendingEyeswipeModeRef = useRef<EyeSwipeMode | null>(null);
  const pendingSavedCalibRef = useRef<SavedKeyboardCalibrationV1 | null>(null);
  const [showGazeDot, setShowGazeDot] = useState(true);
  const fullscreenTransitionRef = useRef<FullscreenTransitionController | null>(
    null,
  );
  const [session, setSession] = useState<SessionSnapshot>(emptySession);
  const [auditSession, setAuditSession] =
    useState<AuditSessionSnapshot>(emptyAudit);
  const [stableSession, setStableSession] =
    useState<StableGazeSessionSnapshot>(emptyStable);
  const [headPoseSession, setHeadPoseSession] =
    useState<HeadPoseSessionSnapshot>(emptyHeadPose);
  const [fullscreenSession, setFullscreenSession] =
    useState<FullscreenSessionSnapshot>(emptyFullscreen);
  const [wetSpikeSession, setWetSpikeSession] =
    useState<WebEyeTrackSpikeSnapshot>(emptyWetSpike);
  const [fullscreenTransitionBusy, setFullscreenTransitionBusy] =
    useState(false);
  const [runMode, setRunMode] = useState<RunMode>("calibration");
  const [engineBenchBundle, setEngineBenchBundle] =
    useState<EngineBenchmarkBundle | null>(null);
  const [engineBenchRunning, setEngineBenchRunning] = useState(false);
  const [engineBenchProgress, setEngineBenchProgress] = useState("");
  const [engineWorkerNote] = useState<string | null>(() => {
    const w = isWorkerSupported();
    return w.ok
      ? "C7 uses a WebEyeTrack-only module worker (MediaPipe stays on main). If init fails, the exact reason is recorded and C7 falls back to main-thread WET."
      : `WET worker unavailable in this WebView: ${w.reason}. C7 will fall back to main thread.`;
  });
  const [physicalDisplay, setPhysicalDisplay] = useState<PhysicalDisplayConfig>(
    {
      widthMm: 345,
      heightMm: 215,
      viewingDistanceMm: 550,
      confirmed: false,
      keyWidthMm: null,
    },
  );
  const [model, setModel] = useState<CalibrationModelV1 | null>(
    () => loadCalibrationLocally()?.model ?? null,
  );
  const [includeExtras, setIncludeExtras] = useState(false);
  const [fitBasis, setFitBasis] = useState<BasisKind>(DEFAULT_FIT_CONFIG.basisKind);
  const [fitLambda, setFitLambda] = useState<number>(DEFAULT_FIT_CONFIG.ridgeLambda);
  const [fitSubset, setFitSubset] = useState<FeatureSubset>(
    DEFAULT_FIT_CONFIG.featureSubset,
  );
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

  // Memoize by value so EyeSwipeHost does not see a new object every render.
  const eyeswipePlane = useMemo(() => {
    const fallbackW =
      typeof window !== "undefined" ? window.innerWidth : 1280;
    const fallbackH =
      typeof window !== "undefined" ? window.innerHeight : 800;
    return (
      wetSpikeSession.frozenPlane ?? {
        left: 0,
        top: 0,
        width: fallbackW,
        height: fallbackH,
      }
    );
    // Value-keyed on purpose — object identity must not churn the Host.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Task 05.3h
  }, [
    wetSpikeSession.frozenPlane?.left,
    wetSpikeSession.frozenPlane?.top,
    wetSpikeSession.frozenPlane?.width,
    wetSpikeSession.frozenPlane?.height,
  ]);

  const eyeswipeWetRefitApplied = Boolean(
    wetSpikeSession.bundle?.wetRefitMatrix,
  );
  const eyeswipeWetRefitMedian =
    wetSpikeSession.bundle?.passes?.[0]?.summaryByMethod?.wet_refit?.median ??
    null;

  const eyeswipeAngularCtx = useMemo(
    () =>
      buildAngularGeometryContext({
        physical: physicalDisplay,
        frozen: {
          window: {
            outerX: 0,
            outerY: 0,
            // CSS px extents — scaleFactor must stay 1 (avoid DPR double-divide).
            outerWidth: eyeswipePlane.width,
            outerHeight: eyeswipePlane.height,
            innerWidth: eyeswipePlane.width,
            innerHeight: eyeswipePlane.height,
            scaleFactor: 1,
            fullscreen: true,
            decorations: false,
          },
          plane: eyeswipePlane,
          camera: {
            widthPx: metrics.cameraWidth,
            heightPx: metrics.cameraHeight,
          },
          devicePixelRatio:
            typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
        },
      }),
    // Primitives only — avoid physicalDisplay object identity churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Task 05.3h
    [
      physicalDisplay.widthMm,
      physicalDisplay.heightMm,
      physicalDisplay.viewingDistanceMm,
      physicalDisplay.confirmed,
      eyeswipePlane,
      metrics.cameraWidth,
      metrics.cameraHeight,
    ],
  );

  const notifyModel = useEffectEvent((m: CalibrationModelV1 | null) => {
    onModelChange?.(m);
  });

  useEffect(() => {
    notifyModel(model);
  }, [model]);

  useEffect(() => {
    fullscreenTransitionRef.current = new FullscreenTransitionController({
      enterFullscreen: enterFeasibilityFullscreen,
      restore: restoreWindowGeometry,
      readGeometry: readWindowGeometry,
      readPlane: () =>
        planeRef.current
          ? boundsFromDomRect(planeRef.current.getBoundingClientRect())
          : null,
      getDpr: () => window.devicePixelRatio || 1,
      sleep: (ms) => new Promise((r) => window.setTimeout(r, ms)),
      maxSettleAttempts: 40,
    });
  }, []);

  const terminalFullscreenRestore = useEffectEvent(async () => {
    const transition = fullscreenTransitionRef.current;
    if (!transition) return;
    setFullscreenTransitionBusy(true);
    try {
      await transition.teardown();
    } catch (err) {
      setSaveNote(
        err instanceof Error
          ? `Fullscreen restore failed: ${err.message}`
          : `Fullscreen restore failed: ${String(err)}`,
      );
    } finally {
      setFullscreenTransitionBusy(transition.isBusy());
    }
  });

  const applyFullscreenSnapshot = useEffectEvent(
    (next: FullscreenSessionSnapshot) => {
      setFullscreenSession(next);
      if (
        next.phase === "invalidated" ||
        next.phase === "complete" ||
        next.phase === "cancelled"
      ) {
        void terminalFullscreenRestore();
      }
    },
  );

  useEffect(() => {
    const el = planeRef.current;
    if (!el) return;
    return observeBounds(el, (bounds) => {
      setCalibrationPlane(bounds);
      sessionRef.current.setPlane(bounds);
      setAuditSession(auditRef.current.setPlane(bounds));
      setStableSession(stableRef.current.setPlane(bounds));
      setHeadPoseSession(headPoseRef.current.setPlane(bounds));
      const fs = fullscreenRef.current.setPlane(bounds);
      setFullscreenSession(fs);
      if (fs.phase === "invalidated") {
        void terminalFullscreenRestore();
      }
    });
  }, []);

  useEffect(() => {
    const planeEl = resolveKeyboardPlaneElement(keyboardHostEl);
    if (!planeEl) return;
    return observeBounds(planeEl, (bounds) => {
      setKeyboardPlane(bounds);
      auditRef.current.setKeyboardPlane(bounds);
      stableRef.current.setKeyboardPlane(bounds);
      headPoseRef.current.setKeyboardPlane(bounds);
      fullscreenRef.current.setKeyboardPlane(bounds);
    });
  }, [keyboardHostEl, layout]);

  useEffect(() => {
    const keyPx = meanKeyWidthPx(layout?.keys ?? [], keyboardPlane);
    sessionRef.current.setAccuracyExtras({
      meanKeyWidthPx: keyPx,
      inferenceFps: metrics.inferenceFps || null,
      inferenceLatencyMs: metrics.latencyMs || null,
    });
    auditRef.current.setMeanKeyWidthPx(keyPx);
    stableRef.current.setMeanKeyWidthPx(keyPx);
    headPoseRef.current.setMeanKeyWidthPx(keyPx);
    fullscreenRef.current.setMeanKeyWidthPx(keyPx);
  }, [layout, keyboardPlane, metrics.inferenceFps, metrics.latencyMs]);

  useEffect(() => {
    const w = metrics.cameraWidth;
    const h = metrics.cameraHeight;
    const frame = w > 1 && h > 1 ? { widthPx: w, heightPx: h } : null;
    sessionRef.current.setCameraFrame(frame);
    setAuditSession(auditRef.current.setCameraFrame(frame));
    setStableSession(stableRef.current.setCameraFrame(frame));
    setHeadPoseSession(headPoseRef.current.setCameraFrame(frame));
    const fsCam = fullscreenRef.current.setCameraFrame(frame);
    setFullscreenSession(fsCam);
    if (fsCam.phase === "invalidated") {
      void terminalFullscreenRestore();
    }
  }, [metrics.cameraWidth, metrics.cameraHeight]);

  // Cancel experiment collectors and clear volatile raw if tracking stops.
  useEffect(() => {
    if (trackingState === "tracking" || trackingState === "no_face") return;
    if (runMode === "audit") {
      const phase = auditRef.current.getSnapshot().phase;
      if (isCollectingPhase(phase)) {
        setAuditSession(auditRef.current.dispose());
      }
    } else if (runMode === "stable") {
      const phase = stableRef.current.getSnapshot().phase;
      if (isCollectingPhase(phase)) {
        setStableSession(stableRef.current.dispose());
      }
    } else if (runMode === "headpose") {
      const phase = headPoseRef.current.getSnapshot().phase;
      if (isCollectingPhase(phase)) {
        setHeadPoseSession(headPoseRef.current.dispose());
      }
    } else if (runMode === "fullscreen") {
      const phase = fullscreenRef.current.getSnapshot().phase;
      if (isFullscreenPresenting(phase)) {
        fullscreenTransitionRef.current?.requestCancel();
        setFullscreenSession(fullscreenRef.current.dispose());
        void terminalFullscreenRestore();
      }
    } else if (runMode === "wetspike") {
      const phase = wetSpikeRef.current.getSnapshot().phase;
      if (isWetSpikeOverlayActive(phase)) {
        fullscreenTransitionRef.current?.requestCancel();
        setWetSpikeSession(wetSpikeRef.current.cancel());
        quickCheckActiveRef.current = false;
        trackingApi?.setLandmarkerPaused(false);
        const eng = gazeEngineRef.current;
        gazeEngineRef.current = null;
        if (eng) void eng.dispose();
        void terminalFullscreenRestore();
      }
    }
  }, [trackingState, runMode, trackingApi]);

  useEffect(() => {
    const audit = auditRef.current;
    const stable = stableRef.current;
    const headPose = headPoseRef.current;
    const fullscreen = fullscreenRef.current;
    const wetSpike = wetSpikeRef.current;
    const transition = fullscreenTransitionRef.current;
    return () => {
      audit.dispose();
      stable.dispose();
      headPose.dispose();
      fullscreen.dispose();
      wetSpike.cancel();
      transition?.requestCancel();
      void (async () => {
        try {
          if (transition) await transition.teardown();
        } catch {
          // Unmount — surface is gone; native restore may still have thrown.
        }
      })();
    };
  }, []);

  const activeUi =
    runMode === "audit"
      ? auditSession
      : runMode === "stable"
        ? stableSession
        : runMode === "headpose"
          ? headPoseSession
          : runMode === "fullscreen"
            ? fullscreenSession
            : runMode === "wetspike"
              ? wetSpikeSession
            : session;
  const awaitingDisplay = activeUi.awaitingDisplay;
  const currentTargetId = activeUi.current?.id ?? null;

  // Mark target displayed after paint; settling uses the session monotonic clock.
  // Audit/stable measure DOM center vs frozen plane (rAF ack ≠ physical presentation).
  useEffect(() => {
    if (!awaitingDisplay || !currentTargetId) return;
    const id = requestAnimationFrame(() => {
      if (
        runMode === "audit" ||
        runMode === "stable" ||
        runMode === "headpose" ||
        runMode === "fullscreen" ||
        runMode === "wetspike"
      ) {
        const collector =
          runMode === "audit"
            ? auditRef.current
            : runMode === "stable"
              ? stableRef.current
              : runMode === "headpose"
                ? headPoseRef.current
                : runMode === "fullscreen"
                  ? fullscreenRef.current
                  : wetSpikeRef.current;
        const clock = collector.clock();
        const frozen = collector.getSnapshot().frozenPlane;
        const planeEl = planeRef.current;
        const targetEl = planeEl?.querySelector(
          ".calibration-target.is-current",
        ) as HTMLElement | null;
        let measurement = null;
        if (frozen && targetEl) {
          const tr = targetEl.getBoundingClientRect();
          const live = planeEl?.getBoundingClientRect() ?? null;
          measurement = measureTargetAgainstFrozenPlane({
            frozenPlane: frozen,
            targetRect: {
              left: tr.left,
              top: tr.top,
              width: tr.width,
              height: tr.height,
            },
            livePlaneRect: live
              ? {
                  left: live.left,
                  top: live.top,
                  width: live.width,
                  height: live.height,
                }
              : null,
          });
        }
        const next = collector.notifyTargetDisplayed(clock(), measurement);
        if (runMode === "audit") setAuditSession(next as AuditSessionSnapshot);
        else if (runMode === "stable")
          setStableSession(next as StableGazeSessionSnapshot);
        else if (runMode === "headpose")
          setHeadPoseSession(next as HeadPoseSessionSnapshot);
        else if (runMode === "fullscreen")
          setFullscreenSession(next as FullscreenSessionSnapshot);
        else setWetSpikeSession(next as WebEyeTrackSpikeSnapshot);
      } else {
        const clock = sessionRef.current.clock();
        sessionRef.current.notifyTargetDisplayed(clock());
        setSession(sessionRef.current.getSnapshot());
      }
    });
    return () => cancelAnimationFrame(id);
  }, [awaitingDisplay, currentTargetId, runMode]);

  // Tick settle countdown while settling (same clock as notify/ingest).
  useEffect(() => {
    if (activeUi.phase !== "settling") return;
    const id = window.setInterval(() => {
      if (runMode === "audit") {
        setAuditSession(auditRef.current.getSnapshot());
      } else if (runMode === "stable") {
        setStableSession(stableRef.current.getSnapshot());
      } else if (runMode === "headpose") {
        setHeadPoseSession(headPoseRef.current.getSnapshot());
      } else if (runMode === "fullscreen") {
        setFullscreenSession(fullscreenRef.current.getSnapshot());
      } else if (runMode === "wetspike") {
        setWetSpikeSession(wetSpikeRef.current.getSnapshot());
      } else {
        setSession(sessionRef.current.getSnapshot());
      }
    }, 50);
    return () => window.clearInterval(id);
  }, [activeUi.phase, runMode]);

  // Freeze-guard: poll window geometry / DPR during fullscreen collecting.
  useEffect(() => {
    if (runMode !== "fullscreen") return;
    const phase = fullscreenSession.phase;
    if (!isCollectingPhase(phase)) return;
    let cancelled = false;
    const id = window.setInterval(() => {
      void (async () => {
        const geo = await readWindowGeometry();
        if (cancelled) return;
        const next = fullscreenRef.current.notifyWindowGeometry(
          geo,
          window.devicePixelRatio || 1,
        );
        setFullscreenSession(next);
        if (next.phase === "invalidated") {
          await terminalFullscreenRestore();
        }
      })();
    }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [runMode, fullscreenSession.phase]);

  useEffect(() => {
    if (runMode !== "wetspike") return;
    if (wetSpikeSession.phase !== "break") return;
    const id = window.setInterval(() => {
      setWetSpikeSession(wetSpikeRef.current.tick());
    }, 100);
    return () => window.clearInterval(id);
  }, [runMode, wetSpikeSession.phase]);

  // Keep one Space listener for the whole wetspike run so Space cannot activate
  // the Start button behind the overlay; confirm on instructions / break_ready / awaitingConfirm.
  useEffect(() => {
    if (runMode !== "wetspike") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      const snap = wetSpikeRef.current.getSnapshot();
      if (!isWetSpikeSpaceCaptureActive(snap.phase)) return;
      handleWetSpikeSpaceKey({
        phase: snap.phase,
        awaitingConfirm: snap.awaitingConfirm,
        repeat: e.repeat,
        preventDefault: () => e.preventDefault(),
        confirm: () => {
          setWetSpikeSession(wetSpikeRef.current.confirmAttention());
        },
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runMode]);

  useEffect(() => {
    // Drift/legacy use TrackingController capture; quick-check uses GazeEngine (no capture).
    const wetActive =
      runMode === "wetspike" &&
      isWetSpikeOverlayActive(wetSpikeSession.phase) &&
      !quickCheckActiveRef.current;
    trackingApi?.setCaptureMode(wetActive);
    return () => {
      trackingApi?.setCaptureMode(false);
    };
  }, [runMode, wetSpikeSession.phase, trackingApi]);

  // Quick-check + eye-swipe: one GazeEngine video pump (RVFC when available).
  // gazeEngineEpoch re-runs the effect after the engine is created (Task 05.3i);
  // do not depend on wetSpikeSession.phase during eyeswipe (Task 05.3h).
  useEffect(() => {
    const eyeswipe = runMode === "eyeswipe";
    const refresh = runMode === "calib_refresh";
    const quick =
      runMode === "wetspike" && quickCheckActiveRef.current;
    if (!eyeswipe && !quick && !refresh) return;
    const video = trackingVideoEl;
    const engine = gazeEngineRef.current;
    if (!video || !engine) return;
    // Keep landmarker paused so only GazeEngine owns inference in this mode.
    trackingApi?.setLandmarkerPaused(true);
    let cancelled = false;
    const dummyFrame = new ImageData(1, 1);
    const { stop } = engine.startVideoPump(video, (point) => {
      if (cancelled || !point) return;
      // Actual processed-frame width (never a stale constant) — Task 05.5a.
      const frameWidthPx =
        trackingVideoEl?.videoWidth ||
        glanceCameraSize?.width ||
        metrics.cameraWidth ||
        0;
      const irisMode = eyeswipeAfterCalibRef.current;
      if (
        (eyeswipe || quick) &&
        (irisMode === "glance_lab" || irisMode === "swipe_lab_v2") &&
        point.features
      ) {
        const px = irisDiameterPx(point.features, frameWidthPx);
        if (px != null) glanceIrisPxSamplesRef.current.push(px);
        // Calib-only baseline samples for lighting / head pose (Task 05.6c).
        if (quick && irisMode === "swipe_lab_v2") {
          const qBuf = glanceQualitySamplesRef.current;
          qBuf.push(
            snapshotFromFeatures({
              features: point.features,
              distanceMm: null,
              eyePatch: point.wet?.eyePatch ?? null,
            }),
          );
          if (qBuf.length > 300) qBuf.shift();
        }
      }
      if (eyeswipe) {
        // Push straight into the session — do not bounce through React state.
        const gazeIn = {
          tMs: point.frameTimestampMs,
          planeNorm: point.planeNormRefit ?? point.planeNorm,
          facePresent: point.gazeState !== "no_face",
        };
        eyeswipeSessionRef.current?.pushGazePoint(gazeIn);
        swipeLabSessionRef.current?.pushGazePoint(gazeIn);
        glanceLabSessionRef.current?.pushGazePoint({
          ...gazeIn,
          features: point.features ?? null,
          frameWidthPx,
        });
        // Aggregates only — eye crop is never retained past this callback.
        // Lighting (pixel scan) at ≤2 Hz; pose/centre every frame (Task 05.6e).
        let quality: ReturnType<typeof snapshotFromFeatures> | null = null;
        if (swipeLabV2SessionRef.current) {
          const tMs = point.frameTimestampMs;
          const scanLighting =
            tMs - qualityLightingAtMsRef.current >= 500 ||
            qualityLightingAtMsRef.current === 0;
          if (scanLighting) qualityLightingAtMsRef.current = tMs;
          quality = snapshotFromFeatures({
            features: point.features ?? null,
            distanceMm: null,
            eyePatch: scanLighting
              ? (point.wet?.eyePatch ?? null)
              : null,
          });
        }
        const cameraFps =
          gazeEngineRef.current?.getStatus().timing.cameraFps ?? null;
        swipeLabV2SessionRef.current?.pushGazePoint({
          ...gazeIn,
          features: point.features ?? null,
          frameWidthPx,
          cameraFps,
          quality,
        });
        return;
      }
      if (refresh) {
        const session = refreshSessionRef.current;
        if (!session) return;
        // Pre-refit planeNorm — refresh updates the affine itself.
        const snap = session.pushSample({
          tMs: point.frameTimestampMs,
          planeNorm: point.planeNorm,
        });
        setRefreshSnap(snap);
        if (snap.phase === "done" && !refreshFinishedRef.current) {
          refreshFinishedRef.current = true;
          finishCalibrationRefreshRef.current(snap);
        }
        return;
      }
      const phase = wetSpikeRef.current.getSnapshot().phase;
      if (!wetSpikeAcceptsFrames(phase)) return;
      if (!point.wet || point.gazeState === "no_face") return;
      const precomputed = gazeEnginePointToGazeResult(point);
      if (!precomputed) return;
      void wetSpikeRef.current
        .ingest({
          frame: dummyFrame,
          features: point.features ?? null,
          result: null,
          timestampMs: point.frameTimestampMs,
          precomputedWet: precomputed,
        })
        .then((snap) => {
          if (snap && !cancelled) setWetSpikeSession(snap);
        });
    });
    return () => {
      cancelled = true;
      stop();
    };
    // trackingApi is stable after mount; omit from deps to avoid pump churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Task 05.3i
  }, [runMode, trackingVideoEl, gazeEngineEpoch]);

  const ingestFrame = useEffectEvent((frame: FaceFeaturesV1 | null) => {
    if (runMode === "audit") {
      const phase = auditRef.current.getSnapshot().phase;
      if (phase !== "point_collecting" && phase !== "settling") return;
      const clock = auditRef.current.clock();
      setAuditSession(auditRef.current.ingestFeatures(frame, clock()));
      return;
    }
    if (runMode === "stable") {
      const phase = stableRef.current.getSnapshot().phase;
      if (phase !== "point_collecting" && phase !== "settling") return;
      const clock = stableRef.current.clock();
      setStableSession(stableRef.current.ingestFeatures(frame, clock()));
      return;
    }
    if (runMode === "headpose") {
      const phase = headPoseRef.current.getSnapshot().phase;
      if (phase !== "point_collecting" && phase !== "settling") return;
      const clock = headPoseRef.current.clock();
      setHeadPoseSession(headPoseRef.current.ingestFeatures(frame, clock()));
      return;
    }
    if (runMode === "fullscreen") {
      const phase = fullscreenRef.current.getSnapshot().phase;
      if (phase !== "point_collecting" && phase !== "settling") return;
      const clock = fullscreenRef.current.clock();
      const next = fullscreenRef.current.ingestFeatures(frame, clock());
      applyFullscreenSnapshot(next);
      return;
    }
    if (runMode === "wetspike") {
      // Quick-check uses GazeEngine RAF loop (landmarker paused) — skip capture path.
      if (quickCheckActiveRef.current) return;
      const phase = wetSpikeRef.current.getSnapshot().phase;
      if (!wetSpikeAcceptsFrames(phase)) {
        return;
      }
      const capture = trackingApi?.getLatestCapture();
      if (!capture?.result) return;
      void wetSpikeRef.current
        .ingest({
          frame: capture.imageData,
          features: capture.features ?? frame,
          result: capture.result,
          timestampMs: capture.timestampMs,
        })
        .then((snap) => {
          if (snap) setWetSpikeSession(snap);
        })
        .catch((err) => {
          const msg =
            err instanceof Error ? err.message : String(err);
          setWetSpikeSession(wetSpikeRef.current.getSnapshot());
          setSaveNote(msg.slice(0, 200));
        });
      return;
    }
    const phase = sessionRef.current.getSnapshot().phase;
    if (phase !== "point_collecting" && phase !== "settling") return;
    const clock = sessionRef.current.clock();
    const next = sessionRef.current.ingestFeatures(frame, clock());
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

  const cameraFrame =
    metrics.cameraWidth > 1 && metrics.cameraHeight > 1
      ? { widthPx: metrics.cameraWidth, heightPx: metrics.cameraHeight }
      : null;

  const estimate = estimateGaze({
    features,
    model,
    calibrationPlane,
    keyboardPlane,
    crossWindow: false,
    cameraFrame,
  });

  function refreshSession() {
    setSession(sessionRef.current.getSnapshot());
    setAuditSession(auditRef.current.getSnapshot());
    setStableSession(stableRef.current.getSnapshot());
    setHeadPoseSession(headPoseRef.current.getSnapshot());
    setFullscreenSession(fullscreenRef.current.getSnapshot());
    setWetSpikeSession(wetSpikeRef.current.getSnapshot());
  }

  async function restoreFeasibilityWindow() {
    const transition = fullscreenTransitionRef.current;
    if (!transition) return;
    setFullscreenTransitionBusy(true);
    try {
      await transition.teardown();
    } catch (err) {
      setSaveNote(
        err instanceof Error
          ? `Fullscreen restore failed: ${err.message}`
          : `Fullscreen restore failed: ${String(err)}`,
      );
    } finally {
      setFullscreenTransitionBusy(transition.isBusy());
    }
  }

  function selectedFitConfig(): CalibrationFitConfig {
    return {
      basisKind: fitBasis,
      ridgeLambda: fitLambda,
      featureSubset: fitSubset,
    };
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
    auditRef.current.cancel();
    stableRef.current.cancel();
    headPoseRef.current.cancel();
    fullscreenRef.current.cancel();
    wetSpikeRef.current.cancel();
    void restoreFeasibilityWindow();
    setRunMode("calibration");
    const fitConfig = selectedFitConfig();
    sessionRef.current.start({ includeExtras, fitConfig });
    setSaveNote(null);
    refreshSession();
  }

  function onStartAudit() {
    if (!trackingLive) {
      setSaveNote("Start landmark tracking before signal audit.");
      return;
    }
    const policy = assessDisplayPolicy();
    if (!policy.supported) {
      setSaveNote(policy.reason);
      return;
    }
    sessionRef.current.cancel();
    stableRef.current.cancel();
    headPoseRef.current.cancel();
    fullscreenRef.current.cancel();
    wetSpikeRef.current.cancel();
    void restoreFeasibilityWindow();
    setRunMode("audit");
    auditRef.current.start();
    setSaveNote(null);
    refreshSession();
  }

  function onStartStable() {
    if (!trackingLive) {
      setSaveNote("Start landmark tracking before stable-gaze experiment.");
      return;
    }
    const policy = assessDisplayPolicy();
    if (!policy.supported) {
      setSaveNote(policy.reason);
      return;
    }
    sessionRef.current.cancel();
    auditRef.current.cancel();
    headPoseRef.current.cancel();
    fullscreenRef.current.cancel();
    wetSpikeRef.current.cancel();
    void restoreFeasibilityWindow();
    setRunMode("stable");
    stableRef.current.start();
    setSaveNote(null);
    refreshSession();
  }

  function onStartHeadPose() {
    if (!trackingLive) {
      setSaveNote("Start landmark tracking before head-pose experiment.");
      return;
    }
    const policy = assessDisplayPolicy();
    if (!policy.supported) {
      setSaveNote(policy.reason);
      return;
    }
    sessionRef.current.cancel();
    auditRef.current.cancel();
    stableRef.current.cancel();
    fullscreenRef.current.cancel();
    wetSpikeRef.current.cancel();
    void restoreFeasibilityWindow();
    setRunMode("headpose");
    headPoseRef.current.start();
    setSaveNote(null);
    refreshSession();
  }

  function onStartFullscreen() {
    if (!trackingLive) {
      setSaveNote("Start landmark tracking before fullscreen feasibility.");
      return;
    }
    const policy = assessDisplayPolicy();
    if (!policy.supported) {
      setSaveNote(policy.reason);
      return;
    }
    if (!physicalDisplay.confirmed) {
      setSaveNote(
        "Confirm measured display width/height mm and viewing distance before fullscreen feasibility.",
      );
      return;
    }
    const transition = fullscreenTransitionRef.current!;
    if (transition.isBusy() || fullscreenTransitionBusy) {
      setSaveNote(
        "Fullscreen transition still tearing down — wait a moment, then retry.",
      );
      return;
    }
    void (async () => {
      setFullscreenTransitionBusy(true);
      try {
        sessionRef.current.cancel();
        auditRef.current.cancel();
        stableRef.current.cancel();
        headPoseRef.current.cancel();
        fullscreenRef.current.cancel();
        wetSpikeRef.current.cancel();
        await restoreFeasibilityWindow();

        fullscreenRef.current.setPhysicalDisplay(physicalDisplay);
        const prep = fullscreenRef.current.beginPreparing();
        setFullscreenSession(prep);
        if (prep.phase !== "preparing") {
          setSaveNote(
            prep.message ?? "Could not prepare fullscreen feasibility.",
          );
          setRunMode("fullscreen");
          refreshSession();
          return;
        }
        setRunMode("fullscreen");
        setSaveNote(null);
        refreshSession();

        const outcome = await transition.runEntry();

        if (outcome.status === "cancelled") {
          setFullscreenSession(fullscreenRef.current.cancel());
          refreshSession();
          return;
        }
        if (outcome.status === "failed") {
          setFullscreenSession(fullscreenRef.current.cancel());
          setSaveNote(outcome.error);
          refreshSession();
          return;
        }

        const planeSnap = fullscreenRef.current.setPlane(outcome.frozenPlane);
        if (planeSnap.phase === "invalidated") {
          setFullscreenSession(planeSnap);
          await restoreFeasibilityWindow();
          setSaveNote(planeSnap.message);
          refreshSession();
          return;
        }
        const started = fullscreenRef.current.commitStart({
          frozenWindow: outcome.frozenWindow,
          frozenPlane: outcome.frozenPlane,
          devicePixelRatio: outcome.devicePixelRatio,
        });
        setFullscreenSession(started);
        if (
          started.phase === "invalidated" ||
          started.phase === "complete" ||
          started.phase === "cancelled"
        ) {
          await restoreFeasibilityWindow();
          setSaveNote(started.message);
        }
        refreshSession();
      } finally {
        setFullscreenTransitionBusy(false);
      }
    })();
  }

  function applySelectedEngineConfigToTracking(): void {
    // Live tracking + quick check always use C4 (Task 04.3e).
    const named = QUICK_CHECK_ENGINE_CONFIGS[0] ?? ENGINE_BENCHMARK_SUITE[0]!;
    trackingApi?.setInferenceIntervalMs(named.config.inferenceIntervalMs);
    trackingApi?.setMediapipeDownscale(
      named.config.mediapipeInput === "downscale_640x360",
    );
  }

  async function disposeGazeEngine(): Promise<void> {
    quickCheckActiveRef.current = false;
    trackingApi?.setLandmarkerPaused(false);
    const eng = gazeEngineRef.current;
    gazeEngineRef.current = null;
    if (eng) {
      await eng.dispose();
      setGazeEngineEpoch((n) => n + 1);
    }
  }

  function enterEyeswipeKeyboard(options: {
    mode: EyeSwipeMode;
    source: CalibrationSource;
    refreshMedianDeg: number | null;
    matrix: number[] | null;
  }): void {
    const eng = gazeEngineRef.current;
    if (eng && options.matrix) eng.setWetRefitMatrix(options.matrix);
    setEyeswipeCalibSource(options.source);
    setEyeswipeRefreshMedianDeg(options.refreshMedianDeg);
    pendingSavedCalibRef.current = pendingSavedCalibRef.current
      ? {
          ...pendingSavedCalibRef.current,
          wetRefitMatrix: options.matrix
            ? ([
                options.matrix[0]!,
                options.matrix[1]!,
                options.matrix[2]!,
                options.matrix[3]!,
                options.matrix[4]!,
                options.matrix[5]!,
              ] as SavedKeyboardCalibrationV1["wetRefitMatrix"])
            : pendingSavedCalibRef.current.wetRefitMatrix,
          refreshMedianDeg: options.refreshMedianDeg,
        }
      : pendingSavedCalibRef.current;
    eyeswipeAfterCalibRef.current = null;

    if (
      options.mode === "swipe_lab" ||
      options.mode === "swipe_lab_v2" ||
      options.mode === "glance_lab"
    ) {
      const plane = wetSpikeSession.frozenPlane ?? eyeswipePlane;
      const gate =
        options.mode === "glance_lab"
          ? glanceLabFullscreenGate(plane, eyeswipeFrozenWindowRef.current)
          : swipeLabFullscreenGate(plane, eyeswipeFrozenWindowRef.current);
      if (!gate.ok) {
        setSaveNote(
          gate.reason ??
            (options.mode === "glance_lab"
              ? "Glance lab needs fullscreen"
              : "Swipe lab needs fullscreen"),
        );
        setEyeswipeMode(null);
        setRunMode("calibration");
        void disposeGazeEngine();
        void restoreFeasibilityWindow();
        return;
      }
    }

    if (options.mode === "glance_lab" || options.mode === "swipe_lab_v2") {
      const med = irisMedian(glanceIrisPxSamplesRef.current);
      setGlanceIrisPxCal(med);
    }
    if (options.mode === "swipe_lab_v2") {
      const medQ = medianSessionQuality(glanceQualitySamplesRef.current);
      setSessionQualityBaseline(
        medQ
          ? {
              ...medQ,
              distanceMm: physicalDisplay.viewingDistanceMm,
            }
          : {
              faceCentreNormX: null,
              faceCentreNormY: null,
              distanceMm: physicalDisplay.viewingDistanceMm,
              yawDeg: null,
              pitchDeg: null,
              eyeBrightness: null,
              eyeContrast: null,
            },
      );
    } else {
      setSessionQualityBaseline(null);
    }

    setEyeswipeMode(options.mode);
    setRunMode("eyeswipe");
    setRefreshSnap(null);
    refreshSessionRef.current = null;
    setRecalibratePromptMedian(null);
    setSaveNote(
      options.mode === "typing_test"
        ? "Typing test: 3 practice + 15 scored phrases. Look at ↵ to submit."
        : options.mode === "swipe_lab"
          ? options.source === "saved+refresh"
            ? "Swipe lab ready (saved calibration + refresh)."
            : "Swipe lab ready (25-dot calib)."
          : options.mode === "swipe_lab_v2"
            ? "Swipe lab v2 ready (fresh 25-dot calib + glance check)."
            : options.mode === "glance_lab"
              ? "Glance lab ready (fresh 25-dot calib)."
              : options.source === "saved+refresh"
                ? "Eye-swipe keyboard ready (saved calibration + refresh)."
                : "Eye-swipe keyboard ready (25-dot calib).",
    );
  }

  const finishCalibrationRefresh = useEffectEvent(
    (snap: CalibrationRefreshSnapshot) => {
      if (snap.phase !== "done" || !snap.updatedMatrix) return;
      const mode = pendingEyeswipeModeRef.current ?? "free";
      if (snap.needsRecalibratePrompt) {
        setRecalibratePromptMedian(snap.medianErrDeg);
        setEyeswipeRefreshMedianDeg(snap.medianErrDeg);
        return;
      }
      enterEyeswipeKeyboard({
        mode,
        source: "saved+refresh",
        refreshMedianDeg: snap.medianErrDeg,
        matrix: snap.updatedMatrix,
      });
    },
  );
  useEffect(() => {
    finishCalibrationRefreshRef.current = finishCalibrationRefresh;
  });

  // After eyeswipe/quick calib: apply wet_refit and enter keyboard mode.
  useEffect(() => {
    const pending = eyeswipeAfterCalibRef.current;
    if (!pending) return;
    if (runMode !== "wetspike") return;
    if (wetSpikeSession.phase !== "complete" || !wetSpikeSession.bundle) return;
    const eng = gazeEngineRef.current;
    const matrix = wetSpikeSession.bundle.wetRefitMatrix;
    if (eng && matrix) eng.setWetRefitMatrix(matrix);
    if (matrix && matrix.length === 6 && wetSpikeSession.frozenPlane) {
      pendingSavedCalibRef.current = buildSavedKeyboardCalibration({
        wetRefitMatrix: matrix,
        plane: wetSpikeSession.frozenPlane,
        physical: physicalDisplay,
        camera: {
          widthPx: metrics.cameraWidth,
          heightPx: metrics.cameraHeight,
        },
        appVersion: import.meta.env.VITE_APP_VERSION ?? "0.1.0",
        keyboardCheckMedianDeg: null,
        refreshMedianDeg: null,
      });
    }
    const t = window.setTimeout(() => {
      enterEyeswipeKeyboard({
        mode: pending,
        source: "full",
        refreshMedianDeg: null,
        matrix,
      });
    }, 0);
    return () => window.clearTimeout(t);
  }, [
    runMode,
    wetSpikeSession.phase,
    wetSpikeSession.bundle,
    wetSpikeSession.frozenPlane,
    physicalDisplay,
    metrics.cameraWidth,
    metrics.cameraHeight,
  ]);

  async function beginRefreshWithSaved(
    saved: SavedKeyboardCalibrationV1,
    mode: EyeSwipeMode,
    frozen: {
      plane: PlaneBounds;
      window: WindowGeometrySnapshot;
      dpr: number;
    },
  ): Promise<void> {
    const named = QUICK_CHECK_ENGINE_CONFIGS[0] ?? ENGINE_BENCHMARK_SUITE[0]!;
    const engine = new GazeEngine({ config: named.config });
    await engine.init();
    engine.setWetRefitMatrix([...saved.wetRefitMatrix]);
    gazeEngineRef.current = engine;
    quickCheckActiveRef.current = true;
    setGazeEngineEpoch((n) => n + 1);
    trackingApi?.setLandmarkerPaused(true);
    trackingApi?.setCaptureMode(false);

    const angularCtx = buildAngularGeometryContext({
      physical: physicalDisplay,
      frozen: {
        window: frozen.window,
        plane: frozen.plane,
        camera: { widthPx: metrics.cameraWidth, heightPx: metrics.cameraHeight },
        devicePixelRatio: frozen.dpr,
      },
    });
    const session = new CalibrationRefreshSession({
      matrix: [...saved.wetRefitMatrix],
      plane: { left: 0, top: 0, width: frozen.plane.width, height: frozen.plane.height },
      ctx: angularCtx,
    });
    refreshSessionRef.current = session;
    refreshFinishedRef.current = false;
    pendingEyeswipeModeRef.current = mode;
    pendingSavedCalibRef.current = saved;
    setEyeswipeCalibSource("saved+refresh");
    setRefreshSnap(session.getSnapshot());
    setRunMode("calib_refresh");
    setSaveNote("Calibration refresh: look at each target (auto-advance).");
  }

  function onStartWetSpike(
    protocolKind: "drift" | "legacy" | "quick" | "eyeswipe" = "drift",
  ) {
    if (!trackingLive) {
      setSaveNote("Start landmark tracking before WebEyeTrack spike.");
      return;
    }
    const policy = assessDisplayPolicy();
    if (!policy.supported) {
      setSaveNote(policy.reason);
      return;
    }
    if (!physicalDisplay.confirmed) {
      setSaveNote(
        "Confirm measured display width/height mm and viewing distance before WebEyeTrack spike.",
      );
      return;
    }
    if (!trackingVideoEl) {
      setSaveNote("Live camera element unavailable for frame capture.");
      return;
    }
    const transition = fullscreenTransitionRef.current!;
    if (transition.isBusy() || fullscreenTransitionBusy) {
      setSaveNote(
        "Fullscreen transition still tearing down — wait a moment, then retry.",
      );
      return;
    }
    void (async () => {
      setFullscreenTransitionBusy(true);
      try {
        sessionRef.current.cancel();
        auditRef.current.cancel();
        stableRef.current.cancel();
        headPoseRef.current.cancel();
        fullscreenRef.current.cancel();
        wetSpikeRef.current.cancel();
        await disposeGazeEngine();
        await restoreFeasibilityWindow();

        // One session instance from preparing → finish (do not replace after markPreparing).
        wetSpikeRef.current = new WebEyeTrackSpikeSession({
          nowMs: monotonicNow,
          appGitSha: import.meta.env.VITE_GIT_SHA ?? "unknown",
          protocolKind,
        });
        const prep = wetSpikeRef.current.markPreparing();
        setWetSpikeSession(prep);
        setRunMode("wetspike");
        setSaveNote(null);
        refreshSession();
        // Drop focus from Start / other panel controls so Space cannot re-click them.
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }

        const outcome = await transition.runEntry();

        if (outcome.status === "cancelled") {
          setWetSpikeSession(wetSpikeRef.current.cancel());
          refreshSession();
          return;
        }
        if (outcome.status === "failed") {
          setWetSpikeSession(wetSpikeRef.current.cancel());
          setSaveNote(outcome.error);
          refreshSession();
          return;
        }

        const frozen: FrozenDisplayGeometry = {
          window: outcome.frozenWindow,
          plane: outcome.frozenPlane,
          camera: { widthPx: metrics.cameraWidth, heightPx: metrics.cameraHeight },
          devicePixelRatio: outcome.devicePixelRatio,
        };
        eyeswipeFrozenWindowRef.current = outcome.frozenWindow;
        setEyeswipeFrozenWindow(outcome.frozenWindow);
        const angularCtx = buildAngularGeometryContext({
          physical: physicalDisplay,
          frozen,
        });
        applySelectedEngineConfigToTracking();

        // Glance lab / swipe lab v2: prefer 1920×1080, fall back to 1280×720.
        if (
          eyeswipeAfterCalibRef.current === "glance_lab" ||
          eyeswipeAfterCalibRef.current === "swipe_lab_v2"
        ) {
          glanceIrisPxSamplesRef.current = [];
          glanceQualitySamplesRef.current = [];
          setGlanceIrisPxCal(null);
          setSessionQualityBaseline(null);
          const track =
            trackingVideoEl?.srcObject instanceof MediaStream
              ? trackingVideoEl.srcObject.getVideoTracks()[0]
              : null;
          const res = await preferCameraResolution(track);
          if (res) {
            setGlanceCameraSize({ width: res.width, height: res.height });
            setCameraTrackFrameRate(res.frameRate ?? null);
          } else {
            setGlanceCameraSize({
              width: metrics.cameraWidth,
              height: metrics.cameraHeight,
            });
            setCameraTrackFrameRate(null);
          }
        }

        // Eye-swipe with a matching saved calib → 5-dot refresh (Task 05.3i).
        // Glance lab / swipe lab v2 always run a fresh 25-dot calib.
        if (protocolKind === "eyeswipe") {
          const mode = eyeswipeAfterCalibRef.current ?? "free";
          if (mode !== "glance_lab" && mode !== "swipe_lab_v2") {
            const saved = await loadKeyboardCalibration();
            const live = {
              plane: outcome.frozenPlane,
              physical: physicalDisplay,
              camera: {
                widthPx: metrics.cameraWidth,
                heightPx: metrics.cameraHeight,
              },
            };
            if (saved && geometryMatchesSaved(saved, live)) {
              await beginRefreshWithSaved(saved, mode, {
                plane: outcome.frozenPlane,
                window: outcome.frozenWindow,
                dpr: outcome.devicePixelRatio,
              });
              setWetSpikeSession((prev) => ({
                ...prev,
                frozenPlane: outcome.frozenPlane,
                phase: "complete",
              }));
              refreshSession();
              return;
            }
          }
          setEyeswipeCalibSource("full");
          setEyeswipeRefreshMedianDeg(null);
          pendingSavedCalibRef.current = null;
        }

        if (protocolKind === "quick" || protocolKind === "eyeswipe") {
          const named = QUICK_CHECK_ENGINE_CONFIGS[0] ?? ENGINE_BENCHMARK_SUITE[0]!;
          // Swipe-lab v2 crop A/B (Task 05.6f); default on for ≥27 Hz.
          const config = {
            ...named.config,
            cropReadback:
              eyeswipeAfterCalibRef.current === "swipe_lab_v2"
                ? swipeLabV2CropReadbackRef.current
                : named.config.cropReadback,
          };
          const engine = new GazeEngine({ config });
          const status = await engine.init();
          gazeEngineRef.current = engine;
          quickCheckActiveRef.current = true;
          setGazeEngineEpoch((n) => n + 1);
          trackingApi?.setLandmarkerPaused(true);
          trackingApi?.setCaptureMode(false);
          wetSpikeRef.current.setEngineFactory(async () =>
            makeGazeEngineWetBridge(engine),
          );
          wetSpikeRef.current.setEngineConfigMeta(named.id, config);
          setSaveNote(
            `${protocolKind === "eyeswipe" ? "Eye-swipe calib" : "Quick check"} on ${named.id} (delegate=${status.delegateUsed}` +
              `${status.workerActive ? ", wet-worker" : ""}` +
              `${config.cropReadback ? ", crop" : ""})`,
          );
        } else {
          trackingApi?.setCaptureMode(true);
        }

        const snap = await wetSpikeRef.current.loadAndStart({
          seed: Date.now() >>> 0,
          maxPoints: SPIKE_MAX_POINTS,
          frozenPlane: outcome.frozenPlane,
          frozenWindow: outcome.frozenWindow,
          frozenCamera: { widthPx: metrics.cameraWidth, heightPx: metrics.cameraHeight },
          frozenDpr: outcome.devicePixelRatio,
          physicalDisplay,
          angularCtx,
          protocolKind,
        });
        setWetSpikeSession(snap);
        // Success path is instructions (Space → calibration). Anything else is a failure.
        if (snap.phase !== "instructions" && snap.phase !== "calibration") {
          trackingApi?.setCaptureMode(false);
          trackingApi?.setLandmarkerPaused(false);
          await disposeGazeEngine();
          setSaveNote(snap.message || snap.lastErrorMessage || "Spike start failed.");
          await restoreFeasibilityWindow();
          refreshSession();
          return;
        }
        refreshSession();
      } catch (err) {
        trackingApi?.setCaptureMode(false);
        trackingApi?.setLandmarkerPaused(false);
        await disposeGazeEngine();
        const msg = (err instanceof Error ? err.message : String(err)).slice(0, 200);
        setWetSpikeSession(wetSpikeRef.current.getSnapshot());
        setSaveNote(msg);
        await restoreFeasibilityWindow();
      } finally {
        setFullscreenTransitionBusy(false);
      }
    })();
  }

  function onCancel() {
    if (runMode === "audit") {
      auditRef.current.cancel();
    } else if (runMode === "stable") {
      stableRef.current.cancel();
    } else if (runMode === "headpose") {
      headPoseRef.current.cancel();
    } else if (runMode === "fullscreen") {
      fullscreenTransitionRef.current?.requestCancel();
      fullscreenRef.current.cancel();
      wetSpikeRef.current.cancel();
      void restoreFeasibilityWindow();
    } else if (runMode === "wetspike") {
      fullscreenTransitionRef.current?.requestCancel();
      wetSpikeRef.current.cancel();
      trackingApi?.setCaptureMode(false);
      void disposeGazeEngine();
      void restoreFeasibilityWindow();
    } else if (runMode === "calib_refresh") {
      refreshSessionRef.current = null;
      setRefreshSnap(null);
      setRecalibratePromptMedian(null);
      void disposeGazeEngine();
      void restoreFeasibilityWindow();
      setRunMode("calibration");
    } else {
      sessionRef.current.cancel();
    }
    refreshSession();
  }

  function onRetry() {
    if (runMode === "audit") {
      auditRef.current.retryPoint();
    } else if (runMode === "stable") {
      stableRef.current.retryPoint();
    } else if (runMode === "headpose") {
      headPoseRef.current.retryPoint();
    } else if (runMode === "fullscreen") {
      fullscreenRef.current.retryPoint();
    } else if (runMode === "wetspike") {
      // no-op for timeout skips in this protocol
    } else {
      sessionRef.current.retryPoint();
    }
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

  async function onDeleteSavedKeyboardCalibration() {
    await deleteKeyboardCalibration();
    pendingSavedCalibRef.current = null;
    setSaveNote("Saved eye-swipe keyboard calibration deleted.");
  }

  function onKeyboardAccuracyComplete(medianDeg: number | null) {
    const plane = wetSpikeSession.frozenPlane ?? eyeswipePlane;
    const matrix =
      pendingSavedCalibRef.current?.wetRefitMatrix ??
      wetSpikeSession.bundle?.wetRefitMatrix ??
      null;
    if (!matrix || matrix.length !== 6) return;
    const payload = buildSavedKeyboardCalibration({
      wetRefitMatrix: matrix,
      plane,
      physical: physicalDisplay,
      camera: {
        widthPx: metrics.cameraWidth,
        heightPx: metrics.cameraHeight,
      },
      appVersion: import.meta.env.VITE_APP_VERSION ?? "0.1.0",
      keyboardCheckMedianDeg: medianDeg,
      refreshMedianDeg: eyeswipeRefreshMedianDeg,
    });
    void saveKeyboardCalibration(payload)
      .then(() => {
        pendingSavedCalibRef.current = payload;
        setSaveNote(
          medianDeg != null
            ? `Keyboard calibration saved (G/Q/M median ${medianDeg.toFixed(2)}°).`
            : "Keyboard calibration saved.",
        );
      })
      .catch((err) => {
        setSaveNote(
          err instanceof Error
            ? `Save failed: ${err.message}`
            : "Save failed.",
        );
      });
  }

  const active =
    runMode === "audit"
      ? isCollectingPhase(auditSession.phase)
      : runMode === "stable"
        ? isCollectingPhase(stableSession.phase)
        : runMode === "headpose"
          ? isCollectingPhase(headPoseSession.phase)
          : runMode === "fullscreen"
            ? isFullscreenPresenting(fullscreenSession.phase)
            : runMode === "wetspike"
              ? isWetSpikeOverlayActive(wetSpikeSession.phase)
              : runMode === "eyeswipe" || runMode === "calib_refresh"
                ? true
            : isCollectingPhase(session.phase);

  const experimentNeedsRestart =
    (runMode === "audit" && auditSession.phase === "invalidated") ||
    (runMode === "stable" && stableSession.phase === "invalidated") ||
    (runMode === "headpose" && headPoseSession.phase === "invalidated") ||
    (runMode === "fullscreen" && fullscreenSession.phase === "invalidated") ||
    (runMode === "wetspike" && wetSpikeSession.phase === "invalidated");

  const experimentUi =
    runMode === "audit"
      ? auditSession
      : runMode === "stable"
        ? stableSession
        : runMode === "headpose"
          ? headPoseSession
          : runMode === "fullscreen"
            ? fullscreenSession
            : runMode === "wetspike"
              ? wetSpikeSession
            : null;

  const planeTargets =
    experimentUi && (active || experimentUi.targets.length)
      ? experimentUi.targets
      : session.targets;
  const planeIndex = experimentUi ? experimentUi.index : session.index;
  const planeCurrent = experimentUi ? experimentUi.current : session.current;
  const planeCollected = experimentUi
    ? experimentUi.collected
    : session.collected;
  const planeNeeded = experimentUi ? experimentUi.needed : session.needed;
  const planeSettle = experimentUi
    ? experimentUi.settleRemainingMs
    : session.settleRemainingMs;
  const planePhase = experimentUi ? experimentUi.phase : session.phase;
  const planeProgress = experimentUi ? experimentUi.progress : session.progress;
  const planeMessage = experimentUi ? experimentUi.message : session.message;
  const planeRejects = experimentUi
    ? experimentUi.rejectedForPoint
    : session.rejectedForPoint;

  return (
    <section className="panel calibration-panel" aria-labelledby="calibration-heading">
      <h2 id="calibration-heading">Gaze calibration</h2>
      <p className="panel-copy">
        Guided 9-point personalization with settling time, spaced samples, and
        fixation stability checks. Mapping is <strong>same-window Settings research
        only</strong> — floating-keyboard / desktop-global mapping is unsupported.
        Keep the calibration plane still during a run; moving it after fitting can
        invalidate physical alignment. Heuristic quality ≠ calibrated confidence;
        uncertainty stays null.
      </p>

      {displayNote ? (
        <p className="error-text" role="alert">
          {displayNote}
        </p>
      ) : (
        <p className="fine-print">
          Single-display · Settings-local CSS coords · not the floating keyboard window
        </p>
      )}

      {runMode === "fullscreen" || !active ? (
        <div className="physical-display-row" role="group" aria-label="Physical display">
          <label className="fit-config-field">
            <span className="fine-print">Display W (mm)</span>
            <input
              type="number"
              min={50}
              step={1}
              value={physicalDisplay.widthMm}
              disabled={active}
              onChange={(e) =>
                setPhysicalDisplay((p) => ({
                  ...p,
                  widthMm: Number(e.target.value),
                  confirmed: false,
                }))
              }
            />
          </label>
          <label className="fit-config-field">
            <span className="fine-print">Display H (mm)</span>
            <input
              type="number"
              min={50}
              step={1}
              value={physicalDisplay.heightMm}
              disabled={active}
              onChange={(e) =>
                setPhysicalDisplay((p) => ({
                  ...p,
                  heightMm: Number(e.target.value),
                  confirmed: false,
                }))
              }
            />
          </label>
          <label className="fit-config-field">
            <span className="fine-print">Viewing distance (mm)</span>
            <input
              type="number"
              min={100}
              step={10}
              value={physicalDisplay.viewingDistanceMm}
              disabled={active}
              onChange={(e) =>
                setPhysicalDisplay((p) => ({
                  ...p,
                  viewingDistanceMm: Number(e.target.value),
                  confirmed: false,
                }))
              }
            />
          </label>
          <button
            type="button"
            className="ghost-btn"
            disabled={active}
            onClick={() => void onDeleteSavedKeyboardCalibration()}
          >
            Delete saved keyboard calibration
          </button>
          <label className="fit-config-field">
            <span className="fine-print">Key width (mm, optional)</span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={physicalDisplay.keyWidthMm ?? ""}
              disabled={active}
              onChange={(e) =>
                setPhysicalDisplay((p) => ({
                  ...p,
                  keyWidthMm: e.target.value === "" ? null : Number(e.target.value),
                  confirmed: false,
                }))
              }
            />
          </label>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={physicalDisplay.confirmed}
              disabled={active}
              onChange={(e) =>
                setPhysicalDisplay((p) => ({
                  ...p,
                  confirmed: e.target.checked,
                }))
              }
            />
            Confirm measured physical geometry
          </label>
        </div>
      ) : null}

      <div
        ref={planeRef}
        className={`calibration-plane${active ? " calibration-plane--active" : ""}${
          shouldUseFullscreenCalibrationPlane(runMode, active)
            ? " calibration-plane--fullscreen"
            : ""
        }`}
        aria-label="Calibration fixation plane"
      >
        {(runMode === "fullscreen" || runMode === "wetspike") && active ? (
          <>
            {runMode === "wetspike" && isWetSpikeDotOnlyPhase(planePhase) && planeCurrent ? (
              <span
                className="calibration-target is-current calibration-target--dot-only"
                data-testid="wetspike-dot"
                style={{
                  left: `${planeCurrent.x * 100}%`,
                  top: `${planeCurrent.y * 100}%`,
                }}
                aria-hidden
              >
                <span className="calibration-target-dot" />
              </span>
            ) : null}
            {runMode === "wetspike" &&
            (planePhase === "instructions" ||
              planePhase === "preparing" ||
              planePhase === "break" ||
              planePhase === "break_ready" ||
              planePhase === "analyzing") ? (
              <div className="fullscreen-cue" role="status" data-testid="wetspike-info-cue">
                {planePhase === "break" || planePhase === "break_ready" ? (
                  <>
                    <p className="fullscreen-cue-title">{WET_SPIKE_BREAK_TEXT}</p>
                    <p className="fullscreen-cue-feedback">
                      {planePhase === "break"
                        ? `${(wetSpikeSession.breakRemainingMs / 1000).toFixed(0)}s`
                        : WET_SPIKE_BREAK_CONTINUE_TEXT}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="fullscreen-cue-title">
                      {planePhase === "instructions"
                        ? WET_SPIKE_INSTRUCTION_TEXT
                        : planePhase === "analyzing"
                          ? `Analyzing · ${Math.round(planeProgress * 100)}%`
                          : "Preparing fullscreen…"}
                    </p>
                    {planePhase !== "instructions" ? (
                      <>
                        <p className="fullscreen-cue-diag">
                          {formatWetSpikeDiagnostics({
                            backend: wetSpikeSession.tfjsBackend,
                            accepted: wetSpikeSession.acceptedTotal,
                            noFace: wetSpikeSession.counts.noFace,
                            closedEye: wetSpikeSession.counts.closedEye,
                            droppedBusy: wetSpikeSession.counts.droppedBusy,
                            engineErrors: wetSpikeSession.counts.engineErrors,
                          })}
                        </p>
                        {wetSpikeSession.lastErrorMessage ? (
                          <p className="fullscreen-cue-error" role="alert">
                            {wetSpikeSession.lastErrorMessage}
                          </p>
                        ) : null}
                      </>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
            {runMode === "fullscreen" && planeCurrent ? (
              <>
                <span
                  className="calibration-target is-current calibration-target--dot-only"
                  style={{
                    left: `${planeCurrent.x * 100}%`,
                    top: `${planeCurrent.y * 100}%`,
                  }}
                  aria-hidden
                >
                  <span className="calibration-target-dot" />
                </span>
                <div className="fullscreen-cue" role="status">
                  <p className="fullscreen-cue-title">
                    {planePhase === "preparing"
                      ? "Preparing fullscreen…"
                      : planePhase === "settling"
                        ? `Settle ${(planeSettle / 1000).toFixed(1)}s · ${Math.round(planeProgress * 100)}%`
                        : planePhase === "point_failed"
                          ? "Point failed — retry"
                          : `Fixate · ${planeCollected}/${planeNeeded}`}
                  </p>
                  {planeCurrent.headCue ? (
                    <p className="fullscreen-cue-pose">{planeCurrent.headCue}</p>
                  ) : null}
                  {fullscreenSession.poseFeedback ? (
                    <p className="fullscreen-cue-feedback">
                      {fullscreenSession.poseFeedback.message}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}
            {runMode === "fullscreen" && planePhase === "preparing" && !planeCurrent ? (
              <div className="fullscreen-cue" role="status">
                <p className="fullscreen-cue-title">Preparing fullscreen…</p>
              </div>
            ) : null}
            <div
              className={`fullscreen-overlay-controls${
                runMode === "wetspike" ? " fullscreen-overlay-controls--wetspike" : ""
              }`}
            >
              <button
                type="button"
                className={`ghost-btn${
                  runMode === "wetspike" ? " ghost-btn--dim-cancel" : ""
                }`}
                onClick={onCancel}
              >
                Cancel
              </button>
              {runMode === "fullscreen" ? (
                <>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={onRetry}
                    disabled={fullscreenSession.phase !== "point_failed"}
                  >
                    Retry point
                  </button>
                  <span className="fullscreen-overlay-progress">
                    {Math.round(planeProgress * 100)}%
                  </span>
                </>
              ) : null}
              {runMode === "wetspike" &&
              (planePhase === "analyzing" ||
                planePhase === "instructions" ||
                planePhase === "preparing") ? (
                <span className="fullscreen-overlay-progress">
                  {Math.round(planeProgress * 100)}%
                </span>
              ) : null}
            </div>
          </>
        ) : (
          <>
            {planeTargets.map((t) => {
              const isCurrent = planeCurrent?.id === t.id && active;
              const done =
                planeTargets.findIndex((x) => x.id === t.id) < planeIndex;
              return (
                <span
                  key={t.id}
                  className={`calibration-target${isCurrent ? " is-current" : ""}${done ? " is-done" : ""}${t.validationOnly ? " is-validation" : ""}${t.revisitOf ? " is-revisit" : ""}`}
                  style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }}
                  aria-hidden={!isCurrent}
                >
                  <span className="calibration-target-dot" />
                  {isCurrent ? (
                    <span className="calibration-target-label">
                      {planePhase === "settling"
                        ? `Settle ${(planeSettle / 1000).toFixed(1)}s`
                        : `Fixate · ${planeCollected}/${planeNeeded}`}
                      {t.revisitOf ? " · revisit" : ""}
                      {t.headCue ? ` · ${t.headCue}` : ""}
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
          </>
        )}
      </div>

      <div
        className="calibration-progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(planeProgress * 100)}
        role="progressbar"
      >
        <div
          className="calibration-progress-bar"
          style={{ width: `${planeProgress * 100}%` }}
        />
      </div>

      <div className="fit-config-row" role="group" aria-label="Calibration fit configuration">
        <label className="fit-config-field">
          <span className="fine-print">Basis</span>
          <select
            value={fitBasis}
            disabled={active}
            onChange={(e) =>
              setFitBasis(e.target.value === "affine" ? "affine" : "polynomial")
            }
            aria-label="Ridge basis"
          >
            <option value="polynomial">Polynomial (default)</option>
            <option value="affine">Affine</option>
          </select>
        </label>
        <label className="fit-config-field">
          <span className="fine-print">Ridge λ</span>
          <select
            value={String(fitLambda)}
            disabled={active}
            onChange={(e) => setFitLambda(Number(e.target.value))}
            aria-label="Ridge lambda"
          >
            {FIT_LAMBDA_CHOICES.map((λ) => (
              <option key={λ} value={λ}>
                {λ === DEFAULT_FIT_CONFIG.ridgeLambda ? `${λ} (default)` : String(λ)}
              </option>
            ))}
          </select>
        </label>
        <label className="fit-config-field">
          <span className="fine-print">Features</span>
          <select
            value={fitSubset}
            disabled={active}
            onChange={(e) => {
              const v = e.target.value;
              setFitSubset(
                v === "iris" || v === "head" || v === "combined" ? v : "combined",
              );
            }}
            aria-label="Feature subset"
          >
            {FEATURE_SUBSET_CHOICES.map((s) => (
              <option key={s} value={s}>
                {s === DEFAULT_FIT_CONFIG.featureSubset ? `${s} (default)` : s}
              </option>
            ))}
          </select>
        </label>
        <p className="fine-print fit-config-note">
          Applied to the actual fit ({formatFitConfig(selectedFitConfig())}). Pick
          basis/λ/subset from fit-target CV (eligible folds only). Held-out scores are
          exploratory — re-validate on a fresh Run B trial.
        </p>
      </div>

      <div className="button-row">
        <button
          type="button"
          className="primary-btn"
          onClick={onStart}
          disabled={active || !trackingLive}
        >
          {active && runMode === "calibration"
            ? "Calibrating…"
            : model
              ? "Recalibrate"
              : "Start calibration"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={onStartAudit}
          disabled={active || !trackingLive}
        >
          {active && runMode === "audit" ? "Auditing…" : "Start signal audit"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={onStartStable}
          disabled={active || !trackingLive}
        >
          {active && runMode === "stable"
            ? "Stable gaze…"
            : "Start stable gaze"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={onStartHeadPose}
          disabled={active || !trackingLive}
        >
          {active && runMode === "headpose"
            ? "Head pose…"
            : "Start head-pose"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={onStartFullscreen}
          disabled={active || !trackingLive || fullscreenTransitionBusy}
        >
          {active && runMode === "fullscreen"
            ? "Fullscreen…"
            : fullscreenTransitionBusy
              ? "Fullscreen teardown…"
              : "Start fullscreen feasibility"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => onStartWetSpike("drift")}
          disabled={active || !trackingLive || fullscreenTransitionBusy}
        >
          {active && runMode === "wetspike"
            ? "WebEyeTrack spike…"
            : fullscreenTransitionBusy
              ? "Fullscreen teardown…"
              : "Start drift session (Task 04.2)"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => onStartWetSpike("legacy")}
          disabled={active || !trackingLive || fullscreenTransitionBusy}
        >
          {fullscreenTransitionBusy
            ? "Fullscreen teardown…"
            : "Start legacy spike (2-pass)"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => onStartWetSpike("quick")}
          disabled={active || !trackingLive || fullscreenTransitionBusy || engineBenchRunning}
        >
          {active && runMode === "wetspike"
            ? "Quick check…"
            : "Quick check C4 (calib + 1 val)"}
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            eyeswipeAfterCalibRef.current = "free";
            onStartWetSpike("eyeswipe");
          }}
          disabled={active || !trackingLive || fullscreenTransitionBusy || engineBenchRunning}
        >
          Eye-swipe keyboard
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            eyeswipeAfterCalibRef.current = "typing_test";
            onStartWetSpike("eyeswipe");
          }}
          disabled={active || !trackingLive || fullscreenTransitionBusy || engineBenchRunning}
        >
          G4 typing test
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            eyeswipeAfterCalibRef.current = "swipe_lab";
            onStartWetSpike("eyeswipe");
          }}
          disabled={active || !trackingLive || fullscreenTransitionBusy || engineBenchRunning}
        >
          Swipe lab
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            eyeswipeAfterCalibRef.current = "swipe_lab_v2";
            onStartWetSpike("eyeswipe");
          }}
          disabled={active || !trackingLive || fullscreenTransitionBusy || engineBenchRunning}
        >
          Swipe lab v2
        </button>
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 12,
            opacity: 0.85,
          }}
        >
          <input
            type="checkbox"
            checked={swipeLabV2CropReadback}
            disabled={active || engineBenchRunning}
            onChange={(e) => {
              const on = e.target.checked;
              setSwipeLabV2CropReadback(on);
              swipeLabV2CropReadbackRef.current = on;
            }}
          />
          Crop readback (on/off)
        </label>
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 12,
            opacity: 0.85,
          }}
        >
          Keyboard width:
          <select
            value={swipeLabV2KeyboardWidthMode}
            disabled={active || engineBenchRunning}
            onChange={(e) => {
              const mode =
                e.target.value === "full" ? "full" : "pct60";
              setSwipeLabV2KeyboardWidthMode(mode);
            }}
            aria-label="Keyboard width: 60% / full"
          >
            <option value="pct60">60%</option>
            <option value="full">full</option>
          </select>
        </label>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            eyeswipeAfterCalibRef.current = "glance_lab";
            onStartWetSpike("eyeswipe");
          }}
          disabled={active || !trackingLive || fullscreenTransitionBusy || engineBenchRunning}
        >
          Glance lab
        </button>
        <button type="button" className="ghost-btn" onClick={onCancel} disabled={!active}>
          Cancel
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={onRetry}
          disabled={
            runMode === "audit"
              ? auditSession.phase !== "point_failed"
              : runMode === "stable"
                ? stableSession.phase !== "point_failed"
                : runMode === "headpose"
                  ? headPoseSession.phase !== "point_failed"
                  : runMode === "fullscreen"
                    ? fullscreenSession.phase !== "point_failed"
                    : runMode === "wetspike"
                      ? true
                    : session.phase !== "point_failed"
          }
        >
          Retry point
        </button>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={includeExtras}
            disabled={
              active ||
              runMode === "audit" ||
              runMode === "stable" ||
              runMode === "headpose" ||
              runMode === "fullscreen"
            }
            onChange={(e) => setIncludeExtras(e.target.checked)}
          />
          Extra fit points
        </label>
      </div>
      <p className="fine-print">
        Fullscreen feasibility freezes window/DPR/camera geometry, measures 10s
        iris jitter/drift, and compares UV-only vs UV+yaw/pitch on pose-diverse
        train (corrected YXZ pose). Test/val never enter fit/norm; no λ sweep.
      </p>
      {experimentNeedsRestart ? (
        <p className="error-text" role="alert">
          {planeMessage ??
            (runMode === "fullscreen"
              ? "Fullscreen feasibility invalidated — click Start fullscreen feasibility to restart."
              : runMode === "wetspike"
                ? "WebEyeTrack spike invalidated — click Start WebEyeTrack spike to restart."
              : runMode === "headpose"
                ? "Head-pose invalidated — click Start head-pose to restart."
                : runMode === "stable"
                  ? "Stable gaze invalidated — click Start stable gaze to restart."
                  : "Signal audit invalidated — click Start signal audit to restart.")}
        </p>
      ) : null}

      {planeMessage ? (
        <p
          className={
            planePhase === "point_failed" ||
            (runMode === "calibration" && session.planeDriftWarning) ||
            (runMode === "wetspike" && !!wetSpikeSession.lastErrorMessage)
              ? "error-text"
              : "fine-print"
          }
          role="status"
        >
          {planeMessage}
          {planePhase === "point_collecting" && planeCurrent
            ? ` · rejected this point: ${planeRejects}`
            : null}
        </p>
      ) : null}
      {runMode === "wetspike" &&
      active &&
      !isWetSpikeDotOnlyPhase(wetSpikeSession.phase) ? (
        <p className="fine-print" role="status">
          {formatWetSpikeDiagnostics({
            backend: wetSpikeSession.tfjsBackend,
            accepted: wetSpikeSession.acceptedTotal,
            noFace: wetSpikeSession.counts.noFace,
            closedEye: wetSpikeSession.counts.closedEye,
            droppedBusy: wetSpikeSession.counts.droppedBusy,
            engineErrors: wetSpikeSession.counts.engineErrors,
          })}
          {wetSpikeSession.lastErrorMessage
            ? ` · last error: ${wetSpikeSession.lastErrorMessage}`
            : null}
        </p>
      ) : null}
      {runMode === "calibration" && session.planeDriftWarning && !session.message ? (
        <p className="warn-text" role="status">
          Calibration plane moved after fitting. Recalibrate before trusting gaze
          alignment — refreshing CSS bounds does not preserve physical calibration.
        </p>
      ) : null}

      {session.report ? (
        <pre className="accuracy-report" aria-label="Accuracy report">
          Fit config: {formatFitConfig(session.fitConfig)}
          {"\n"}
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

      {runMode === "calibration" && session.diagnostics ? (
        <DiagnosticsPanel
          diagnostics={session.diagnostics}
          accuracy={session.report}
        />
      ) : null}

      {auditSession.audit ? (
        <SignalAuditPanel audit={auditSession.audit} />
      ) : null}

      {stableSession.bundle ? (
        <StableGazePanel bundle={stableSession.bundle} />
      ) : null}

      {headPoseSession.bundle ? (
        <HeadPosePanel bundle={headPoseSession.bundle} />
      ) : null}

      {fullscreenSession.bundle ? (
        <FullScreenFeasibilityPanel bundle={fullscreenSession.bundle} />
      ) : null}

      {wetSpikeSession.bundle ? (
        <WebEyeTrackSpikePanel bundle={wetSpikeSession.bundle} />
      ) : null}

      {runMode === "calib_refresh" && refreshSnap ? (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10000,
            background: "#0d1016",
            color: "#e8e6e1",
            fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
          }}
        >
          {refreshSnap.current ? (
            <div
              style={{
                position: "absolute",
                left: `${refreshSnap.current.x * 100}%`,
                top: `${refreshSnap.current.y * 100}%`,
                width: 28,
                height: 28,
                marginLeft: -14,
                marginTop: -14,
                borderRadius: "50%",
                background: "rgba(240,200,120,0.95)",
                transform: `scale(${1 - refreshSnap.progress * 0.55})`,
                boxShadow: "0 0 0 6px rgba(240,200,120,0.2)",
              }}
            />
          ) : null}
          <div
            style={{
              position: "absolute",
              bottom: 24,
              left: 0,
              right: 0,
              textAlign: "center",
              opacity: 0.75,
              fontSize: 14,
            }}
          >
            Calibration refresh {refreshSnap.dotIndex + 1}/
            {refreshSnap.dots.length} — hold gaze (auto)
          </div>
          {recalibratePromptMedian != null ? (
            <div
              role="dialog"
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(0,0,0,0.55)",
              }}
            >
              <div
                style={{
                  background: "#1a1f2a",
                  padding: "24px 28px",
                  borderRadius: 12,
                  maxWidth: 420,
                  textAlign: "center",
                }}
              >
                <p style={{ marginTop: 0 }}>
                  Calibration looks off — recalibrate?
                </p>
                <p style={{ opacity: 0.7, fontSize: 13 }}>
                  Refresh median {recalibratePromptMedian.toFixed(2)}°
                </p>
                <div
                  style={{
                    display: "flex",
                    gap: 12,
                    justifyContent: "center",
                    marginTop: 16,
                  }}
                >
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => {
                      setRecalibratePromptMedian(null);
                      refreshSessionRef.current = null;
                      setRefreshSnap(null);
                      eyeswipeAfterCalibRef.current =
                        pendingEyeswipeModeRef.current ?? "free";
                      setEyeswipeCalibSource("full");
                      onStartWetSpike("eyeswipe");
                    }}
                  >
                    Recalibrate
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => {
                      const snap = refreshSessionRef.current?.getSnapshot();
                      if (!snap?.updatedMatrix) return;
                      enterEyeswipeKeyboard({
                        mode: pendingEyeswipeModeRef.current ?? "free",
                        source: "saved+refresh",
                        refreshMedianDeg: snap.medianErrDeg,
                        matrix: snap.updatedMatrix,
                      });
                    }}
                  >
                    Continue anyway
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {runMode === "eyeswipe" && eyeswipeMode === "swipe_lab" ? (
        <SwipeLabHost
          plane={eyeswipePlane}
          ctx={eyeswipeAngularCtx}
          physical={physicalDisplay}
          appGitSha={import.meta.env.VITE_GIT_SHA ?? "unknown"}
          sessionRef={swipeLabSessionRef}
          calibrationSource={eyeswipeCalibSource}
          refreshMedianDeg={eyeswipeRefreshMedianDeg}
          windowGeo={eyeswipeFrozenWindow}
          onKeyboardAccuracyComplete={onKeyboardAccuracyComplete}
          onRecalibrate={() => {
            setEyeswipeMode(null);
            swipeLabSessionRef.current = null;
            eyeswipeAfterCalibRef.current = "swipe_lab";
            setEyeswipeCalibSource("full");
            void disposeGazeEngine().then(() => onStartWetSpike("eyeswipe"));
          }}
          onExport={async (json) => {
            const path = await invoke<string | null>("save_diagnostics_json", {
              contents: json,
              defaultFilename: defaultSwipeLabFilename(Date.now()),
            });
            if (!path) throw new Error("Export cancelled");
          }}
          onExit={() => {
            setEyeswipeMode(null);
            swipeLabSessionRef.current = null;
            setRunMode("calibration");
            void disposeGazeEngine();
            void restoreFeasibilityWindow();
          }}
        />
      ) : null}

      {runMode === "eyeswipe" && eyeswipeMode === "swipe_lab_v2" ? (
        <SwipeLabV2Host
          plane={eyeswipePlane}
          ctx={eyeswipeAngularCtx}
          physical={physicalDisplay}
          appGitSha={import.meta.env.VITE_GIT_SHA ?? "unknown"}
          sessionRef={swipeLabV2SessionRef}
          cameraWidthPx={
            glanceCameraSize?.width || metrics.cameraWidth || 1280
          }
          cameraHeightPx={
            glanceCameraSize?.height || metrics.cameraHeight || 720
          }
          irisPxCal={glanceIrisPxCal}
          qualityBaseline={sessionQualityBaseline}
          cropReadback={swipeLabV2CropReadback}
          cameraFrameRate={cameraTrackFrameRate}
          geometricRefitMatrix={
            wetSpikeSession.bundle?.geometricRefitMatrix ?? null
          }
          keyboardWidthMode={swipeLabV2KeyboardWidthMode}
          windowGeo={eyeswipeFrozenWindow}
          onRecalibrate={() => {
            setEyeswipeMode(null);
            swipeLabV2SessionRef.current = null;
            eyeswipeAfterCalibRef.current = "swipe_lab_v2";
            setEyeswipeCalibSource("full");
            void disposeGazeEngine().then(() => onStartWetSpike("eyeswipe"));
          }}
          onExport={async (json) => {
            const path = await invoke<string | null>("save_diagnostics_json", {
              contents: json,
              defaultFilename: defaultSwipeLabV2Filename(Date.now()),
            });
            if (!path) throw new Error("Export cancelled");
          }}
          onExit={() => {
            setEyeswipeMode(null);
            swipeLabV2SessionRef.current = null;
            setRunMode("calibration");
            void disposeGazeEngine();
            void restoreFeasibilityWindow();
          }}
        />
      ) : null}

      {runMode === "eyeswipe" && eyeswipeMode === "glance_lab" ? (
        <GlanceLabHost
          plane={eyeswipePlane}
          ctx={eyeswipeAngularCtx}
          physical={physicalDisplay}
          appGitSha={import.meta.env.VITE_GIT_SHA ?? "unknown"}
          sessionRef={glanceLabSessionRef}
          cameraWidthPx={
            glanceCameraSize?.width || metrics.cameraWidth || 1280
          }
          cameraHeightPx={
            glanceCameraSize?.height || metrics.cameraHeight || 720
          }
          calibrationValidationMedianDeg={eyeswipeWetRefitMedian}
          irisPxCal={glanceIrisPxCal}
          windowGeo={eyeswipeFrozenWindow}
          onExport={async (json) => {
            const path = await invoke<string | null>("save_diagnostics_json", {
              contents: json,
              defaultFilename: defaultGlanceLabFilename(Date.now()),
            });
            if (!path) throw new Error("Export cancelled");
          }}
          onExit={() => {
            setEyeswipeMode(null);
            glanceLabSessionRef.current = null;
            setRunMode("calibration");
            void disposeGazeEngine();
            void restoreFeasibilityWindow();
          }}
        />
      ) : null}

      {runMode === "eyeswipe" &&
      eyeswipeMode &&
      eyeswipeMode !== "swipe_lab" &&
      eyeswipeMode !== "swipe_lab_v2" &&
      eyeswipeMode !== "glance_lab" ? (
        <EyeSwipeHost
          mode={eyeswipeMode}
          plane={eyeswipePlane}
          ctx={eyeswipeAngularCtx}
          physical={physicalDisplay}
          appGitSha={import.meta.env.VITE_GIT_SHA ?? "unknown"}
          sessionRef={eyeswipeSessionRef}
          showGazeDot={showGazeDot}
          onToggleGazeDot={() => setShowGazeDot((v) => !v)}
          wetRefitApplied={
            eyeswipeWetRefitApplied || eyeswipeCalibSource === "saved+refresh"
          }
          wetRefitValidationMedianDeg={eyeswipeWetRefitMedian}
          calibrationSource={eyeswipeCalibSource}
          refreshMedianDeg={eyeswipeRefreshMedianDeg}
          onKeyboardAccuracyComplete={onKeyboardAccuracyComplete}
          onRecalibrate={() => {
            setEyeswipeMode(null);
            eyeswipeSessionRef.current = null;
            eyeswipeAfterCalibRef.current =
              pendingEyeswipeModeRef.current ?? eyeswipeMode ?? "free";
            setEyeswipeCalibSource("full");
            void disposeGazeEngine().then(() => onStartWetSpike("eyeswipe"));
          }}
          onExit={() => {
            setEyeswipeMode(null);
            eyeswipeSessionRef.current = null;
            setRunMode("calibration");
            void disposeGazeEngine();
            void restoreFeasibilityWindow();
          }}
        />
      ) : null}

      <EngineBenchmarkPanel
        bundle={engineBenchBundle}
        running={engineBenchRunning}
        progressMessage={engineBenchProgress}
        workerNote={engineWorkerNote}
        onStart={() => {
          if (!trackingVideoEl || !trackingLive || active || engineBenchRunning) {
            setSaveNote(
              !trackingLive
                ? "Start the camera before running the engine benchmark."
                : "Finish or cancel the active experiment first.",
            );
            return;
          }
          void (async () => {
            setEngineBenchRunning(true);
            setEngineBenchProgress("Starting…");
            setSaveNote(null);
            const prevInterval = trackingApi?.getInferenceIntervalMs() ?? 66;
            trackingApi?.setLandmarkerPaused(true);
            try {
              const bundle = await runEngineBenchmarkSuite({
                video: trackingVideoEl,
                appGitSha:
                  typeof import.meta.env.VITE_GIT_SHA === "string"
                    ? import.meta.env.VITE_GIT_SHA
                    : "unknown",
                onProgress: (p) => {
                  setEngineBenchProgress(
                    `${p.configId}: ${p.message} (${Math.round(p.elapsedMs / 1000)}s)`,
                  );
                },
              });
              setEngineBenchBundle(bundle);
              const c7 = bundle.rows.find((r) => r.configId === "C7");
              if (c7?.workerFailureReason) {
                setEngineBenchProgress(
                  `Done. WET worker did not stay active: ${c7.workerFailureReason}`,
                );
              } else {
                setEngineBenchProgress("Done.");
              }
            } catch (err) {
              setSaveNote(
                err instanceof Error ? err.message : String(err),
              );
            } finally {
              trackingApi?.setLandmarkerPaused(false);
              trackingApi?.setInferenceIntervalMs(prevInterval);
              setEngineBenchRunning(false);
            }
          })();
        }}
      />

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

      <h3 className="subheading">Live preview (same-window)</h3>
      <GazePreview
        estimate={estimate}
        model={model}
        features={features}
        keyboardPoint={
          estimate.mappingFrame === "settings_window_local" ? estimate.keyboard : null
        }
      />
    </section>
  );
}
