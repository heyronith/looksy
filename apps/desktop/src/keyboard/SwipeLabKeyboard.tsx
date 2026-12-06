/**
 * Swipe-lab keyboard + prompt UI (Task 05.4).
 * Large target word above; 60% centred QWERTY; optional gaze dot.
 */

import type { AccuracyCheckSnapshot } from "./accuracyCheck";
import type { SwipeLabGeometryPx } from "./swipeLabLayout";

type Props = {
  planeLeft: number;
  planeTop: number;
  geometry: SwipeLabGeometryPx;
  promptWord: string | null;
  practice: boolean;
  wordIndex: number;
  wordTotal: number;
  feedback: { top1: string; correct: boolean } | null;
  statusLine: string | null;
  showGazeDot: boolean;
  gazePx: { x: number; y: number } | null;
  accuracy: AccuracyCheckSnapshot | null;
  blockedMessage: string | null;
};

export function SwipeLabKeyboard({
  planeLeft,
  planeTop,
  geometry,
  promptWord,
  practice,
  wordIndex,
  wordTotal,
  feedback,
  statusLine,
  showGazeDot,
  gazePx,
  accuracy,
  blockedMessage,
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

  const promptFont = Math.min(
    96,
    Math.max(42, geometry.prompt.height * 0.28),
  );

  return (
    <div
      data-swipe-lab-root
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
      {/* Prompt area */}
      <div
        style={{
          position: "absolute",
          left: geometry.prompt.x,
          top: geometry.prompt.y,
          width: geometry.prompt.width,
          height: geometry.prompt.height,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
        }}
      >
        {accuracy && accuracy.phase !== "done" ? (
          <>
            <div style={{ fontSize: 18, opacity: 0.7 }}>{accuracy.instruction}</div>
            {accuracy.targetPx ? (
              <div
                style={{
                  position: "absolute",
                  left: accuracy.targetPx.x - 18,
                  top: accuracy.targetPx.y - 18,
                  width: 36,
                  height: 36,
                  borderRadius: "50%",
                  border: "2px solid #7eb8ff",
                  boxShadow: "0 0 0 6px rgba(126,184,255,0.15)",
                }}
              />
            ) : null}
          </>
        ) : feedback ? (
          <div
            style={{
              fontSize: promptFont * 0.7,
              fontWeight: 700,
              color: feedback.correct ? "#7dcea0" : "#e07a7a",
            }}
          >
            {feedback.correct ? "✓" : "✗"} {feedback.top1}
          </div>
        ) : promptWord ? (
          <>
            <div
              style={{
                fontSize: 13,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                opacity: 0.45,
              }}
            >
              {practice ? "Practice" : "Swipe"} · {wordIndex + 1}/{wordTotal}
            </div>
            <div style={{ fontSize: promptFont, fontWeight: 700, letterSpacing: 2 }}>
              {promptWord}
            </div>
          </>
        ) : (
          <div style={{ fontSize: 22, opacity: 0.6 }}>{statusLine}</div>
        )}
        {statusLine && promptWord && !feedback ? (
          <div style={{ fontSize: 14, opacity: 0.5 }}>{statusLine}</div>
        ) : null}
      </div>

      {/* Keyboard */}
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
            borderRadius: 8,
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.1)",
            fontSize: Math.max(14, k.height * 0.38),
            fontWeight: 600,
            color: "rgba(232,230,225,0.9)",
          }}
        >
          {k.label}
        </div>
      ))}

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
            boxShadow: "0 0 10px rgba(126,184,255,0.6)",
          }}
        />
      ) : null}
    </div>
  );
}
