import { useEffect, useRef } from "react";
import {
  mirrorDisplayX,
  videoNormToDisplay,
  type Size,
} from "../tracking/previewGeometry";
import type { FaceFeaturesV1 } from "../tracking/types";

type Props = {
  /** Intrinsic camera frame size. */
  videoSize: Size;
  /** Preview element CSS pixel size. */
  displaySize: Size;
  features: FaceFeaturesV1 | null;
  /** Mirror to match CSS `scaleX(-1)` on the video element. */
  mirrored?: boolean;
};

/**
 * Draws observed landmark positions into the same cover-fit + mirror space
 * as the preview video. Does not draw estimated screen/keyboard gaze.
 */
export function LandmarkOverlay({
  videoSize,
  displaySize,
  features,
  mirrored = true,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const { width: dw, height: dh } = displaySize;
    if (!canvas || dw <= 0 || dh <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(dw * dpr);
    canvas.height = Math.round(dh * dpr);
    canvas.style.width = `${dw}px`;
    canvas.style.height = `${dh}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, dw, dh);
    if (!features) return;

    const drawPoints = (
      pts: FaceFeaturesV1["face_landmarks"],
      color: string,
      radius: number,
    ) => {
      ctx.fillStyle = color;
      for (const p of pts) {
        const mapped = videoNormToDisplay(p.x, p.y, videoSize, displaySize);
        const x = mirrored ? mirrorDisplayX(mapped.x, dw) : mapped.x;
        const y = mapped.y;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    drawPoints(features.face_landmarks, "rgba(236, 232, 244, 0.28)", 1.1);
    drawPoints(features.left_eye, "rgba(183, 166, 227, 0.95)", 1.8);
    drawPoints(features.right_eye, "rgba(183, 166, 227, 0.95)", 1.8);
    drawPoints(features.left_iris, "#f4e8ff", 2.4);
    drawPoints(features.right_iris, "#f4e8ff", 2.4);
  }, [videoSize, displaySize, features, mirrored]);

  return <canvas ref={canvasRef} className="landmark-overlay" aria-hidden="true" />;
}
