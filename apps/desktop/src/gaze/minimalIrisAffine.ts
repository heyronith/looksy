import { isFitEligibleTargetId } from "./fitCalibration";
import { isUsableFrameSize, toPixelCoords, type FrameSize } from "./frameGeometry";
import { median, percentile, ridgeRegression } from "./linalg";
import { MESH, type CollectedSample, type FaceFeaturesV1, type PlaneBounds, type Point2 } from "./types";

export type MinimalIrisVariant =
  | "eyelid_v"
  | "eye_width_v";

export type MinimalIrisFeatures = {
  u: number;
  v: number;
  note: string;
};

const MIN_SPAN = 1e-4;

function meshPoint(
  landmarks: FaceFeaturesV1["face_landmarks"],
  index: number,
): Point2 | null {
  const p = landmarks[index];
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  return { x: p.x, y: p.y };
}

function irisCenter(features: FaceFeaturesV1, side: "left" | "right"): Point2 | null {
  const idx = side === "left" ? MESH.LEFT_IRIS_CENTER : MESH.RIGHT_IRIS_CENTER;
  return meshPoint(features.face_landmarks, idx);
}

function corners(
  features: FaceFeaturesV1,
  side: "left" | "right",
): { outer: Point2; inner: Point2 } | null {
  if (side === "left") {
    const outer = meshPoint(features.face_landmarks, MESH.LEFT_EYE_OUTER);
    const inner = meshPoint(features.face_landmarks, MESH.LEFT_EYE_INNER);
    if (outer && inner) return { outer, inner };
  } else {
    const outer = meshPoint(features.face_landmarks, MESH.RIGHT_EYE_OUTER);
    const inner = meshPoint(features.face_landmarks, MESH.RIGHT_EYE_INNER);
    if (outer && inner) return { outer, inner };
  }
  return null;
}

function lids(
  features: FaceFeaturesV1,
  side: "left" | "right",
): { upper: Point2; lower: Point2 } | null {
  const upper = meshPoint(
    features.face_landmarks,
    side === "left" ? MESH.LEFT_EYE_UPPER : MESH.RIGHT_EYE_UPPER,
  );
  const lower = meshPoint(
    features.face_landmarks,
    side === "left" ? MESH.LEFT_EYE_LOWER : MESH.RIGHT_EYE_LOWER,
  );
  if (upper && lower) return { upper, lower };
  return null;
}

/**
 * Binocular mean iris displacement relative to eye midpoints.
 * - eyelid_v: vertical scale from eyelid opening (floored vs eye width)
 * - eye_width_v: vertical scale = horizontal eye width (tests eyelid corruption)
 */
export function extractMinimalIris(
  features: FaceFeaturesV1,
  variant: MinimalIrisVariant,
  frame: FrameSize | null,
): MinimalIrisFeatures | null {
  const sides: Array<"left" | "right"> = ["left", "right"];
  const us: number[] = [];
  const vs: number[] = [];
  let note = "";

  for (const side of sides) {
    const iris = irisCenter(features, side);
    const c = corners(features, side);
    if (!iris || !c) continue;

    if (isUsableFrameSize(frame)) {
      const i = toPixelCoords(iris, frame!);
      const o = toPixelCoords(c.outer, frame!);
      const n = toPixelCoords(c.inner, frame!);
      const midX = (o.x + n.x) / 2;
      const midY = (o.y + n.y) / 2;
      const horiz = Math.hypot(n.x - o.x, n.y - o.y);
      if (horiz < 1) continue;
      let vScale = horiz;
      if (variant === "eyelid_v") {
        const lid = lids(features, side);
        if (lid) {
          const up = toPixelCoords(lid.upper, frame!);
          const lo = toPixelCoords(lid.lower, frame!);
          const span = Math.abs(lo.y - up.y);
          vScale = Math.max(span, horiz * 0.15);
        }
        note = "Pixel-space binocular iris; v scaled by eyelid opening (floored).";
      } else {
        note =
          "Pixel-space binocular iris; v scaled by eye width (eyelid-independent).";
      }
      us.push((i.x - midX) / horiz);
      vs.push((i.y - midY) / vScale);
    } else {
      const midX = (c.outer.x + c.inner.x) / 2;
      const midY = (c.outer.y + c.inner.y) / 2;
      const dx = Math.abs(c.inner.x - c.outer.x);
      if (dx < MIN_SPAN) continue;
      let dy = dx;
      if (variant === "eyelid_v") {
        const lid = lids(features, side);
        if (lid) {
          dy = Math.max(Math.abs(lid.lower.y - lid.upper.y), dx * 0.15);
        }
        note = "Normalized binocular iris; v from eyelids (floored).";
      } else {
        note = "Normalized binocular iris; v from eye width (eyelid-independent).";
      }
      us.push((iris.x - midX) / dx);
      vs.push((iris.y - midY) / dy);
    }
  }

  if (!us.length) return null;
  const u = us.reduce((a, b) => a + b, 0) / us.length;
  const v = vs.reduce((a, b) => a + b, 0) / vs.length;
  if (![u, v].every(Number.isFinite)) return null;
  return { u, v, note };
}

export type MinimalIrisModel = {
  variant: MinimalIrisVariant;
  betaX: number[];
  betaY: number[];
  trainSampleCount: number;
  note: string;
};

export type MinimalIrisEval = {
  variant: MinimalIrisVariant;
  heldOutMedianPx: number | null;
  heldOutP90Px: number | null;
  heldOutMedianAbsDxPx: number | null;
  heldOutMedianAbsDyPx: number | null;
  signedBiasDxPx: number | null;
  signedBiasDyPx: number | null;
  trainRmseNorm: number | null;
  note: string;
};

function predict(model: MinimalIrisModel, u: number, v: number): Point2 {
  const phi = [1, u, v];
  let x = 0;
  let y = 0;
  for (let i = 0; i < 3; i += 1) {
    x += model.betaX[i]! * phi[i]!;
    y += model.betaY[i]! * phi[i]!;
  }
  return { x, y };
}

/**
 * Fit minimal affine [1,u,v]→(x,y) on fit-eligible samples only.
 * `uv` must align 1:1 with `samples` (null when extract failed for that frame).
 */
export function fitMinimalIrisAffine(options: {
  samples: CollectedSample[];
  uv: Array<MinimalIrisFeatures | null>;
  variant: MinimalIrisVariant;
  ridgeLambda?: number;
}): MinimalIrisModel {
  if (options.samples.length !== options.uv.length) {
    throw new Error("samples/uv length mismatch");
  }
  const lambda = options.ridgeLambda ?? 0.08;
  const phi: number[][] = [];
  const yx: number[] = [];
  const yy: number[] = [];
  let note = "";
  for (let i = 0; i < options.samples.length; i += 1) {
    const s = options.samples[i]!;
    const f = options.uv[i];
    if (!f || !isFitEligibleTargetId(s.targetId)) continue;
    phi.push([1, f.u, f.v]);
    yx.push(s.target.x);
    yy.push(s.target.y);
    note = f.note;
  }
  if (phi.length < 6) {
    throw new Error(`Need ≥6 fit samples for minimal iris (got ${phi.length})`);
  }
  return {
    variant: options.variant,
    betaX: ridgeRegression(phi, yx, lambda),
    betaY: ridgeRegression(phi, yy, lambda),
    trainSampleCount: phi.length,
    note,
  };
}

export function evaluateMinimalIrisAffine(options: {
  model: MinimalIrisModel;
  samples: CollectedSample[];
  uv: Array<MinimalIrisFeatures | null>;
  /** Usually val-* only. */
  evalTargetFilter: (targetId: string) => boolean;
  calibrationPlane: PlaneBounds;
}): MinimalIrisEval {
  const abs: number[] = [];
  const absDx: number[] = [];
  const absDy: number[] = [];
  const signedDx: number[] = [];
  const signedDy: number[] = [];
  const trainRes: number[] = [];

  for (let i = 0; i < options.samples.length; i += 1) {
    const s = options.samples[i]!;
    const f = options.uv[i];
    if (!f) continue;
    const pred = predict(options.model, f.u, f.v);
    const dx = (pred.x - s.target.x) * options.calibrationPlane.width;
    const dy = (pred.y - s.target.y) * options.calibrationPlane.height;
    if (isFitEligibleTargetId(s.targetId)) {
      trainRes.push(Math.hypot(pred.x - s.target.x, pred.y - s.target.y));
    }
    if (!options.evalTargetFilter(s.targetId)) continue;
    abs.push(Math.hypot(dx, dy));
    absDx.push(Math.abs(dx));
    absDy.push(Math.abs(dy));
    signedDx.push(dx);
    signedDy.push(dy);
  }

  const mean = (xs: number[]) =>
    xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

  return {
    variant: options.model.variant,
    heldOutMedianPx: median(abs),
    heldOutP90Px: percentile(abs, 90),
    heldOutMedianAbsDxPx: median(absDx),
    heldOutMedianAbsDyPx: median(absDy),
    signedBiasDxPx: mean(signedDx),
    signedBiasDyPx: mean(signedDy),
    trainRmseNorm: trainRes.length
      ? Math.sqrt(trainRes.reduce((s, e) => s + e * e, 0) / trainRes.length)
      : null,
    note: options.model.note,
  };
}
