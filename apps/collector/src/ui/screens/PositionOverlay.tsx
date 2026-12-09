import {
  useCallback,
  useEffect,
  useRef,
  type CSSProperties,
  type RefObject,
} from "react";
import { useMetersUi } from "../useMetersUi";
import type { MetersRef } from "../types";

/** Assign srcObject only when the MediaStream identity changes (no flicker). */
function syncStream(el: HTMLVideoElement, stream: MediaStream | null): void {
  if (!stream || el.srcObject === stream) return;
  el.srcObject = stream;
  void el.play().catch(() => {});
}

function currentStream(
  videoRef: RefObject<HTMLVideoElement | null>,
): MediaStream | null {
  const s = videoRef.current?.srcObject;
  return s instanceof MediaStream ? s : null;
}

export function PositionOverlay(props: {
  metersRef: MetersRef;
  videoRef: RefObject<HTMLVideoElement | null>;
}) {
  const m = useMetersUi(props.metersRef);
  const { videoRef } = props;
  const previewRef = useRef<HTMLVideoElement | null>(null);

  // Stable callback ref: never re-invoked on re-render.
  const setPreview = useCallback(
    (el: HTMLVideoElement | null) => {
      previewRef.current = el;
      if (el) syncStream(el, currentStream(videoRef));
    },
    [videoRef],
  );

  // The camera stream may arrive after mount; poll identity (cheap, no render).
  useEffect(() => {
    const id = window.setInterval(() => {
      const el = previewRef.current;
      if (el) syncStream(el, currentStream(videoRef));
    }, 250);
    return () => window.clearInterval(id);
  }, [videoRef]);

  const box = m?.faceBoxNorm;
  const outlineStyle: CSSProperties = box
    ? {
        left: `${box.minX * 100}%`,
        top: `${box.minY * 100}%`,
        width: `${(box.maxX - box.minX) * 100}%`,
        height: `${(box.maxY - box.minY) * 100}%`,
      }
    : {
        left: `${((m?.faceCentreNormX ?? 0.5) - 0.1) * 100}%`,
        top: `${((m?.faceCentreNormY ?? 0.42) - 0.14) * 100}%`,
        width: "20%",
        height: "28%",
      };
  return (
    <>
      <div className="preview-wrap">
        <video muted playsInline autoPlay ref={setPreview} />
        <div
          className={`face-outline${m?.faceOk ? " ok" : ""}`}
          style={outlineStyle}
        />
      </div>
      <div className="meter">
        Distance {m?.distanceMm != null ? `${(m.distanceMm / 10).toFixed(0)} cm` : "—"}
        <div className="meter-track">
          <div className="meter-band" style={{ left: "25%", width: "50%" }} />
          <div className="meter-needle" style={{ left: `${(m?.distanceFrac ?? 0.5) * 100}%` }} />
        </div>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span>closer ←</span>
          <span>→ further</span>
        </div>
      </div>
      <div className="meter">
        Lighting:{" "}
        <strong
          style={{
            color:
              m?.lighting === "ok"
                ? "var(--ok)"
                : m?.lighting === "warn"
                  ? "var(--warn)"
                  : "var(--bad)",
          }}
        >
          {m?.lighting ?? "—"}
        </strong>
        {m && m.lighting !== "ok" ? (
          <div className="tip">add light in front of you</div>
        ) : null}
      </div>
    </>
  );
}
