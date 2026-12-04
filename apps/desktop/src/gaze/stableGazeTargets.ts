import {
  freshAuditSeed,
  mulberry32,
  shuffleInPlace,
  visitOrderMap,
} from "./auditTargets";
import { ninePointTargets, validationTargets } from "./targets";
import type { CalibrationTarget } from "./types";

export { visitOrderMap, freshAuditSeed };

/**
 * Task 03.8 plan: two time-separated fixation blocks of the same nine
 * locations, plus untouched validation.
 *
 * - Block `early`: fit-eligible `cal-*` (train + featureNorm only).
 * - Mid revisits after sources (excluded from fit).
 * - Block `late`: same (x,y) as early, ids `late-*` with `revisitOf` → excluded
 *   from fit; used for repeatability across time.
 * - `val-*` at the end — never used for fit, selection, or adaptive correction.
 */
export function stableGazePlan(options?: {
  seed?: number;
}): CalibrationTarget[] {
  const seed = options?.seed ?? 308;
  const rand = mulberry32(seed);
  const early = shuffleInPlace([...ninePointTargets()], rand).map((t) => ({
    ...t,
    blockId: "early" as const,
  }));
  const late = shuffleInPlace(
    early.map((t) => ({
      id: `late-${t.id}`,
      x: t.x,
      y: t.y,
      revisitOf: t.id,
      blockId: "late" as const,
    })),
    rand,
  );
  const vals = validationTargets().map((t) => ({
    ...t,
    blockId: "validation" as const,
  }));

  const center =
    early.find((t) => Math.abs(t.x - 0.5) < 1e-9 && Math.abs(t.y - 0.5) < 1e-9) ??
    early[4]!;
  const corner =
    early.find((t) => t.id !== center.id && (t.x < 0.2 || t.x > 0.8)) ??
    early[0]!;

  const midRevisits: CalibrationTarget[] = [
    {
      id: `revisit-${corner.id}-1`,
      x: corner.x,
      y: corner.y,
      revisitOf: corner.id,
      blockId: "mid",
    },
    {
      id: `revisit-${center.id}-2`,
      x: center.x,
      y: center.y,
      revisitOf: center.id,
      blockId: "mid",
    },
  ];

  const plan: CalibrationTarget[] = [];
  const seen = new Set<string>();
  let fitEmitted = 0;
  let insertedMid = 0;

  for (const t of early) {
    plan.push(t);
    seen.add(t.id);
    fitEmitted += 1;
    if (
      insertedMid < midRevisits.length &&
      seen.has(midRevisits[insertedMid]!.revisitOf!) &&
      fitEmitted >= 3 + insertedMid * 3
    ) {
      plan.push(midRevisits[insertedMid]!);
      insertedMid += 1;
    }
  }
  while (insertedMid < midRevisits.length) {
    plan.push(midRevisits[insertedMid]!);
    insertedMid += 1;
  }

  plan.push(...late);
  plan.push(...vals);

  const indexOf = (id: string) => plan.findIndex((t) => t.id === id);
  for (const t of plan) {
    if (!t.revisitOf) continue;
    const src = indexOf(t.revisitOf);
    const rev = indexOf(t.id);
    if (src < 0 || rev < 0 || src >= rev) {
      throw new Error(
        `Stable-gaze plan invariant violated: ${t.id} before source ${t.revisitOf}`,
      );
    }
  }
  return plan;
}

export function isLateBlockTargetId(id: string): boolean {
  return id.startsWith("late-");
}
