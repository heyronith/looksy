/**
 * Swipe lab v2 UI (Task 05.6): Mac glance layout at 60%, no guidance ring
 * during typing; heat-map glows on letter keys; glance-check highlight.
 */

import type { GlanceLabGeometryPx } from "./glanceLabLayout";
import type { HeatmapKeyGlow } from "./swipeLabV2Heatmap";

type Props = {
  planeLeft: number;
  planeTop: number;
  geometry: GlanceLabGeometryPx;
  promptWord: string | null;
  practice: boolean;
  wordIndex: number;
  wordTotal: number;
  feedback: { top1: string; correct: boolean } | null;
  statusLine: string | null;
  highlightKey: string | null;
  gateMessage: string | null;
  gateDetails: {
    medianErrDeg: number | null;
    sigmaXDeg: number;
    sigmaYDeg: number;
    biasDxDeg: number;
    biasDyDeg: number;
    distanceLiveMm: number | null;
    distanceBaselineMm: number;
    samplesPerLetter: number[];
    qualityWarning: string | null;
    geometricMedianErrDeg: number | null;
    geometricSigmaXDeg: number | null;
    geometricSigmaYDeg: number | null;
    geometricBiasDxDeg: number | null;
    geometricBiasDyDeg: number | null;
  } | null;
  heatMapGlows: HeatmapKeyGlow[];
  showGazeDot: boolean;
  gazePx: { x: number; y: number } | null;
  blockedMessage: string | null;
  onRecalibrate?: () => void;
  onContinueAnyway?: () => void;
};

export function SwipeLabV2Keyboard({
  planeLeft,
  planeTop,
  geometry,
  promptWord,
  practice,
  wordIndex,
  wordTotal,
  feedback,
  statusLine,
  highlightKey,
  gateMessage,
  gateDetails,
  heatMapGlows,
  showGazeDot,
  gazePx,
  blockedMessage,
  onRecalibrate,
  onContinueAnyway,
}: Props) {
  if (blockedMessage) {
    return (
      <div
        style={{
          position: "fixed",
          left: planeLeft,
          top: planeTop,
          width: geometry.viewportWidth,
          height: geometry.viewportHeight,
          zIndex: 10000,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0d1016",
          color: "#e8e6e1",
          fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
          fontSize: 28,
          fontWeight: 600,
        }}
      >
        {blockedMessage}
      </div>
    );
  }

  if (gateMessage) {
    return (
      <div
        style={{
          position: "fixed",
          left: planeLeft,
          top: planeTop,
          width: geometry.viewportWidth,
          height: geometry.viewportHeight,
          zIndex: 10000,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 20,
          background: "#0d1016",
          color: "#e8e6e1",
          fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
        }}
      >
        <div style={{ fontSize: 28, fontWeight: 600 }}>{gateMessage}</div>
        {gateDetails ? (
          <pre
            style={{
              margin: 0,
              padding: "12px 16px",
              fontSize: 13,
              lineHeight: 1.45,
              fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
              background: "rgba(255,255,255,0.06)",
              borderRadius: 8,
              maxWidth: "min(520px, 90vw)",
              whiteSpace: "pre-wrap",
            }}
          >
            {[
              `median error  ${gateDetails.medianErrDeg != null ? `${gateDetails.medianErrDeg.toFixed(2)}°` : "—"}`,
              `σx / σy       ${gateDetails.sigmaXDeg.toFixed(2)}° / ${gateDetails.sigmaYDeg.toFixed(2)}°`,
              `bias dx/dy    ${gateDetails.biasDxDeg.toFixed(2)}° / ${gateDetails.biasDyDeg.toFixed(2)}°`,
              `distance      live ${gateDetails.distanceLiveMm != null ? `${gateDetails.distanceLiveMm.toFixed(0)} mm` : "—"} · baseline ${gateDetails.distanceBaselineMm.toFixed(0)} mm`,
              `samples/letter ${gateDetails.samplesPerLetter.join(", ") || "—"}`,
              gateDetails.geometricMedianErrDeg != null
                ? `geometric    median ${gateDetails.geometricMedianErrDeg.toFixed(2)}° · σ ${gateDetails.geometricSigmaXDeg?.toFixed(2) ?? "—"}/${gateDetails.geometricSigmaYDeg?.toFixed(2) ?? "—"} · bias ${gateDetails.geometricBiasDxDeg?.toFixed(2) ?? "—"}/${gateDetails.geometricBiasDyDeg?.toFixed(2) ?? "—"}`
                : null,
              gateDetails.qualityWarning
                ? `quality      ${gateDetails.qualityWarning}`
                : null,
            ]
              .filter(Boolean)
              .join("\n")}
          </pre>
        ) : null}
        <div style={{ display: "flex", gap: 12 }}>
          <button type="button" className="ghost-btn" onClick={onRecalibrate}>
            Recalibrate
          </button>
          <button type="button" className="ghost-btn" onClick={onContinueAnyway}>
            Continue anyway
          </button>
        </div>
      </div>
    );
  }

  const glowMap = new Map(heatMapGlows.map((g) => [g.id, g.opacity]));
  const hl = highlightKey
    ? geometry.letters.find((k) => k.id === highlightKey)
    : null;

  return (
    <div
      data-swipe-lab-v2-root
      style={{
        position: "fixed",
        left: planeLeft,
        top: planeTop,
        width: geometry.viewportWidth,
        height: geometry.viewportHeight,
        zIndex: 10000,
        background: "#0d1016",
        color: "#e8e6e1",
        fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
        overflow: "hidden",
        userSelect: "none",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 24,
          left: 0,
          right: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 8,
        }}
      >
        {promptWord ? (
          <div style={{ fontSize: 56, fontWeight: 700, letterSpacing: 2 }}>
            {promptWord}
            {practice ? (
              <span style={{ marginLeft: 12, fontSize: 18, opacity: 0.5 }}>
                practice
              </span>
            ) : null}
          </div>
        ) : null}
        <div style={{ fontSize: 14, opacity: 0.55 }}>
          {statusLine}
          {promptWord
            ? ` · ${wordIndex + 1}/${wordTotal}`
            : null}
        </div>
        {feedback ? (
          <div
            style={{
              fontSize: 22,
              fontWeight: 600,
              color: feedback.correct ? "#8fd19e" : "#e8a0a0",
            }}
          >
            {feedback.top1} {feedback.correct ? "✓" : "✗"}
          </div>
        ) : null}
      </div>

      {geometry.keys.map((k) => {
        const glow = glowMap.get(k.id);
        return (
          <div
            key={k.id}
            data-key={k.id}
            style={{
              position: "absolute",
              left: k.x,
              top: k.y,
              width: k.width,
              height: k.height,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 6,
              background:
                glow != null
                  ? `rgba(126,184,255,${glow})`
                  : "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.12)",
              fontSize: Math.max(14, k.height * 0.42),
              fontWeight: 600,
              color: "rgba(232,230,225,0.92)",
              transition: "background 80ms linear",
            }}
          >
            {k.label}
          </div>
        );
      })}

      {hl ? (
        <div
          data-highlight-ring
          style={{
            position: "absolute",
            left: hl.cx - hl.width * 0.72,
            top: hl.cy - hl.height * 0.72,
            width: hl.width * 1.44,
            height: hl.height * 1.44,
            borderRadius: "50%",
            border: "3px solid #7eb8ff",
            boxShadow: "0 0 0 6px rgba(126,184,255,0.18)",
            pointerEvents: "none",
          }}
        />
      ) : null}

      {showGazeDot && gazePx ? (
        <div
          data-gaze-dot
          style={{
            position: "absolute",
            left: gazePx.x - 6,
            top: gazePx.y - 6,
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "#7eb8ff",
            pointerEvents: "none",
          }}
        />
      ) : null}
    </div>
  );
}
