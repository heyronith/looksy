import {
  freshAuditSeed,
  mulberry32,
  shuffleInPlace,
  visitOrderMap,
} from "./auditTargets";
import { ninePointTargets, validationTargets } from "./targets";
import type { CalibrationTarget } from "./types";

export { visitOrderMap, freshAuditSeed };

export type HeadOrientationBlock =
  | "neutral_train"
  | "neutral_repeat"
  | "head_pitch_up"
  | "head_pitch_down"
  | "head_yaw_left"
  | "head_yaw_right"
  | "validation";

const HEAD_BLOCKS: Array<{
  blockId: HeadOrientationBlock;
  prefix: string;
  cue: string;
}> = [
  {
    blockId: "head_pitch_up",
    prefix: "test-pitch-up",
    cue: "Chin slightly up — keep eyes on the target",
  },
  {
    blockId: "head_pitch_down",
    prefix: "test-pitch-down",
    cue: "Chin slightly down — keep eyes on the target",
  },
  {
    blockId: "head_yaw_left",
    prefix: "test-yaw-left",
    cue: "Turn head slightly left — keep eyes on the target",
  },
  {
    blockId: "head_yaw_right",
    prefix: "test-yaw-right",
    cue: "Turn head slightly right — keep eyes on the target",
  },
];

/** Five locations (center + corners) for controlled head-orientation probes. */
export function headProbeLocations(
  nine: CalibrationTarget[],
): CalibrationTarget[] {
  const center =
    nine.find((t) => Math.abs(t.x - 0.5) < 1e-9 && Math.abs(t.y - 0.5) < 1e-9) ??
    nine[4]!;
  const corners = nine.filter(
    (t) => t.id !== center.id && (t.x < 0.2 || t.x > 0.8) && (t.y < 0.2 || t.y > 0.8),
  );
  // Prefer 4 true corners; fall back to extremes.
  const picked =
    corners.length >= 4
      ? corners.slice(0, 4)
      : nine.filter((t) => t.id !== center.id).slice(0, 4);
  return [center, ...picked];
}

/**
 * Task 03.9 plan:
 * - Neutral train (`cal-*`, block `neutral_train`) — only fit/norm eligible set.
 * - Neutral repeat (`test-neutral-*`) — repeatability; excluded from fit/norm.
 * - Controlled head blocks (`test-*`) — entire blocks excluded from fit/norm.
 * - Untouched `val-*` — held-out accuracy; never used for selection/correction.
 */
export function headPosePlan(options?: { seed?: number }): CalibrationTarget[] {
  const seed = options?.seed ?? 309;
  const rand = mulberry32(seed);
  const train = shuffleInPlace([...ninePointTargets()], rand).map((t) => ({
    ...t,
    blockId: "neutral_train" as const,
    headCue: "Neutral head — face the screen naturally",
  }));

  const probes = headProbeLocations(train);
  const neutralRepeat = shuffleInPlace(
    probes.map((t) => ({
      id: `test-neutral-${t.id}`,
      x: t.x,
      y: t.y,
      revisitOf: t.id,
      blockId: "neutral_repeat" as const,
      headCue: "Neutral head again — same pose as training",
    })),
    rand,
  );

  const headBlocks: CalibrationTarget[] = [];
  for (const hb of HEAD_BLOCKS) {
    const block = shuffleInPlace(
      probes.map((t) => ({
        id: `${hb.prefix}-${t.id}`,
        x: t.x,
        y: t.y,
        revisitOf: t.id,
        blockId: hb.blockId,
        headCue: hb.cue,
      })),
      rand,
    );
    headBlocks.push(...block);
  }

  const vals = validationTargets().map((t) => ({
    ...t,
    blockId: "validation" as const,
    headCue: "Neutral head — validation only",
  }));

  const plan = [...train, ...neutralRepeat, ...headBlocks, ...vals];

  const indexOf = (id: string) => plan.findIndex((t) => t.id === id);
  for (const t of plan) {
    if (!t.revisitOf) continue;
    const src = indexOf(t.revisitOf);
    const rev = indexOf(t.id);
    if (src < 0 || rev < 0 || src >= rev) {
      throw new Error(
        `Head-pose plan invariant violated: ${t.id} before source ${t.revisitOf}`,
      );
    }
  }
  return plan;
}

export function isHeadTestTargetId(id: string): boolean {
  return id.startsWith("test-");
}
