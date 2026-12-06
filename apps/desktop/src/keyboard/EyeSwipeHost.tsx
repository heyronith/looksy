/**
 * Host for eye-swipe keyboard / typing-test after C4 calibration (Task 05.3a/g).
 * Gaze is pushed from the video pump via session ref — not React state.
 */

import { useEffect, useRef, useState } from "react";
import { EyeSwipeKeyboard } from "./EyeSwipeKeyboard";
import {
  EyeSwipeSession,
  type EyeSwipeDiagnostics,
  type EyeSwipeMode,
  type EyeSwipeUiState,
} from "./eyeSwipeSession";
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
  viewportWidth: number;
  viewportHeight: number;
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
};

function emptyDiagnostics(plane: PlaneBounds, vw: number, vh: number): EyeSwipeDiagnostics {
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
      viewportWidth: vw,
      viewportHeight: vh,
      devicePixelRatio:
        typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
    }),
    wetRefitValidationMedianDeg: null,
  };
}

export function EyeSwipeHost({
  mode,
  viewportWidth,
  viewportHeight,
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
}: Props) {
  const localSession = useRef<EyeSwipeSession | null>(null);
  const dirtyRef = useRef(false);
  const [splashDone, setSplashDone] = useState(false);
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
    diagnostics: emptyDiagnostics(plane, viewportWidth, viewportHeight),
  }));
  const [ready, setReady] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  // Calibration validation median splash (3 s) before the keyboard.
  useEffect(() => {
    const t = window.setTimeout(() => setSplashDone(true), VALIDATION_SPLASH_MS);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!splashDone) return;
    const session = new EyeSwipeSession({
      viewportWidth,
      viewportHeight,
      plane,
      ctx,
      physical,
      mode,
      appGitSha,
      wetRefitApplied,
      wetRefitValidationMedianDeg,
    });
    localSession.current = session;
    sessionRef.current = session;
    session.setUiDirtyCallback(() => {
      dirtyRef.current = true;
    });
    let cancelled = false;
    void (async () => {
      try {
        await session.initDecoder();
        if (!cancelled) {
          setReady(true);
          dirtyRef.current = true;
        }
      } catch (err) {
        if (!cancelled) {
          setUi((u) => ({
            ...u,
            statusLine:
              err instanceof Error
                ? err.message.slice(0, 160)
                : "decoder init failed",
            diagnostics: {
              ...u.diagnostics,
              lastError:
                err instanceof Error
                  ? err.message.slice(0, 160)
                  : "decoder init failed",
            },
          }));
        }
      }
    })();
    return () => {
      cancelled = true;
      session.setUiDirtyCallback(null);
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
      localSession.current = null;
    };
  }, [
    splashDone,
    viewportWidth,
    viewportHeight,
    plane,
    ctx,
    physical,
    mode,
    appGitSha,
    sessionRef,
    wetRefitApplied,
    wetRefitValidationMedianDeg,
  ]);

  // UI at most once per animation frame.
  useEffect(() => {
    if (!ready) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      const s = localSession.current;
      if (s) setUi(s.getUiState());
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  // Space confirms accuracy-check targets (same protocol as calibration).
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      if (localSession.current?.getUiState().phase !== "accuracy_check") return;
      e.preventDefault();
      localSession.current?.confirmAccuracySpace(performance.now());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ready]);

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
            maxWidth: 420,
          }}
        >
          Geometry mismatch: keyboard viewport differs from calibration plane by
          more than 2 px (Δorigin {geo.delta.originX.toFixed(0)},
          {geo.delta.originY.toFixed(0)} · Δsize {geo.delta.width.toFixed(0)}×
          {geo.delta.height.toFixed(0)}). Mapping forced to plane space.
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
  const lines = [
    `decoder ${diagnostics.decoderReady ? (diagnostics.decodeInFlight ? "busy" : "ready") : "loading"}`,
    `${diagnostics.samplesPerSecond} Hz`,
    `face ${diagnostics.facePresent ? "yes" : "no"}`,
    pn
      ? `gaze (${pn.x.toFixed(3)}, ${pn.y.toFixed(3)})`
      : "gaze —",
    `key ${diagnostics.keyUnderGaze ?? "—"}`,
    `gesture ${diagnostics.gesturePhase}`,
    diagnostics.wetRefitApplied ? "refit applied" : "refit missing",
    diagnostics.wetRefitValidationMedianDeg != null
      ? `wet_refit med ${diagnostics.wetRefitValidationMedianDeg.toFixed(2)}°`
      : "wet_refit med —",
    `plane ${g.plane.left.toFixed(0)},${g.plane.top.toFixed(0)} ${g.plane.width.toFixed(0)}×${g.plane.height.toFixed(0)}`,
    `viewport ${g.viewport.originX.toFixed(0)},${g.viewport.originY.toFixed(0)} ${g.viewport.width.toFixed(0)}×${g.viewport.height.toFixed(0)}`,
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
        maxWidth: "min(520px, 90vw)",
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
