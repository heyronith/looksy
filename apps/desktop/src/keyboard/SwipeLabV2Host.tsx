/**
 * Host for swipe lab v2 (Task 05.6).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import { SwipeLabV2Keyboard } from "./SwipeLabV2Keyboard";
import {
  SwipeLabV2Session,
  type SwipeLabV2UiState,
} from "./swipeLabV2Session";
import {
  buildSwipeLabV2Export,
  swipeLabV2ExportIsAllowed,
  swipeLabV2ExportJson,
} from "./swipeLabV2Export";
import type { SessionQualitySnapshot } from "./sessionQuality";
import type { GlanceLabWidthMode } from "./glanceLabLayout";

type Props = {
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
  appGitSha: string;
  sessionRef: React.MutableRefObject<SwipeLabV2Session | null>;
  cameraWidthPx: number;
  cameraHeightPx: number;
  irisPxCal?: number | null;
  qualityBaseline?: SessionQualitySnapshot | null;
  cropReadback?: boolean;
  cameraFrameRate?: number | null;
  geometricRefitMatrix?: number[] | null;
  /** Glance-lab keyboard width; default `pct60` (Task 05.6g). */
  keyboardWidthMode?: GlanceLabWidthMode;
  windowGeo?: WindowGeometrySnapshot | null;
  skipFullscreenGate?: boolean;
  onExit: () => void;
  onRecalibrate?: () => void;
  onExport?: (json: string) => Promise<void>;
};

export function SwipeLabV2Host({
  plane,
  ctx,
  physical,
  appGitSha,
  sessionRef,
  cameraWidthPx,
  cameraHeightPx,
  irisPxCal = null,
  qualityBaseline = null,
  cropReadback = true,
  cameraFrameRate = null,
  geometricRefitMatrix = null,
  keyboardWidthMode = "pct60",
  windowGeo = null,
  skipFullscreenGate = false,
  onExit,
  onRecalibrate,
  onExport,
}: Props) {
  const localSession = useRef<SwipeLabV2Session | null>(null);
  const dirtyRef = useRef(false);
  const [includeTraces, setIncludeTraces] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  /** Session stays alive after a failed export so the owner can retry (05.6b). */
  const [exportFailed, setExportFailed] = useState(false);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [ui, setUi] = useState<SwipeLabV2UiState | null>(null);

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
        cameraWidthPx,
        cameraHeightPx,
        irisPxCal,
        cropReadback,
        cameraFrameRate,
        geometricRefitMatrix?.join(","),
        keyboardWidthMode,
        qualityBaseline?.faceCentreNormX,
        qualityBaseline?.faceCentreNormY,
        qualityBaseline?.distanceMm,
        qualityBaseline?.yawDeg,
        qualityBaseline?.pitchDeg,
        qualityBaseline?.eyeBrightness,
        qualityBaseline?.eyeContrast,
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
      cameraWidthPx,
      cameraHeightPx,
      irisPxCal,
      cropReadback,
      cameraFrameRate,
      geometricRefitMatrix,
      keyboardWidthMode,
      qualityBaseline,
    ],
  );

  useEffect(() => {
    const session = new SwipeLabV2Session({
      plane: {
        left: plane.left,
        top: plane.top,
        width: plane.width,
        height: plane.height,
      },
      ctx,
      physical,
      appGitSha,
      cameraWidthPx,
      cameraHeightPx,
      irisPxCal,
      qualityBaseline,
      cropReadback,
      cameraFrameRate,
      geometricRefitMatrix,
      keyboardWidthMode,
      windowGeo,
      skipFullscreenGate,
    });
    localSession.current = session;
    sessionRef.current = session;
    session.setUiDirtyCallback(() => {
      dirtyRef.current = true;
    });
    void session.initDecoder();

    let cancelled = false;
    const armUi = window.setTimeout(() => {
      if (cancelled) return;
      setUi(session.getUiState());
      setSessionEpoch((n) => n + 1);
      dirtyRef.current = true;
    }, 0);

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
      setUi(s.getUiState());
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [sessionEpoch]);

  useEffect(() => {
    if (sessionEpoch === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "d" || e.key === "D") {
        e.preventDefault();
        localSession.current?.toggleGazeDot();
      } else if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        localSession.current?.toggleHeatMap();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sessionEpoch]);

  async function doExport(options?: { aggregateOnly?: boolean }) {
    const s = localSession.current;
    if (!s || !onExport) return;
    const wantTraces = options?.aggregateOnly ? false : includeTraces;
    const bundle = s.buildBundle();
    const payload = buildSwipeLabV2Export({
      bundle,
      includeTraces: wantTraces,
    });
    const guard = swipeLabV2ExportIsAllowed(payload);
    if (!guard.ok) {
      setExportFailed(true);
      setExportNote(
        `Export blocked: unexpected field "${guard.path}". Session kept — retry or export aggregate only.`,
      );
      return;
    }
    const json = swipeLabV2ExportJson(payload);
    try {
      await onExport(json);
      setExportFailed(false);
      setExportNote(
        wantTraces
          ? "Swipe-lab v2 export saved (with traces)."
          : "Swipe-lab v2 export saved.",
      );
    } catch (err) {
      // Keep the session in memory — never lose a completed lab (Task 05.6b).
      setExportFailed(true);
      setExportNote(
        err instanceof Error
          ? `Export failed: ${err.message}. Session kept — retry or export aggregate only.`
          : "Export failed. Session kept — retry or export aggregate only.",
      );
    }
  }

  if (!ui) return null;
  const diag = ui.diagnostics;
  const blocked =
    ui.phase === "fullscreen_blocked" ? ui.statusLine : null;

  return (
    <>
      <SwipeLabV2Keyboard
        planeLeft={plane.left}
        planeTop={plane.top}
        geometry={ui.geometry}
        promptWord={ui.promptWord}
        practice={ui.practice}
        wordIndex={ui.wordIndex}
        wordTotal={ui.wordTotal}
        feedback={ui.feedback}
        statusLine={ui.statusLine}
        highlightKey={ui.highlightKey}
        gateMessage={ui.gateMessage}
        gateDetails={ui.gateDetails}
        heatMapGlows={ui.heatMapGlows}
        showGazeDot={ui.showGazeDot}
        gazePx={ui.gazePx}
        blockedMessage={blocked}
        onRecalibrate={() => {
          localSession.current?.requestRecalibrate();
          onRecalibrate?.();
        }}
        onContinueAnyway={() => localSession.current?.continueAnyway()}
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
          diag.cameraFps != null
            ? `cam ${diag.cameraFps.toFixed(0)} fps`
            : "cam — fps",
          `gaze ${diag.samplesPerSecond} Hz`,
          `face ${diag.facePresent ? "yes" : "no"}`,
          `res ${diag.cameraWidthPx}×${diag.cameraHeightPx}`,
          diag.distanceMm != null
            ? `dist ${diag.distanceMm.toFixed(0)} mm`
            : "dist —",
          ui.heatMapOn ? "heat on" : "heat off",
          diag.glanceCheck
            ? `σ ${diag.glanceCheck.sigmaXDeg.toFixed(1)}/${diag.glanceCheck.sigmaYDeg.toFixed(1)}`
            : "σ —",
          diag.glanceCheckGeometric
            ? `geoσ ${diag.glanceCheckGeometric.sigmaXDeg.toFixed(1)}/${diag.glanceCheckGeometric.sigmaYDeg.toFixed(1)}`
            : "geoσ —",
          diag.eyeBrightness != null
            ? `bright ${diag.eyeBrightness.toFixed(0)}`
            : "bright —",
          diag.eyeContrast != null
            ? `contrast ${diag.eyeContrast.toFixed(0)}`
            : "contrast —",
          diag.qualityWarning
            ? `warn ${diag.qualityWarning}`
            : "warn —",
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
          Include swipe gaze traces
        </label>
        {ui.phase === "complete" && onExport && !exportFailed ? (
          <button
            type="button"
            className="ghost-btn"
            onClick={() => void doExport()}
          >
            Export
          </button>
        ) : null}
        {ui.phase === "complete" && onExport && exportFailed ? (
          <>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => void doExport()}
            >
              Retry export
            </button>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => void doExport({ aggregateOnly: true })}
            >
              Export aggregate only
            </button>
          </>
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
            maxWidth: "min(420px, 90vw)",
          }}
        >
          {exportNote}
        </p>
      ) : null}
    </>
  );
}
