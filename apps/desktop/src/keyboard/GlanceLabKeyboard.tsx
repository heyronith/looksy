/**
 * Glance-lab Mac-style keyboard UI (Task 05.5 / 05.5b).
 * Letters only — no regions drawn. Highlighted key gets a ring.
 * `highlightEpoch` remounts the ring so repeated letters replay the entry animation.
 */

import type { GlanceLabGeometryPx } from "./glanceLabLayout";

type Props = {
  planeLeft: number;
  planeTop: number;
  geometry: GlanceLabGeometryPx;
  highlightKey: string | null;
  /** Changes every step (stepIndex) so CSS entry animation restarts. */
  highlightEpoch: number;
  promptWord: string | null;
  statusLine: string | null;
  progressLabel: string;
  blockedMessage: string | null;
  showGazeDot: boolean;
  gazePx: { x: number; y: number } | null;
};

export function GlanceLabKeyboard({
  planeLeft,
  planeTop,
  geometry,
  highlightKey,
  highlightEpoch,
  promptWord,
  statusLine,
  progressLabel,
  blockedMessage,
  showGazeDot,
  gazePx,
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

  const hl = highlightKey
    ? geometry.letters.find((k) => k.id === highlightKey)
    : null;

  return (
    <div
      data-glance-lab-root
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
      <style>{`
        @keyframes glance-ring-in {
          from { opacity: 0; transform: scale(0.82); }
          to { opacity: 1; transform: scale(1); }
        }
      `}</style>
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
          <div style={{ fontSize: 42, fontWeight: 700, letterSpacing: 2 }}>
            {promptWord}
          </div>
        ) : null}
        <div style={{ fontSize: 14, opacity: 0.55 }}>
          {statusLine} · {progressLabel}
        </div>
      </div>

      {geometry.keys.map((k) => (
        <div
          key={k.id}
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
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.12)",
            fontSize: Math.max(14, k.height * 0.42),
            fontWeight: 600,
            color: "rgba(232,230,225,0.92)",
          }}
        >
          {k.label}
        </div>
      ))}

      {hl ? (
        <div
          key={highlightEpoch}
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
            transformOrigin: "50% 50%",
            animation: "glance-ring-in 180ms ease-out",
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
