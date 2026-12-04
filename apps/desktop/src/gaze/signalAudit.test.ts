import { describe, expect, it } from "vitest";
import { signalAuditPlan } from "./auditTargets";
import { extractGazeFeatures } from "./extractFeatures";
import { extractGazeFeaturesV1 } from "./extractFeaturesV1";
import { isFitEligibleTargetId } from "./fitCalibration";
import {
  extractMinimalIris,
  fitMinimalIrisAffine,
} from "./minimalIrisAffine";
import {
  analyzeSignalAudit,
  type RawAuditObservation,
} from "./signalAudit";
import {
  buildSignalAuditExport,
  signalAuditExportJson,
} from "./signalAuditExport";
import { SignalAuditSession } from "./signalAuditSession";
import { MESH, type FaceFeaturesV1 } from "./types";

function meshForGaze(uBias: number, vBias: number, t = 1): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.LEFT_EYE_UPPER] = { x: 0.35, y: 0.38 };
  face[MESH.LEFT_EYE_LOWER] = { x: 0.35, y: 0.42 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.RIGHT_EYE_UPPER] = { x: 0.65, y: 0.38 };
  face[MESH.RIGHT_EYE_LOWER] = { x: 0.65, y: 0.42 };
  face[MESH.LEFT_IRIS_CENTER] = {
    x: 0.3 + 0.1 * (0.5 + uBias),
    y: 0.4 + 0.05 * vBias,
  };
  face[MESH.RIGHT_IRIS_CENTER] = {
    x: 0.6 + 0.1 * (0.5 + uBias),
    y: 0.4 + 0.05 * vBias,
  };
  return {
    schema_version: 1,
    timestamp_ms: t,
    face_landmarks: face,
    left_eye: [],
    right_eye: [],
    left_iris: [face[MESH.LEFT_IRIS_CENTER]!],
    right_iris: [face[MESH.RIGHT_IRIS_CENTER]!],
    left_eye_openness: 0.95,
    right_eye_openness: 0.95,
    head_pose: { yaw: uBias * 10, pitch: vBias * 10, roll: 0 },
    face_confidence: 1,
  };
}

function makeRawFromPlan(seed = 307): {
  raw: RawAuditObservation[];
  targets: ReturnType<typeof signalAuditPlan>;
} {
  const targets = signalAuditPlan({ seed });
  const raw: RawAuditObservation[] = [];
  let t = 1000;
  for (const target of targets) {
    const displayed = t;
    t += 700;
    for (let k = 0; k < 4; k += 1) {
      const face = meshForGaze(target.x - 0.5, target.y - 0.5, t);
      raw.push({
        targetId: target.id,
        target: { x: target.x, y: target.y },
        revisitOf: target.revisitOf ?? null,
        displayedAtMs: displayed,
        acceptedAtMs: t,
        featureTimestampMs: t,
        face,
      });
      t += 40;
    }
  }
  return { raw, targets };
}

describe("Task 03.7 signal audit", () => {
  it("builds interleaved audit plan with revisits after validation", () => {
    const a = signalAuditPlan({ seed: 307 });
    const b = signalAuditPlan({ seed: 307 });
    expect(a.map((t) => t.id)).toEqual(b.map((t) => t.id));
    const revisits = a.filter((t) => t.revisitOf);
    expect(revisits.length).toBeGreaterThanOrEqual(3);
    const valIdx = a.findIndex((t) => t.id.startsWith("val-"));
    const lateRevisit = a.findIndex(
      (t, i) => i > valIdx && t.id.startsWith("revisit-"),
    );
    expect(lateRevisit).toBeGreaterThan(valIdx);
    for (const r of revisits) {
      const src = a.find((t) => t.id === r.revisitOf);
      expect(src).toBeTruthy();
      expect(r.x).toBe(src!.x);
      expect(r.y).toBe(src!.y);
      expect(isFitEligibleTargetId(r.id)).toBe(false);
    }
  });

  it("keeps v1 and v2 extractors distinct on conjugate look-right", () => {
    const centered = meshForGaze(0, 0);
    const right = meshForGaze(0.3, 0);
    const v1c = extractGazeFeaturesV1(centered)!;
    const v1r = extractGazeFeaturesV1(right)!;
    const v2c = extractGazeFeatures(centered)!;
    const v2r = extractGazeFeatures(right)!;
    expect(v1c.vector).not.toBeNull();
    expect(v2c.vector).not.toBeNull();
    // Both should increase mean u when looking right, but channel values differ.
    expect(v2r.vector![4]! - v2c.vector![4]!).toBeGreaterThan(0);
    expect(v1r.vector![4]!).not.toBeCloseTo(v2r.vector![4]!, 5);
  });

  it("excludes revisit/val from fit eligibility", () => {
    expect(isFitEligibleTargetId("cal-1")).toBe(true);
    expect(isFitEligibleTargetId("val-1")).toBe(false);
    expect(isFitEligibleTargetId("revisit-cal-1-1")).toBe(false);
  });

  it("fits minimal iris variants and prefers finite H/V errors", () => {
    const { raw } = makeRawFromPlan();
    const uv = raw.map((o) =>
      extractMinimalIris(o.face, "eye_width_v", {
        widthPx: 1280,
        heightPx: 720,
      }),
    );
    const samples = raw.map((o, i) => ({
      targetId: o.targetId,
      target: o.target,
      features: {
        timestamp_ms: o.featureTimestampMs,
        validity: uv[i] ? ("valid" as const) : ("degenerate_eye" as const),
        vector: uv[i]
          ? [uv[i]!.u, uv[i]!.v, 0, 0, uv[i]!.u, uv[i]!.v, 0, 0, 0, 0, 0, 0, 0, 0]
          : null,
        leftIris: null,
        rightIris: null,
        notes: [],
      },
    }));
    const model = fitMinimalIrisAffine({
      samples,
      uv,
      variant: "eye_width_v",
    });
    expect(model.betaX).toHaveLength(3);
    expect(model.trainSampleCount).toBeGreaterThanOrEqual(6);
  });

  it("analyzes audit with shared-obs compare, baseline, and privacy export", () => {
    const { raw, targets } = makeRawFromPlan(42);
    const plane = { left: 0, top: 0, width: 800, height: 450 };
    const bundle = analyzeSignalAudit({
      raw,
      targets,
      frozenPlane: plane,
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      rejectTallies: [],
      auditSeed: 42,
      meanKeyWidthPx: 70,
      dataSource: "synthetic_fixture",
      nowMs: 99,
    });

    expect(bundle.estimators.some((e) => e.id === "v1_legacy_pipeline")).toBe(
      true,
    );
    expect(
      bundle.estimators.some((e) => e.id === "v1_features_v2_regression"),
    ).toBe(true);
    expect(
      bundle.estimators.some((e) => e.id === "v2_features_v2_regression"),
    ).toBe(true);
    expect(
      bundle.estimators.some((e) => e.id === "minimal_iris_eye_width_v"),
    ).toBe(true);
    expect(bundle.correlations.length).toBeGreaterThanOrEqual(4);
    expect(bundle.drift.length).toBeGreaterThan(0);
    expect(bundle.protocol.clockDomain).toBe("monotonic");

    const shared = bundle.estimators.filter(
      (e) =>
        e.id === "v1_features_v2_regression" ||
        e.id === "v2_features_v2_regression",
    );
    expect(shared[0]!.acceptedCount).toBe(shared[1]!.acceptedCount);

    for (const e of bundle.estimators) {
      expect(e.baselineCenter.n).toBeGreaterThanOrEqual(0);
      expect(e.heldOut).toBeDefined();
      expect(typeof e.heldOut.signedBiasDxPx === "number" || e.heldOut.signedBiasDxPx === null).toBe(
        true,
      );
    }

    const exp = buildSignalAuditExport({ audit: bundle, nowMs: 100 });
    const json = signalAuditExportJson(exp);
    expect(json).toMatch(/"kind": "signal_audit"/);
    expect(json).toMatch(/"estimators"/);
    expect(json).toMatch(/"drift"/);
    expect(json).toMatch(/"correlations"/);
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/"predictions"/);
    expect(json).not.toMatch(/"betaX"/);
    expect(json).not.toMatch(/"featureNorm"/);
    expect(exp.privacy.includes_face_features).toBe(false);
  });

  it("clears volatile raw observations after analyze / cancel", () => {
    let now = 0;
    const session = new SignalAuditSession({
      samplesPerPoint: 1,
      settleMs: 0,
      minSampleSpacingMs: 0,
      maxIrisMotion: 10,
      nowMs: () => now,
      auditSeed: 7,
    });
    session.setPlane({ left: 0, top: 0, width: 640, height: 360 });
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    session.start();
    expect(session.getSnapshot().phase).not.toBe("point_failed");

    const total = session.getSnapshot().targets.length;
    for (let i = 0; i < total; i += 1) {
      now += 1;
      session.notifyTargetDisplayed(now);
      now += 1;
      const tgt = session.getSnapshot().current!;
      session.ingestFeatures(
        meshForGaze(tgt.x - 0.5, tgt.y - 0.5, now),
        now,
      );
    }
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    expect(snap.audit).not.toBeNull();
    expect(session.hasRawObservations()).toBe(false);

    session.start();
    now += 10;
    session.notifyTargetDisplayed(now);
    now += 10;
    session.ingestFeatures(meshForGaze(0, 0, now), now);
    expect(session.hasRawObservations()).toBe(true);
    session.cancel();
    expect(session.hasRawObservations()).toBe(false);
  });

  it("invalidates audit when camera frame changes mid-session", () => {
    let now = 0;
    const session = new SignalAuditSession({
      samplesPerPoint: 8,
      settleMs: 0,
      nowMs: () => now,
    });
    session.setPlane({ left: 0, top: 0, width: 640, height: 360 });
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    session.start();
    now += 1;
    session.notifyTargetDisplayed(now);
    session.setCameraFrame({ widthPx: 640, heightPx: 360 });
    expect(session.getSnapshot().phase).toBe("point_failed");
    expect(session.getSnapshot().message).toMatch(/Camera frame/i);
    expect(session.hasRawObservations()).toBe(false);
  });
});
