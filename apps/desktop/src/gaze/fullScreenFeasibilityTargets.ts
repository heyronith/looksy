import {
  freshAuditSeed,
  mulberry32,
  shuffleInPlace,
  visitOrderMap,
} from "./auditTargets";
import {
  headProbeLocations,
  isHeadPoseTrainBlockId,
  isHeadPoseTestBlockId,
  isHeadTrainTargetId,
  isHeadTestTargetId,
} from "./headPoseTargets";
import { ninePointTargets, validationTargets } from "./targets";
import type { CalibrationTarget } from "./types";

export {
  freshAuditSeed,
  visitOrderMap,
  isHeadPoseTrainBlockId,
  isHeadPoseTestBlockId,
  isHeadTrainTargetId,
  isHeadTestTargetId,
};

export type ExpectedPoseCue = {
  kind: "neutral" | "pitch_up" | "pitch_down" | "yaw_left" | "yaw_right";
  /** Minimum |delta| vs matched-location neutral baseline (degrees). */
  minAbsDeltaDeg: number;
  primaryAxis: "yaw" | "pitch" | "none";
  /**
   * Geometry-derived sign for right-handed Y-up, face toward +Z (camera):
   * Rx(+θ) turns the nose toward −Y ⇒ chin down is +pitch.
   * Ry(+θ) turns the nose toward +X, which is the subject's left in an
   * unmirrored camera image ⇒ turning left is +yaw.
   * Hardware-verified on 2026-12-04 (M4 MacBook Air orientation check).
   */
  sign: 1 | -1 | 0;
  /** Max |secondary axis| and |roll| vs matched neutral (degrees). */
  maxSecondaryAbsDeg: number;
  maxRollAbsDeg: number;
};

/**
 * Pose cue table. Both axes follow YXZ / Y-up +Z-facing geometry:
 * Rx(+θ) → nose toward −Y ⇒ chin down is +pitch; chin up is −pitch.
 * Ry(+θ) → nose toward +X (subject's left, unmirrored) ⇒ turn left is +yaw;
 * turn right is −yaw. Hardware-verified 2026-12-04.
 */
const POSE_KINDS: Array<{
  kind: Exclude<ExpectedPoseCue["kind"], "neutral">;
  cue: string;
  expected: ExpectedPoseCue;
}> = [
  {
    kind: "pitch_up",
    cue: "Chin slightly up — keep eyes on the target",
    expected: {
      kind: "pitch_up",
      minAbsDeltaDeg: 6,
      primaryAxis: "pitch",
      sign: -1,
      maxSecondaryAbsDeg: 8,
      maxRollAbsDeg: 10,
    },
  },
  {
    kind: "pitch_down",
    cue: "Chin slightly down — keep eyes on the target",
    expected: {
      kind: "pitch_down",
      minAbsDeltaDeg: 6,
      primaryAxis: "pitch",
      sign: 1,
      maxSecondaryAbsDeg: 8,
      maxRollAbsDeg: 10,
    },
  },
  {
    kind: "yaw_left",
    cue: "Turn head slightly left — keep eyes on the target",
    expected: {
      kind: "yaw_left",
      minAbsDeltaDeg: 6,
      primaryAxis: "yaw",
      sign: 1,
      maxSecondaryAbsDeg: 8,
      maxRollAbsDeg: 10,
    },
  },
  {
    kind: "yaw_right",
    cue: "Turn head slightly right — keep eyes on the target",
    expected: {
      kind: "yaw_right",
      minAbsDeltaDeg: 6,
      primaryAxis: "yaw",
      sign: -1,
      maxSecondaryAbsDeg: 8,
      maxRollAbsDeg: 10,
    },
  },
];

/** 10-second iris jitter/drift fixations (Task 03.11). */
export const JITTER_FIXATION_MS = 10_000;

export function isJitterBlockId(blockId: string | null | undefined): boolean {
  return !!blockId && blockId.startsWith("jitter_");
}

export function expectedPoseForBlock(
  blockId: string | null | undefined,
): ExpectedPoseCue {
  if (!blockId) {
    return {
      kind: "neutral",
      minAbsDeltaDeg: 0,
      primaryAxis: "none",
      sign: 0,
      maxSecondaryAbsDeg: 0,
      maxRollAbsDeg: 0,
    };
  }
  for (const p of POSE_KINDS) {
    if (blockId.endsWith(p.kind) || blockId.includes(`_${p.kind}`)) {
      return p.expected;
    }
  }
  return {
    kind: "neutral",
    minAbsDeltaDeg: 0,
    primaryAxis: "none",
    sign: 0,
    maxSecondaryAbsDeg: 0,
    maxRollAbsDeg: 0,
  };
}

/**
 * Held-out spatial validation for fullscreen: prior 4 + keyboard-row/edge
 * sites that do not overlap the 9-point train grid (0.1/0.5/0.9).
 */
export function fullscreenValidationTargets(): CalibrationTarget[] {
  return [
    ...validationTargets(),
    { id: "val-5", x: 0.5, y: 0.22, validationOnly: true },
    { id: "val-6", x: 0.5, y: 0.78, validationOnly: true },
    { id: "val-7", x: 0.18, y: 0.55, validationOnly: true },
    { id: "val-8", x: 0.82, y: 0.55, validationOnly: true },
    { id: "val-9", x: 0.35, y: 0.65, validationOnly: true },
    { id: "val-10", x: 0.65, y: 0.65, validationOnly: true },
  ];
}

function poseBlockTargets(options: {
  role: "train" | "test";
  kind: Exclude<ExpectedPoseCue["kind"], "neutral">;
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
 * Task 03.11 fullscreen plan (bounded):
 * - 5× 10s jitter fixations (center + H/V offsets) for axis gain + noise
 * - Neutral train 9 `cal-*`
 * - Pose-diverse train + independent test (center/corners × pitch±/yaw±)
 * - Late neutral repeat + expanded untouched `val-*`
 */
export function fullScreenFeasibilityPlan(options?: {
  seed?: number;
}): CalibrationTarget[] {
  const seed = options?.seed ?? 311;
  const rand = mulberry32(seed);
  const trainRand = mulberry32(seed ^ 0x9e3779b9);
  const testRand = mulberry32(seed ^ 0x85ebca6b);

  const jitterLocs: Array<{ id: string; x: number; y: number; block: string }> =
    [
      { id: "jitter-center", x: 0.5, y: 0.5, block: "jitter_center" },
      { id: "jitter-left", x: 0.18, y: 0.5, block: "jitter_left" },
      { id: "jitter-right", x: 0.82, y: 0.5, block: "jitter_right" },
      { id: "jitter-up", x: 0.5, y: 0.18, block: "jitter_up" },
      { id: "jitter-down", x: 0.5, y: 0.82, block: "jitter_down" },
    ];
  const jitter: CalibrationTarget[] = shuffleInPlace(
    jitterLocs.map(
      (j): CalibrationTarget => ({
        id: j.id,
        x: j.x,
        y: j.y,
        blockId: j.block,
        headCue:
          "Hold steady gaze 10s — measure iris jitter/drift (neutral head)",
      }),
    ),
    rand,
  );

  const neutralTrain: CalibrationTarget[] = shuffleInPlace(
    [...ninePointTargets()],
    rand,
  ).map((t) => ({
    ...t,
    blockId: "neutral_train",
    headCue: "Neutral head — face the screen naturally",
  }));
  const probes = headProbeLocations(neutralTrain);

  const poseTrainBlocks: CalibrationTarget[] = [];
  for (const hb of shuffleInPlace([...POSE_KINDS], trainRand)) {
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

  const poseTestBlocks: CalibrationTarget[] = [];
  for (const hb of shuffleInPlace([...POSE_KINDS], testRand)) {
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

  const lateNeutral: CalibrationTarget[] = shuffleInPlace(
    probes.map(
      (t): CalibrationTarget => ({
        id: `test-neutral-late-${t.id}`,
        x: t.x,
        y: t.y,
        revisitOf: t.id,
        blockId: "test_neutral_late",
        headCue: "Neutral head again — after head-stress blocks",
      }),
    ),
    rand,
  );

  const vals: CalibrationTarget[] = fullscreenValidationTargets().map((t) => ({
    ...t,
    blockId: "validation",
    headCue: "Neutral head — untouched spatial validation",
  }));

  const plan: CalibrationTarget[] = [
    ...jitter,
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
        `Fullscreen plan invariant violated: ${t.id} before source ${t.revisitOf}`,
      );
    }
  }
  return plan;
}

export function locationKeyForTarget(t: {
  x: number;
  y: number;
}): string {
  return `${t.x.toFixed(3)},${t.y.toFixed(3)}`;
}
