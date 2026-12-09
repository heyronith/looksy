/**
 * Host for eye-swipe keyboard / typing-test after C4 calibration (Task 05.3a/g/h).
 * One EyeSwipeSession per keyboard entry — effect keyed on primitives only.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { EyeSwipeKeyboard } from "./EyeSwipeKeyboard";
import {
  EyeSwipeSession,
  type CalibrationSource,
  type EyeSwipeDiagnostics,
  type EyeSwipeMode,
  type EyeSwipeUiState,
} from "./eyeSwipeSession";
import { eyeSwipeSessionKey } from "./eyeSwipeSessionKey";
import {
  buildTypingTestExport,
  typingTestExportJson,
  typingTestPassesAggregateGuard,
} from "./typingTestExport";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import { alignKeyboardGeometry } from "./geometryAlign";

const VALIDATION_SPLASH_MS = 3000;

type Props = {
  mode: EyeSwipeMode;
  /** Live window size (informational); keyboard root uses plane. */
  viewportWidth?: number;
  viewportHeight?: number;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
  appGitSha: string;
  /** Parent holds this ref and pushes GazeEngine points into the session. */
  sessionRef: React.MutableRefObject<EyeSwipeSession | null>;
  showGazeDot: boolean;
  onToggleGazeDot: () => void;
  onExit: () => void;
  onExportTypingTest?: (json: string) => Promise<void>;
  wetRefitApplied?: boolean;
  wetRefitValidationMedianDeg?: number | null;
  calibrationSource?: CalibrationSource;
  refreshMedianDeg?: number | null;
  /** Skip the 3 s splash (tests). */
  skipValidationSplash?: boolean;
  onRecalibrate?: () => void;
  /** Fired once when the in-keyboard G/Q/M check completes. */
  onKeyboardAccuracyComplete?: (medianDeg: number | null) => void;
};

function emptyDiagnostics(
  plane: PlaneBounds,
  source: CalibrationSource,
  refreshMedianDeg: number | null,
): EyeSwipeDiagnostics {
  return {
    decoderReady: false,
    decodeInFlight: false,
    samplesPerSecond: 0,
    facePresent: false,
    planeNorm: null,
    keyUnderGaze: null,
    gesturePhase: "idle",
    wetRefitApplied: false,
    lastError: null,
    geometry: alignKeyboardGeometry({
      plane,
      viewportWidth: plane.width,
      viewportHeight: plane.height,
      viewportOriginX: plane.left,
      viewportOriginY: plane.top,
      devicePixelRatio:
        typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
    }),
    wetRefitValidationMedianDeg: null,
    calibrationSource: source,
    refreshMedianDeg,
    keyboardAccuracyMedianDeg: null,
  };
}

export function EyeSwipeHost({
  mode,
  plane,
  ctx,
  physical,
  appGitSha,
  sessionRef,
  showGazeDot,
  onToggleGazeDot,
  onExit,
  onExportTypingTest,
  wetRefitApplied = false,
  wetRefitValidationMedianDeg = null,
  calibrationSource = "full",
  refreshMedianDeg = null,
  skipValidationSplash = false,
  onRecalibrate,
  onKeyboardAccuracyComplete,
}: Props) {
  const localSession = useRef<EyeSwipeSession | null>(null);
  const dirtyRef = useRef(false);
  const accuracyReportedRef = useRef(false);

  const sessionKey = useMemo(
    () =>
      eyeSwipeSessionKey({
        mode,
        planeLeft: plane.left,
        planeTop: plane.top,
        planeWidth: plane.width,
        planeHeight: plane.height,
        physicalWidthMm: physical.widthMm,
        physicalHeightMm: physical.heightMm,
        viewingDistanceMm: physical.viewingDistanceMm,
        appGitSha,
        wetRefitApplied,
        wetRefitValidationMedianDeg,
      }),
    [
      mode,
      plane.left,
      plane.top,
      plane.width,
      plane.height,
      physical.widthMm,
      physical.heightMm,
      physical.viewingDistanceMm,
      appGitSha,
      wetRefitApplied,
      wetRefitValidationMedianDeg,
    ],
  );

  const [splashDone, setSplashDone] = useState(skipValidationSplash);
  const [ui, setUi] = useState<EyeSwipeUiState>(() => ({
    text: "",
    candidates: [],
    prompt: null,
    pad: null,
    dwellTargetId: null,
    dwellProgress: 0,
    gazePx: null,
    statusLine: "Loading decoder…",
    phase: "accuracy_check",
    accuracy: null,
    diagnostics: emptyDiagnostics(plane, calibrationSource, refreshMedianDeg),
  }));
  /** Bumped when a session is created; drives RAF / Space without gating on decoder. */
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [exportNote, setExportNote] = useState<string | null>(null);

  // Calibration validation median splash (3 s) before the keyboard.
  useEffect(() => {
    if (skipValidationSplash) return;
    const t = window.setTimeout(() => setSplashDone(true), VALIDATION_SPLASH_MS);
    return () => window.clearTimeout(t);
  }, [skipValidationSplash]);

  // One session per keyboard entry — keyed on primitives only (Task 05.3h).
  useEffect(() => {
    if (!splashDone) return;
    // Capture object props from this render (sessionKey already encodes values).
    accuracyReportedRef.current = false;
    const session = new EyeSwipeSession({
      plane: {
        left: plane.left,
        top: plane.top,
        width: plane.width,
        height: plane.height,
      },
      ctx,
      physical,
      mode,
      appGitSha,
      wetRefitApplied,
      wetRefitValidationMedianDeg,
      calibrationSource,
      refreshMedianDeg,
    });
    localSession.current = session;
    sessionRef.current = session;
    session.setUiDirtyCallback(() => {
      dirtyRef.current = true;
    });

    let cancelled = false;
    const armUi = window.setTimeout(() => {
      if (cancelled) return;
      setSessionEpoch((n) => n + 1);
      setUi(session.getUiState());
      dirtyRef.current = true;
    }, 0);

    void (async () => {
      try {
        await session.initDecoder();
      } catch {
        /* lastError set on session */
      }
      if (!cancelled) dirtyRef.current = true;
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(armUi);
      session.setUiDirtyCallback(null);
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
      localSession.current = null;
    };
    // Primitive identity only — see sessionKey. Object props captured when key changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [splashDone, sessionKey]);

  // UI at most once per animation frame — does not wait for the decoder.
  useEffect(() => {
    if (sessionEpoch === 0) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      const s = localSession.current;
      if (!s) return;
      const next = s.getUiState();
      setUi(next);
      if (
        !accuracyReportedRef.current &&
        next.phase === "keyboard" &&
        next.diagnostics.keyboardAccuracyMedianDeg != null
      ) {
        accuracyReportedRef.current = true;
        onKeyboardAccuracyComplete?.(
          next.diagnostics.keyboardAccuracyMedianDeg,
        );
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [sessionEpoch, onKeyboardAccuracyComplete]);

  // Space confirms accuracy-check targets (same protocol as calibration).
  useEffect(() => {
    if (sessionEpoch === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      if (localSession.current?.getUiState().phase !== "accuracy_check") return;
      e.preventDefault();
      localSession.current?.confirmAccuracySpace(performance.now());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sessionEpoch]);

  async function onExport() {
    const bundle = localSession.current?.buildTypingTestBundle();
    if (!bundle || !onExportTypingTest) return;
    const payload = buildTypingTestExport({ bundle });
    const json = typingTestExportJson(payload);
    if (!typingTestPassesAggregateGuard(json)) {
      setExportNote("Export blocked by aggregate guard.");
      return;
    }
    await onExportTypingTest(json);
    setExportNote("Typing-test export saved.");
  }

  const diag = ui.diagnostics;
  const geo = diag.geometry;

  if (!splashDone) {
    const med = wetRefitValidationMedianDeg;
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 10000,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#0d1016",
          color: "#e8e6e1",
          fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
          gap: 12,
        }}
      >
        <div style={{ fontSize: 14, opacity: 0.7 }}>Quick-check wet_refit</div>
        <div style={{ fontSize: 42, fontWeight: 600 }}>
          {med != null ? `${med.toFixed(2)}°` : "n/a"}
        </div>
        <div style={{ fontSize: 13, opacity: 0.55 }}>validation median</div>
      </div>
    );
  }

  return (
    <>
      <EyeSwipeKeyboard
        layoutWidth={plane.width}
        layoutHeight={plane.height}
        originLeft={plane.left}
        originTop={plane.top}
        text={ui.text}
        candidates={ui.candidates}
        prompt={ui.prompt}
        showGazeDot={showGazeDot}
        gazePx={ui.gazePx}
        pad={ui.pad}
        dwellTargetId={ui.dwellTargetId}
        dwellProgress={ui.dwellProgress}
        statusLine={ui.statusLine}
        accuracyTargetPx={ui.accuracy?.targetPx ?? null}
        accuracyTargetKeyId={ui.accuracy?.targetKeyId ?? null}
        accuracyResults={ui.accuracy?.results ?? []}
        accuracyMedianDeg={ui.accuracy?.medianErrDeg ?? null}
        accuracyPhase={ui.accuracy?.phase ?? null}
      />
      <DiagnosticsStrip diagnostics={diag} />
      {geo.mismatch ? (
        <div
          role="alert"
          style={{
            position: "fixed",
            top: 48,
            left: 16,
            zIndex: 10002,
            padding: "8px 12px",
            background: "rgba(160,40,40,0.92)",
            color: "#fff",
            fontSize: 13,
            fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
            maxWidth: 480,
          }}
        >
          Geometry mismatch: keyboard root vs calibration plane &gt; 2 px.
          plane {geo.plane.left.toFixed(0)},{geo.plane.top.toFixed(0)}{" "}
          {geo.plane.width.toFixed(0)}×{geo.plane.height.toFixed(0)} · viewport{" "}
          {geo.viewport.originX.toFixed(0)},{geo.viewport.originY.toFixed(0)}{" "}
          {geo.viewport.width.toFixed(0)}×{geo.viewport.height.toFixed(0)} · Δ{" "}
          {geo.delta.originX.toFixed(0)},{geo.delta.originY.toFixed(0)}{" "}
          {geo.delta.width.toFixed(0)}×{geo.delta.height.toFixed(0)} · dpr{" "}
          {geo.devicePixelRatio.toFixed(2)}
        </div>
      ) : null}
      <div
        style={{
          position: "fixed",
          top: 8,
          right: 12,
          zIndex: 10001,
          display: "flex",
          gap: 8,
        }}
      >
        <button type="button" className="ghost-btn" onClick={onToggleGazeDot}>
          {showGazeDot ? "Hide gaze dot" : "Show gaze dot"}
        </button>
        {onRecalibrate ? (
          <button type="button" className="ghost-btn" onClick={onRecalibrate}>
            Recalibrate
          </button>
        ) : null}
        {mode === "typing_test" && ui.phase === "complete" ? (
          <button
            type="button"
            className="ghost-btn"
            onClick={() => void onExport()}
          >
            Export test
          </button>
        ) : null}
        <button type="button" className="ghost-btn" onClick={onExit}>
          Exit
        </button>
      </div>
      {exportNote ? (
        <p
          style={{
            position: "fixed",
            bottom: 36,
            right: 16,
            zIndex: 10001,
            opacity: 0.8,
          }}
        >
          {exportNote}
        </p>
      ) : null}
    </>
  );
}

function DiagnosticsStrip({ diagnostics }: { diagnostics: EyeSwipeDiagnostics }) {
  const g = diagnostics.geometry;
  const pn = diagnostics.planeNorm;
  const decoderLabel = diagnostics.decoderReady
    ? diagnostics.decodeInFlight
      ? "busy"
      : "ready"
    : diagnostics.lastError?.startsWith("decoder error:")
      ? "error"
      : "loading";
  const lines = [
    `decoder ${decoderLabel}`,
    `${diagnostics.samplesPerSecond} Hz`,
    `face ${diagnostics.facePresent ? "yes" : "no"}`,
    pn
      ? `gaze (${pn.x.toFixed(3)}, ${pn.y.toFixed(3)})`
      : "gaze —",
    `key ${diagnostics.keyUnderGaze ?? "—"}`,
    `gesture ${diagnostics.gesturePhase}`,
    diagnostics.wetRefitApplied ? "refit applied" : "refit missing",
    `calib ${diagnostics.calibrationSource}`,
    diagnostics.refreshMedianDeg != null
      ? `refresh med ${diagnostics.refreshMedianDeg.toFixed(2)}°`
      : "refresh med —",
    diagnostics.keyboardAccuracyMedianDeg != null
      ? `GQM med ${diagnostics.keyboardAccuracyMedianDeg.toFixed(2)}°`
      : "GQM med —",
    diagnostics.wetRefitValidationMedianDeg != null
      ? `wet_refit med ${diagnostics.wetRefitValidationMedianDeg.toFixed(2)}°`
      : "wet_refit med —",
    `plane ${g.plane.left.toFixed(0)},${g.plane.top.toFixed(0)} ${g.plane.width.toFixed(0)}×${g.plane.height.toFixed(0)}`,
    `viewport ${g.viewport.originX.toFixed(0)},${g.viewport.originY.toFixed(0)} ${g.viewport.width.toFixed(0)}×${g.viewport.height.toFixed(0)}`,
    `Δ ${g.delta.originX.toFixed(0)},${g.delta.originY.toFixed(0)} ${g.delta.width.toFixed(0)}×${g.delta.height.toFixed(0)}`,
    `mismatch ${g.mismatch ? "yes" : "no"}`,
    `dpr ${g.devicePixelRatio.toFixed(2)}`,
    diagnostics.lastError ? `err ${diagnostics.lastError}` : "err —",
  ];
  return (
    <pre
      data-diagnostics-strip
      style={{
        position: "fixed",
        left: 8,
        bottom: 8,
        zIndex: 10002,
        margin: 0,
        padding: "6px 8px",
        maxWidth: "min(560px, 92vw)",
        fontSize: 10,
        lineHeight: 1.35,
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        color: "rgba(232,230,225,0.78)",
        background: "rgba(0,0,0,0.45)",
        pointerEvents: "none",
        whiteSpace: "pre-wrap",
      }}
    >
      {lines.join(" · ")}
    </pre>
  );
}
