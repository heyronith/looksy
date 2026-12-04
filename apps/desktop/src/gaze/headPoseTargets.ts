import {
  freshAuditSeed,
  mulberry32,
  shuffleInPlace,
  visitOrderMap,
} from "./auditTargets";
import { ninePointTargets, validationTargets } from "./targets";
import type { CalibrationTarget } from "./types";

export { visitOrderMap, freshAuditSeed };

export type HeadOrientationKind =
  | "neutral"
  | "pitch_up"
  | "pitch_down"
  | "yaw_left"
  | "yaw_right";

export type HeadBlockRole = "train" | "test" | "repeat" | "validation";

const POSE_KINDS: Array<{
  kind: Exclude<HeadOrientationKind, "neutral">;
  cue: string;
}> = [
  {
    kind: "pitch_up",
    cue: "Chin slightly up — keep eyes on the target",
  },
  {
    kind: "pitch_down",
    cue: "Chin slightly down — keep eyes on the target",
  },
  {
    kind: "yaw_left",
    cue: "Turn head slightly left — keep eyes on the target",
  },
  {
    kind: "yaw_right",
    cue: "Turn head slightly right — keep eyes on the target",
  },
];

/** Explicit train-block membership for Task 03.9 (not unknown-ID permissive). */
export function isHeadPoseTrainBlockId(blockId: string | null | undefined): boolean {
  if (!blockId) return false;
  return blockId === "neutral_train" || blockId.startsWith("train_");
}

export function isHeadPoseTestBlockId(blockId: string | null | undefined): boolean {
  if (!blockId) return false;
  return blockId.startsWith("test_");
}

/** Five locations (center + corners) for controlled head-orientation probes. */
export function headProbeLocations(
  nine: CalibrationTarget[],
): CalibrationTarget[] {
  const center =
    nine.find((t) => Math.abs(t.x - 0.5) < 1e-9 && Math.abs(t.y - 0.5) < 1e-9) ??
    nine[4]!;
  const corners = nine.filter(
    (t) =>
      t.id !== center.id &&
      (t.x < 0.2 || t.x > 0.8) &&
      (t.y < 0.2 || t.y > 0.8),
  );
  const picked =
    corners.length >= 4
      ? corners.slice(0, 4)
      : nine.filter((t) => t.id !== center.id).slice(0, 4);
  return [center, ...picked];
}

function poseBlockTargets(options: {
  role: "train" | "test";
  kind: Exclude<HeadOrientationKind, "neutral">;
  probes: CalibrationTarget[];
  cue: string;
  rand: () => number;
}): CalibrationTarget[] {
  const { role, kind, probes, cue, rand } = options;
  const prefix = role === "train" ? "train" : "test";
  const blockId = `${prefix}_${kind}`;
  return shuffleInPlace(
    probes.map((t) => ({
      id: `${prefix}-${kind}-${t.id}`,
      x: t.x,
      y: t.y,
      revisitOf: t.id,
      blockId,
      headCue: cue,
    })),
    rand,
  );
}

/**
 * Task 03.9 plan (bounded burden):
 * - Neutral train: 9 `cal-*` (fit).
 * - Pose-diverse TRAIN blocks (center/corners × pitch± / yaw±), randomized order.
 * - Independent TEST blocks at the same probe locations, separately randomized.
 * - Late neutral repeat after stress blocks (excluded from fit/norm).
 * - Untouched spatial `val-*`.
 *
 * Fit eligibility uses explicit train block ids (`neutral_train`, `train_*`)
 * plus target id prefixes (`cal-*`, `train-*`); `test-*` / `val-*` never fit.
 */
export function headPosePlan(options?: { seed?: number }): CalibrationTarget[] {
  const seed = options?.seed ?? 309;
  const rand = mulberry32(seed);
  const trainRand = mulberry32(seed ^ 0x9e3779b9);
  const testRand = mulberry32(seed ^ 0x85ebca6b);

  const neutralTrain = shuffleInPlace([...ninePointTargets()], rand).map(
    (t) => ({
      ...t,
      blockId: "neutral_train",
      headCue: "Neutral head — face the screen naturally",
    }),
  );
  const probes = headProbeLocations(neutralTrain);

  const poseTrainOrder = shuffleInPlace([...POSE_KINDS], trainRand);
  const poseTrainBlocks: CalibrationTarget[] = [];
  for (const hb of poseTrainOrder) {
    poseTrainBlocks.push(
      ...poseBlockTargets({
        role: "train",
        kind: hb.kind,
        probes,
        cue: hb.cue,
        rand: trainRand,
      }),
    );
  }

  const poseTestOrder = shuffleInPlace([...POSE_KINDS], testRand);
  const poseTestBlocks: CalibrationTarget[] = [];
  for (const hb of poseTestOrder) {
    poseTestBlocks.push(
      ...poseBlockTargets({
        role: "test",
        kind: hb.kind,
        probes,
        cue: `${hb.cue} (independent test)`,
        rand: testRand,
      }),
    );
  }

  // Late neutral repeat after head stress — excluded from fit/norm.
  const lateNeutral = shuffleInPlace(
    probes.map((t) => ({
      id: `test-neutral-late-${t.id}`,
      x: t.x,
      y: t.y,
      revisitOf: t.id,
      blockId: "test_neutral_late",
      headCue: "Neutral head again — after head-stress blocks",
    })),
    rand,
  );

  const vals = validationTargets().map((t) => ({
    ...t,
    blockId: "validation",
    headCue: "Neutral head — untouched validation",
  }));

  const plan = [
    ...neutralTrain,
    ...poseTrainBlocks,
    ...poseTestBlocks,
    ...lateNeutral,
    ...vals,
  ];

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
  // All train pose blocks before any test pose block.
  const firstTest = plan.findIndex((t) => t.id.startsWith("test-"));
  const lastTrainPose = plan.reduce(
    (acc, t, i) => (t.id.startsWith("train-") ? i : acc),
    -1,
  );
  if (firstTest >= 0 && lastTrainPose >= 0 && lastTrainPose >= firstTest) {
    throw new Error("Head-pose plan: train pose blocks must precede test blocks");
  }
  return plan;
}

export function isHeadTestTargetId(id: string): boolean {
  return id.startsWith("test-");
}

export function isHeadTrainTargetId(id: string): boolean {
  return id.startsWith("cal-") || id.startsWith("train-");
}
