/**
 * Host for glance lab after a fresh 25-dot calibration (Task 05.5).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import { GlanceLabKeyboard } from "./GlanceLabKeyboard";
import {
  GlanceLabSession,
  type GlanceLabUiState,
} from "./glanceLabSession";
import {
  buildGlanceLabExport,
  glanceLabExportJson,
  glanceLabGlanceFieldsAreAllowed,
  glanceLabPassesAggregateGuard,
} from "./glanceLabExport";

type Props = {
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
  appGitSha: string;
  sessionRef: React.MutableRefObject<GlanceLabSession | null>;
  cameraWidthPx: number;
  cameraHeightPx: number;
  calibrationValidationMedianDeg?: number | null;
  irisPxCal?: number | null;
  windowGeo?: WindowGeometrySnapshot | null;
  skipFullscreenGate?: boolean;
  onExit: () => void;
  onExport?: (json: string) => Promise<void>;
};

export function GlanceLabHost({
  plane,
  ctx,
  physical,
  appGitSha,
  sessionRef,
  cameraWidthPx,
  cameraHeightPx,
  calibrationValidationMedianDeg = null,
  irisPxCal = null,
  windowGeo = null,
  skipFullscreenGate = false,
  onExit,
  onExport,
}: Props) {
  const localSession = useRef<GlanceLabSession | null>(null);
  const dirtyRef = useRef(false);
  const [includeGlances, setIncludeGlances] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [ui, setUi] = useState<GlanceLabUiState | null>(null);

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
    ],
  );

  useEffect(() => {
    const session = new GlanceLabSession({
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
      calibrationValidationMedianDeg,
      irisPxCal,
      windowGeo,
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

  // Paint detection keys off stepIndex (trial id), not highlightKey — repeated
  // letters (o→o) must still get a distinct paint timestamp (Task 05.5b).
  const lastStepIndexRef = useRef<number | null>(null);
  const paintArmRef = useRef(0);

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
      const stepChanged =
        next.phase === "running" &&
        next.highlightKey != null &&
        next.stepIndex !== lastStepIndexRef.current;

      if (!stepChanged) {
        setUi(next);
        return;
      }

      lastStepIndexRef.current = next.stepIndex;
      const arm = ++paintArmRef.current;

      if (next.repeatLetter) {
        // One blank frame so the ring visibly restarts on double letters.
        setUi({ ...next, highlightKey: null });
        requestAnimationFrame(() => {
          if (paintArmRef.current !== arm) return;
          const painted = localSession.current?.getUiState() ?? next;
          setUi(painted);
          requestAnimationFrame(() => {
            if (paintArmRef.current !== arm) return;
            localSession.current?.noteHighlightPainted(performance.now());
          });
        });
        return;
      }

      setUi(next);
      requestAnimationFrame(() => {
        if (paintArmRef.current !== arm) return;
        localSession.current?.noteHighlightPainted(performance.now());
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [sessionEpoch]);

  useEffect(() => {
    if (sessionEpoch === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "d" && e.key !== "D") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      localSession.current?.toggleGazeDot();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sessionEpoch]);

  async function doExport() {
    const s = localSession.current;
    if (!s || !onExport) return;
    const bundle = s.buildBundle();
    const payload = buildGlanceLabExport({
      bundle,
      includeGlances,
    });
    if (
      includeGlances &&
      !glanceLabGlanceFieldsAreAllowed(payload.experiment.glances)
    ) {
      setExportNote("Export blocked: unexpected glance fields.");
      return;
    }
    const json = glanceLabExportJson(payload);
    if (!glanceLabPassesAggregateGuard(json)) {
      setExportNote("Export blocked by aggregate guard.");
      return;
    }
    await onExport(json);
    setExportNote(
      includeGlances
        ? "Glance-lab export saved (with per-glance records)."
        : "Glance-lab export saved.",
    );
  }

  if (!ui) return null;
  const diag = ui.diagnostics;
  const blocked =
    ui.phase === "fullscreen_blocked" || ui.phase === "distance_failed"
      ? ui.statusLine
      : null;

  return (
    <>
      <GlanceLabKeyboard
        planeLeft={plane.left}
        planeTop={plane.top}
        geometry={ui.geometry}
        highlightKey={ui.highlightKey}
        highlightEpoch={ui.stepIndex}
        promptWord={ui.promptWord}
        statusLine={ui.statusLine}
        progressLabel={ui.progressLabel}
        blockedMessage={blocked}
        showGazeDot={ui.showGazeDot}
        gazePx={ui.gazePx}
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
          `${diag.samplesPerSecond} Hz`,
          `face ${diag.facePresent ? "yes" : "no"}`,
          `cam ${diag.cameraWidthPx}×${diag.cameraHeightPx}`,
          diag.distanceMm != null
            ? `dist ${diag.distanceMm.toFixed(0)} mm`
            : "dist —",
          diag.distanceMedianMm != null
            ? `med ${diag.distanceMedianMm.toFixed(0)}`
            : "med —",
          diag.distanceIqrMm != null
            ? `iqr ${diag.distanceIqrMm.toFixed(0)}`
            : "iqr —",
          diag.medianRenderDelayMs != null
            ? `render Δ ${diag.medianRenderDelayMs.toFixed(0)} ms`
            : "render Δ —",
          diag.paintFallbacks > 0
            ? `paint fb ${diag.paintFallbacks}`
            : null,
          `glances ${diag.glanceCount}`,
          diag.lastError ? `err ${diag.lastError}` : "err —",
        ]
          .filter(Boolean)
          .join(" · ")}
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
            checked={includeGlances}
            onChange={(e) => setIncludeGlances(e.target.checked)}
          />
          Include per-glance records
        </label>
        {ui.phase === "complete" && onExport ? (
          <button
            type="button"
            className="ghost-btn"
            onClick={() => void doExport()}
          >
            Export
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
