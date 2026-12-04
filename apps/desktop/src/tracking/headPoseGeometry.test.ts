import { describe, expect, it } from "vitest";
import {
  MEDIAPIPE_TASKS_VISION_POSE_VERSION,
  columnMajorIndex,
  composeYxzDegrees,
  facialMatrixFromRotation3x3,
  matrixToHeadPose,
  orientationDiagnosticHints,
  readRotation3x3,
  rotationX,
  rotationY,
  rotationZ,
} from "./headPoseGeometry";

function expectPoseClose(
  got: { yaw: number; pitch: number; roll: number } | null,
  want: { yaw: number; pitch: number; roll: number },
  tol = 1e-6,
) {
  expect(got).not.toBeNull();
  expect(got!.yaw).toBeCloseTo(want.yaw, Math.max(0, -Math.log10(tol)));
  expect(got!.pitch).toBeCloseTo(want.pitch, Math.max(0, -Math.log10(tol)));
  expect(got!.roll).toBeCloseTo(want.roll, Math.max(0, -Math.log10(tol)));
}

describe("headPoseGeometry (Task 03.10)", () => {
  it("documents MediaPipe 0.10.21 column-major storage", () => {
    expect(MEDIAPIPE_TASKS_VISION_POSE_VERSION).toBe("0.10.21");
    // (row=2,col=1) → index 6 in column-major 4×4.
    expect(columnMajorIndex(2, 1)).toBe(6);
    expect(columnMajorIndex(1, 2)).toBe(9);
    const identity = facialMatrixFromRotation3x3([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(identity.data[0]).toBe(1);
    expect(identity.data[5]).toBe(1);
    expect(identity.data[10]).toBe(1);
    expect(identity.data[15]).toBe(1);
    // Off-diagonal rotation slots stay 0.
    expect(identity.data[1]).toBe(0);
    expect(identity.data[4]).toBe(0);
  });

  it("returns near-zero Euler for identity", () => {
    const pose = matrixToHeadPose(
      facialMatrixFromRotation3x3([
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]),
    );
    expectPoseClose(pose, { yaw: 0, pitch: 0, roll: 0 });
  });

  it("maps pure-axis rotations to the labeled channels", () => {
    expectPoseClose(
      matrixToHeadPose(facialMatrixFromRotation3x3(rotationY(25))),
      { yaw: 25, pitch: 0, roll: 0 },
      1e-4,
    );
    expectPoseClose(
      matrixToHeadPose(facialMatrixFromRotation3x3(rotationX(-18))),
      { yaw: 0, pitch: -18, roll: 0 },
      1e-4,
    );
    expectPoseClose(
      matrixToHeadPose(facialMatrixFromRotation3x3(rotationZ(12))),
      { yaw: 0, pitch: 0, roll: 12 },
      1e-4,
    );
  });

  it("recovers combined YXZ yaw/pitch/roll", () => {
    const yaw = 20;
    const pitch = -15;
    const roll = 8;
    const pose = matrixToHeadPose(
      facialMatrixFromRotation3x3(composeYxzDegrees(yaw, pitch, roll)),
    );
    expectPoseClose(pose, { yaw, pitch, roll }, 1e-4);
  });

  it("rejects malformed and degenerate matrices", () => {
    expect(matrixToHeadPose(undefined)).toBeNull();
    expect(matrixToHeadPose(null)).toBeNull();
    expect(matrixToHeadPose({ data: [] })).toBeNull();
    expect(matrixToHeadPose({ data: new Array(15).fill(0) })).toBeNull();
    expect(
      matrixToHeadPose({
        rows: 4,
        columns: 4,
        data: [
          1, 0, 0, 0, 0, Number.NaN, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
        ],
      }),
    ).toBeNull();
    expect(
      matrixToHeadPose({
        rows: 4,
        columns: 4,
        data: [
          1,
          0,
          0,
          0,
          0,
          Number.POSITIVE_INFINITY,
          0,
          0,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1,
        ],
      }),
    ).toBeNull();
    expect(readRotation3x3({ rows: 2, columns: 2, data: [1, 0, 0, 1] })).toBeNull();
    // Enforce 4×4 length-16 payload.
    expect(
      readRotation3x3({
        rows: 3,
        columns: 3,
        data: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      }),
    ).toBeNull();
    // Near-zero / collapsed rotation (det ≈ 0).
    expect(
      matrixToHeadPose(
        facialMatrixFromRotation3x3([
          [0.01, 0, 0],
          [0, 0.01, 0],
          [0, 0, 0.01],
        ]),
      ),
    ).toBeNull();
    // Strongly non-orthogonal columns.
    expect(
      matrixToHeadPose(
        facialMatrixFromRotation3x3([
          [1, 0.9, 0],
          [0, 1, 0],
          [0, 0, 1],
        ]),
      ),
    ).toBeNull();
    // Reflection (det < 0) rejected even if column norms look fine.
    expect(
      matrixToHeadPose(
        facialMatrixFromRotation3x3([
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, -1],
        ]),
      ),
    ).toBeNull();
    // Unequal axis scaling rejected.
    expect(
      matrixToHeadPose(
        facialMatrixFromRotation3x3([
          [2, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ]),
      ),
    ).toBeNull();
  });

  it("accepts positive uniform scale before orthogonality tests", () => {
    const scaled = facialMatrixFromRotation3x3([
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    expectPoseClose(matrixToHeadPose(scaled), { yaw: 0, pitch: 0, roll: 0 });
    const scaledYaw = facialMatrixFromRotation3x3(
      rotationY(15).map((row) => row.map((v) => v * 1.7)),
    );
    expectPoseClose(
      matrixToHeadPose(scaledYaw),
      { yaw: 15, pitch: 0, roll: 0 },
      1e-3,
    );
  });

  it("does not cyclically mislabel axes like the pre-03.10 formula", () => {
    // Old bug: pure Ry was reported as pitch; pure Rx as roll; pure Rz as yaw.
    const yawOnly = matrixToHeadPose(
      facialMatrixFromRotation3x3(rotationY(30)),
    )!;
    expect(Math.abs(yawOnly.yaw)).toBeGreaterThan(25);
    expect(Math.abs(yawOnly.pitch)).toBeLessThan(1);
    expect(Math.abs(yawOnly.roll)).toBeLessThan(1);

    const pitchOnly = matrixToHeadPose(
      facialMatrixFromRotation3x3(rotationX(30)),
    )!;
    expect(Math.abs(pitchOnly.pitch)).toBeGreaterThan(25);
    expect(Math.abs(pitchOnly.yaw)).toBeLessThan(1);
    expect(Math.abs(pitchOnly.roll)).toBeLessThan(1);

    const rollOnly = matrixToHeadPose(
      facialMatrixFromRotation3x3(rotationZ(30)),
    )!;
    expect(Math.abs(rollOnly.roll)).toBeGreaterThan(25);
    expect(Math.abs(rollOnly.yaw)).toBeLessThan(1);
    expect(Math.abs(rollOnly.pitch)).toBeLessThan(1);
  });

  it("orientation diagnostic highlights nod / turn / tilt channels", () => {
    expect(orientationDiagnosticHints(null).primaryChannel).toBe(
      "unavailable",
    );
    expect(
      orientationDiagnosticHints({ yaw: 1, pitch: 2, roll: 0 }).primaryChannel,
    ).toBe("neutral");
    expect(
      orientationDiagnosticHints({ yaw: 2, pitch: 20, roll: 1 }).primaryChannel,
    ).toBe("pitch");
    expect(
      orientationDiagnosticHints({ yaw: -22, pitch: 3, roll: 1 }).primaryChannel,
    ).toBe("yaw");
    expect(
      orientationDiagnosticHints({ yaw: 2, pitch: 3, roll: 18 }).primaryChannel,
    ).toBe("roll");
    expect(
      orientationDiagnosticHints({ yaw: 0, pitch: 15, roll: 0 }).summary,
    ).toMatch(/pitch/i);
  });
});
