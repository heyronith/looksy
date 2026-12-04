import { applyModel } from "./fitCalibration";
import { median } from "./linalg";
import type {
  CalibrationModelV1,
  CollectedSample,
  GeometryHypothesisId,
  GeometryHypothesisResult,
  PlaneBounds,
  Point2,
} from "./types";

type Transform = (p: Point2, vector: number[]) => { point: Point2; vector: number[] };

function medianPxFor(
  model: CalibrationModelV1,
  samples: CollectedSample[],
  plane: PlaneBounds,
  transform: Transform,
): number | null {
  const errs: number[] = [];
  for (const s of samples) {
    if (s.features.validity !== "valid" || !s.features.vector) continue;
    const raw = applyModel(model, s.features.vector);
    const { point } = transform(raw, s.features.vector);
    const dx = (point.x - s.target.x) * plane.width;
    const dy = (point.y - s.target.y) * plane.height;
    errs.push(Math.hypot(dx, dy));
  }
  return median(errs);
}

/**
 * Probe common coordinate / feature-sign mistakes on held-out residuals.
 * A large improvement under a hypothesis is a diagnostic signal — not a fix by itself.
 */
export function runGeometryHypotheses(
  model: CalibrationModelV1,
  validationSamples: CollectedSample[],
  plane: PlaneBounds,
): GeometryHypothesisResult[] {
  const hypotheses: Array<{
    id: GeometryHypothesisId;
    label: string;
    note: string;
    transform: Transform;
  }> = [
    {
      id: "identity",
      label: "Identity (current)",
      note: "Baseline predictions as fitted.",
      transform: (p, v) => ({ point: p, vector: v }),
    },
    {
      id: "swap_xy",
      label: "Swap X/Y",
      note: "Would help if axes were transposed in mapping.",
      transform: (p, v) => ({ point: { x: p.y, y: p.x }, vector: v }),
    },
    {
      id: "mirror_x",
      label: "Mirror X (1−x)",
      note: "Would help if horizontal mirroring (e.g. selfie flip) was missed.",
      transform: (p, v) => ({ point: { x: 1 - p.x, y: p.y }, vector: v }),
    },
    {
      id: "mirror_y",
      label: "Mirror Y (1−y)",
      note: "Would help if vertical origin were inverted.",
      transform: (p, v) => ({ point: { x: p.x, y: 1 - p.y }, vector: v }),
    },
    {
      id: "mirror_xy",
      label: "Mirror X and Y",
      note: "Combined axis flips.",
      transform: (p, v) => ({ point: { x: 1 - p.x, y: 1 - p.y }, vector: v }),
    },
    {
      id: "negate_iris_u",
      label: "Negate iris U features",
      note: "Sign-flip probe on horizontal iris ratios (no refit — diagnostic only).",
      transform: (_p, v) => {
        const nv = v.slice();
        for (const i of [0, 2, 4]) nv[i] = -(nv[i] ?? 0);
        const point = applyModel(model, nv);
        return { point, vector: nv };
      },
    },
    {
      id: "negate_iris_v",
      label: "Negate iris V features",
      note: "Diagnostic sign flip on vertical iris ratios.",
      transform: (_p, v) => {
        const nv = v.slice();
        for (const i of [1, 3, 5]) nv[i] = -(nv[i] ?? 0);
        const point = applyModel(model, nv);
        return { point, vector: nv };
      },
    },
    {
      id: "swap_eyes",
      label: "Swap left/right eye features",
      note: "Would help if left/right iris channels were crossed.",
      transform: (_p, v) => {
        const nv = v.slice();
        // left_u/v <-> right_u/v
        [nv[0], nv[2]] = [nv[2]!, nv[0]!];
        [nv[1], nv[3]] = [nv[3]!, nv[1]!];
        const point = applyModel(model, nv);
        return { point, vector: nv };
      },
    },
  ];

  const results: GeometryHypothesisResult[] = [];
  let identityPx: number | null = null;
  for (const h of hypotheses) {
    const med = medianPxFor(model, validationSamples, plane, h.transform);
    if (h.id === "identity") identityPx = med;
    results.push({
      id: h.id,
      label: h.label,
      medianErrorPx: med,
      medianErrorNorm:
        med == null || plane.width <= 0
          ? null
          : med / Math.max(plane.width, plane.height),
      deltaMedianPx:
        identityPx == null || med == null ? null : med - identityPx,
      note: h.note,
    });
  }
  return results;
}
