/**
 * Fullscreen eye-swipe QWERTY UI (Task 05.3).
 */

import { useMemo } from "react";
import {
  computeKeyboardGeometryPx,
  type KeyRectPx,
  type KeyboardGeometryPx,
} from "./keyboardLayout";

type Props = {
  viewportWidth: number;
  viewportHeight: number;
  text: string;
  candidates: string[];
  prompt?: string | null;
  showGazeDot: boolean;
  gazePx: { x: number; y: number } | null;
  pad: KeyRectPx | null;
  dwellTargetId: string | null;
  dwellProgress: number;
  statusLine?: string | null;
};

export function EyeSwipeKeyboard({
  viewportWidth,
  viewportHeight,
  text,
  candidates,
  prompt,
  showGazeDot,
  gazePx,
  pad,
  dwellTargetId,
  dwellProgress,
  statusLine,
}: Props) {
  const geo: KeyboardGeometryPx = useMemo(
    () => computeKeyboardGeometryPx(viewportWidth, viewportHeight),
    [viewportWidth, viewportHeight],
  );

  // Candidate bar sits above the action strip with no overlap.
  const candidateH = Math.max(36, viewportHeight * 0.06);
  const candidateGap = 8;
  const candidateTop = Math.max(
    prompt ? 56 : 24,
    geo.actionStrip.y - candidateH - candidateGap,
  );
  const textTop = prompt ? 48 : 16;
  const textH = Math.max(48, candidateTop - textTop - 8);

  return (
    <div
      className="eye-swipe-root"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        background:
          "linear-gradient(180deg, #1a1f2a 0%, #12151c 40%, #0d1016 100%)",
        color: "#e8e6e1",
        fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
        userSelect: "none",
      }}
    >
      {prompt ? (
        <div
          style={{
            position: "absolute",
            top: 12,
            left: 24,
            right: 24,
            textAlign: "center",
            fontSize: 18,
            opacity: 0.85,
          }}
        >
          {prompt}
        </div>
      ) : null}

      <div
        style={{
          position: "absolute",
          left: 24,
          right: 24,
          top: textTop,
          height: textH,
          borderRadius: 8,
          background: "rgba(255,255,255,0.06)",
          border: "1px solid rgba(255,255,255,0.12)",
          padding: "12px 16px",
          fontSize: 28,
          lineHeight: 1.3,
          overflow: "hidden",
        }}
      >
        {text || <span style={{ opacity: 0.35 }}>…</span>}
      </div>

      <div
        data-candidate-bar
        style={{
          position: "absolute",
          left: 24,
          right: 24,
          top: candidateTop,
          height: candidateH,
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: 12,
        }}
      >
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            data-candidate={i}
            style={{
              borderRadius: 8,
              background:
                i === 0 ? "rgba(120,160,220,0.22)" : "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.14)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 20,
              fontWeight: i === 0 ? 600 : 400,
            }}
          >
            {candidates[i] ?? ""}
          </div>
        ))}
      </div>

      <div
        data-action-strip
        style={{
          position: "absolute",
          left: geo.actionStrip.x,
          top: geo.actionStrip.y,
          width: geo.actionStrip.width,
          height: geo.actionStrip.height,
          background: "rgba(255,255,255,0.03)",
          borderTop: "1px solid rgba(255,255,255,0.08)",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
          pointerEvents: "none",
        }}
      />

      {geo.keys.map((k) => {
        const active = dwellTargetId === k.id;
        return (
          <div
            key={k.id}
            style={{
              position: "absolute",
              left: k.x,
              top: k.y,
              width: k.width,
              height: k.height,
              borderRadius: 10,
              background: active
                ? "rgba(160,190,240,0.28)"
                : "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.16)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: k.kind === "letter" ? 22 : 18,
              letterSpacing: k.id === "space" ? 2 : 0,
              boxSizing: "border-box",
            }}
          >
            {k.label}
            {active && dwellProgress > 0 ? (
              <DwellRing progress={dwellProgress} />
            ) : null}
          </div>
        );
      })}

      {pad ? (
        <div
          style={{
            position: "absolute",
            left: pad.x,
            top: pad.y,
            width: pad.width,
            height: pad.height,
            borderRadius: 8,
            background: "rgba(220,180,100,0.35)",
            border: "1px solid rgba(240,200,120,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          ↔
        </div>
      ) : null}

      {showGazeDot && gazePx ? (
        <div
          style={{
            position: "absolute",
            left: gazePx.x - 6,
            top: gazePx.y - 6,
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "rgba(255,255,255,0.35)",
            boxShadow: "0 0 0 1px rgba(0,0,0,0.25)",
            pointerEvents: "none",
          }}
        />
      ) : null}

      {statusLine ? (
        <div
          style={{
            position: "absolute",
            left: 16,
            bottom: 8,
            fontSize: 12,
            opacity: 0.55,
          }}
        >
          {statusLine}
        </div>
      ) : null}
    </div>
  );
}

function DwellRing({ progress }: { progress: number }) {
  const p = Math.max(0, Math.min(1, progress));
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      style={{ position: "absolute", right: 4, top: 4 }}
    >
      <circle
        cx="14"
        cy="14"
        r="10"
        fill="none"
        stroke="rgba(255,255,255,0.2)"
        strokeWidth="3"
      />
      <circle
        cx="14"
        cy="14"
        r="10"
        fill="none"
        stroke="rgba(180,210,255,0.95)"
        strokeWidth="3"
        strokeDasharray={`${2 * Math.PI * 10}`}
        strokeDashoffset={`${2 * Math.PI * 10 * (1 - p)}`}
        transform="rotate(-90 14 14)"
      />
    </svg>
  );
}
