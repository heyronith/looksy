import { useEffect, useRef } from "react";
import type { FaceFeaturesV1 } from "../tracking/types";

type Props = {
  width: number;
  height: number;
  features: FaceFeaturesV1 | null;
  /** Mirror preview to match typical user-facing webcam. */
  mirrored?: boolean;
};

/**
 * Draws observed landmark positions only.
 * Does not draw estimated screen/keyboard gaze.
 */
export function LandmarkOverlay({ width, height, features, mirrored = true }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);
    if (!features) return;

    ctx.save();
    if (mirrored) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }

    const drawPoints = (
      pts: FaceFeaturesV1["face_landmarks"],
      color: string,
      radius: number,
    ) => {
      ctx.fillStyle = color;
      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    // Face mesh: subdued; eyes/iris: lavender accents for clarity.
    drawPoints(features.face_landmarks, "rgba(236, 232, 244, 0.28)", 1.1);
    drawPoints(features.left_eye, "rgba(183, 166, 227, 0.95)", 1.8);
    drawPoints(features.right_eye, "rgba(183, 166, 227, 0.95)", 1.8);
    drawPoints(features.left_iris, "#f4e8ff", 2.4);
    drawPoints(features.right_iris, "#f4e8ff", 2.4);

    ctx.restore();
  }, [width, height, features, mirrored]);

  return (
    <canvas
      ref={canvasRef}
      className="landmark-overlay"
      aria-hidden="true"
      style={{ width: "100%", height: "100%" }}
    />
  );
}
