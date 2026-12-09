/**
 * Host for swipe lab after calibration (Task 05.4).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import { SwipeLabKeyboard } from "./SwipeLabKeyboard";
import {
  SwipeLabSession,
  type SwipeLabUiState,
} from "./swipeLabSession";
import {
  buildSwipeLabExport,
  swipeLabExportJson,
  swipeLabPassesAggregateGuard,
  swipeLabTraceFieldsAreAllowed,
} from "./swipeLabExport";

type Props = {
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
  appGitSha: string;
  sessionRef: React.MutableRefObject<SwipeLabSession | null>;
  calibrationSource?: "full" | "saved+refresh";
  refreshMedianDeg?: number | null;
  windowGeo?: WindowGeometrySnapshot | null;
  skipAccuracyCheck?: boolean;
  skipFullscreenGate?: boolean;
  onExit: () => void;
  onRecalibrate?: () => void;
  onExport?: (json: string) => Promise<void>;
  onKeyboardAccuracyComplete?: (medianDeg: number | null) => void;
};

function emptyUi(session: SwipeLabSession): SwipeLabUiState {
  return session.getUiState();
}

export function SwipeLabHost({
  plane,
  ctx,
  physical,
  appGitSha,
  sessionRef,
  calibrationSource = "full",
  refreshMedianDeg = null,
  windowGeo = null,
  skipAccuracyCheck = false,
  skipFullscreenGate = false,
  onExit,
  onRecalibrate,
  onExport,
  onKeyboardAccuracyComplete,
}: Props) {
  const localSession = useRef<SwipeLabSession | null>(null);
  const dirtyRef = useRef(false);
  const accuracyReportedRef = useRef(false);
  const [includeTraces, setIncludeTraces] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);

  const sessionKey = useMemo(
    () =>
      [
        plane.left,
        plane.top,
        plane.width,
        plane.height,
        physical.widthMm,
        physical.heightMm,
        physical.viewingDistanceMm,
        appGitSha,
        calibrationSource,
        refreshMedianDeg,
      ].join("|"),
    [
      plane.left,
      plane.top,
      plane.width,
      plane.height,
      physical.widthMm,
      physical.heightMm,
      physical.viewingDistanceMm,
      appGitSha,
      calibrationSource,
      refreshMedianDeg,
    ],
  );

  const [ui, setUi] = useState<SwipeLabUiState | null>(null);

  useEffect(() => {
    accuracyReportedRef.current = false;
    const session = new SwipeLabSession({
      plane: {
        left: plane.left,
        top: plane.top,
        width: plane.width,
        height: plane.height,
      },
      ctx,
      physical,
      appGitSha,
      calibrationSource,
      refreshMedianDeg,
      windowGeo,
      skipAccuracyCheck,
      skipFullscreenGate,
    });
    localSession.current = session;
    sessionRef.current = session;
    session.setUiDirtyCallback(() => {
      dirtyRef.current = true;
    });

    let cancelled = false;
    const armUi = window.setTimeout(() => {
      if (cancelled) return;
      setUi(emptyUi(session));
      setSessionEpoch((n) => n + 1);
      dirtyRef.current = true;
    }, 0);

    void (async () => {
      try {
        await session.initDecoder();
      } catch {
        /* lastError on session */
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by sessionKey
  }, [sessionKey]);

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
        next.phase === "lab" &&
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

  useEffect(() => {
    if (sessionEpoch === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const s = localSession.current;
      if (!s) return;
      if (e.code === "Space" || e.key === " ") {
        if (s.getUiState().phase !== "accuracy_check") return;
        e.preventDefault();
        s.confirmAccuracySpace(performance.now());
        return;
      }
      if (e.key === "d" || e.key === "D") {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        s.toggleGazeDot();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sessionEpoch]);

  async function doExport() {
    const s = localSession.current;
    if (!s || !onExport) return;
    const bundle = s.buildBundle();
    const payload = buildSwipeLabExport({ bundle, includeTraces });
    if (includeTraces && !swipeLabTraceFieldsAreAllowed(payload.experiment.traces)) {
      setExportNote("Export blocked: unexpected trace fields.");
      return;
    }
    const json = swipeLabExportJson(payload);
    if (!swipeLabPassesAggregateGuard(json)) {
      setExportNote("Export blocked by aggregate guard.");
      return;
    }
    await onExport(json);
    setExportNote(
      includeTraces
        ? "Swipe-lab export saved (with gaze traces)."
        : "Swipe-lab export saved.",
    );
  }

  if (!ui) return null;

  const diag = ui.diagnostics;
  const blocked =
    ui.phase === "fullscreen_blocked" ? ui.statusLine : null;

  return (
    <>
      <SwipeLabKeyboard
        planeLeft={plane.left}
        planeTop={plane.top}
        geometry={ui.geometry}
        promptWord={ui.promptWord}
        practice={ui.practice}
        wordIndex={ui.wordIndex}
        wordTotal={ui.wordTotal}
        feedback={ui.feedback}
        statusLine={ui.statusLine}
        showGazeDot={ui.showGazeDot}
        gazePx={ui.gazePx}
        accuracy={ui.accuracy}
        blockedMessage={blocked}
      />
      <pre
        data-diagnostics-strip
        style={{
          position: "fixed",
          left: 8,
          bottom: 8,
          zIndex: 10002,
          margin: 0,
          padding: "6px 8px",
          maxWidth: "min(640px, 92vw)",
          fontSize: 10,
          lineHeight: 1.35,
          fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
          color: "rgba(232,230,225,0.78)",
          background: "rgba(0,0,0,0.45)",
          pointerEvents: "none",
          whiteSpace: "pre-wrap",
        }}
      >
        {[
          `decoder ${diag.decoderReady ? (diag.decodeInFlight ? "busy" : "ready") : "loading"}`,
          `${diag.samplesPerSecond} Hz`,
          `face ${diag.facePresent ? "yes" : "no"}`,
          `calib ${diag.calibrationSource}`,
          diag.refreshMedianDeg != null
            ? `refresh med ${diag.refreshMedianDeg.toFixed(2)}°`
            : "refresh med —",
          diag.keyboardAccuracyMedianDeg != null
            ? `GQM med ${diag.keyboardAccuracyMedianDeg.toFixed(2)}°`
            : "GQM med —",
          `region ${diag.regionPhase}`,
          diag.lastError ? `err ${diag.lastError}` : "err —",
        ].join(" · ")}
      </pre>
      <div
        style={{
          position: "fixed",
          top: 8,
          right: 12,
          zIndex: 10001,
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          justifyContent: "flex-end",
          maxWidth: "70vw",
        }}
      >
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 12,
            color: "#e8e6e1",
            background: "rgba(0,0,0,0.35)",
            padding: "4px 8px",
            borderRadius: 6,
          }}
        >
          <input
            type="checkbox"
            checked={includeTraces}
            onChange={(e) => setIncludeTraces(e.target.checked)}
          />
          Include swipe gaze traces (screen points only)
        </label>
        {ui.phase === "complete" && onExport ? (
          <button type="button" className="ghost-btn" onClick={() => void doExport()}>
            Export
          </button>
        ) : null}
        {onRecalibrate ? (
          <button type="button" className="ghost-btn" onClick={onRecalibrate}>
            Recalibrate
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
            color: "#e8e6e1",
          }}
        >
          {exportNote}
        </p>
      ) : null}
    </>
  );
}
