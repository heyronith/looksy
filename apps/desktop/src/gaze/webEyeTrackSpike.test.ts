import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildWebEyeTrackSpikeTargets,
  WEBEYETRACK_SPIKE_CALIBRATION_TARGETS,
  WEBEYETRACK_SPIKE_VALIDATION_TARGETS,
} from "./webEyeTrackSpikeTargets";
import {
  buildWebEyeTrackSpikeExport,
  webEyeTrackSpikeExportJson,
} from "./webEyeTrackSpikeExport";
import {
  mad,
  median,
  p90,
  wetNormPogToPlaneNorm,
  type WebEyeTrackSpikeBundle,
} from "./webEyeTrackSpikeSession";

function fixtureBundle(): WebEyeTrackSpikeBundle {
  const dots = Array.from({ length: 16 }, (_, i) => ({
    targetId: `dot-${i + 1}`,
    targetNorm: { x: 0.2 + (i % 4) * 0.2, y: 0.2 + Math.floor(i / 4) * 0.2 },
    status: "ok" as const,
    acceptedFrames: 20,
    perMethod: {
      wet_raw: { errDeg: 6.1, errHDeg: 3.1, errVDeg: 2.7, jitterDeg: 0.8 },
      wet_kalman: { errDeg: 5.8, errHDeg: 2.9, errVDeg: 2.5, jitterDeg: 0.6 },
      uv_affine_baseline: { errDeg: 7.2, errHDeg: 3.8, errVDeg: 3.2, jitterDeg: 1.1 },
    },
  }));
  return {
    schemaVersion: 1,
    createdAtMs: 1,
    appGitSha: "abc123",
    upstreamCommit: "75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c",
    modelSha256: {
      modelJson: "a214f074ccd4724cf4ebf008814a05485e7eaa5faf5aaeb85e66b24a1af55688",
      group1Shard1of1: "c030a762a2d21ac0f3c59700a723b2d8790f2003b3f8e72fbe31129fcb234e58",
    },
    tfjsBackend: "webgl",
    protocol: {
      calibration: { settleMs: 800, acceptedFrames: 5, timeoutMs: 4000 },
      validation: { settleMs: 600, recordMs: 1000, dotCount: 16 },
      breakMs: 60_000,
      maxPoints: 9,
    },
    display: {
      windowPx: {
        width: 2880,
        height: 1800,
        scaleFactor: 2,
      },
      plane: { left: 0, top: 0, width: 1440, height: 900 },
      cameraPx: { width: 1280, height: 720 },
      dpr: 2,
    },
    physicalDisplay: {
      widthMm: 345,
      heightMm: 215,
      viewingDistanceMm: 550,
      confirmed: true,
    },
    counts: { noFace: 2, closedEye: 3, skippedDots: 0 },
    timing: { medianStepMs: 11, p90StepMs: 18, effectiveFps: 28 },
    passes: [
      {
        pass: 1,
        dots,
        summaryByMethod: {
          wet_raw: { median: 6.1, p90: 7.2, medianH: 3.1, medianV: 2.7, medianJitter: 0.8 },
          wet_kalman: { median: 5.8, p90: 6.9, medianH: 2.9, medianV: 2.5, medianJitter: 0.6 },
          uv_affine_baseline: { median: 7.2, p90: 8.1, medianH: 3.8, medianV: 3.2, medianJitter: 1.1 },
        },
      },
      {
        pass: 2,
        dots,
        summaryByMethod: {
          wet_raw: { median: 6.2, p90: 7.3, medianH: 3.2, medianV: 2.8, medianJitter: 0.9 },
          wet_kalman: { median: 5.9, p90: 7.0, medianH: 3.0, medianV: 2.6, medianJitter: 0.7 },
          uv_affine_baseline: { median: 7.3, p90: 8.2, medianH: 3.9, medianV: 3.3, medianJitter: 1.2 },
        },
      },
    ],
  };
}

describe("webeyetrack spike helpers", () => {
  it("maps WET normPog [-0.5, 0.5] to plane norm [0,1] with +y down", () => {
    expect(wetNormPogToPlaneNorm([0, 0])).toEqual({ x: 0.5, y: 0.5 });
    expect(wetNormPogToPlaneNorm([-0.5, -0.5])).toEqual({ x: 0, y: 0 });
    expect(wetNormPogToPlaneNorm([0.5, 0.5])).toEqual({ x: 1, y: 1 });
    expect(wetNormPogToPlaneNorm([0.1, 0.2]).y).toBeGreaterThan(
      wetNormPogToPlaneNorm([0.1, 0.1]).y,
    );
  });

  it("builds 9 calibration and 16 validation targets, disjoint and in-bounds", () => {
    expect(WEBEYETRACK_SPIKE_CALIBRATION_TARGETS).toHaveLength(9);
    expect(WEBEYETRACK_SPIKE_VALIDATION_TARGETS).toHaveLength(16);
    const set9 = new Set(WEBEYETRACK_SPIKE_CALIBRATION_TARGETS.map((t) => `${t.x},${t.y}`));
    const set16 = new Set(WEBEYETRACK_SPIKE_VALIDATION_TARGETS.map((t) => `${t.x},${t.y}`));
    expect([...set9].some((k) => set16.has(k))).toBe(false);
    for (const t of [...WEBEYETRACK_SPIKE_CALIBRATION_TARGETS, ...WEBEYETRACK_SPIKE_VALIDATION_TARGETS]) {
      expect(t.x).toBeGreaterThan(0);
      expect(t.x).toBeLessThan(1);
      expect(t.y).toBeGreaterThan(0);
      expect(t.y).toBeLessThan(1);
    }
    const plan = buildWebEyeTrackSpikeTargets(123);
    expect(plan.calibration).toHaveLength(9);
    expect(plan.pass1).toHaveLength(16);
    expect(plan.pass2).toHaveLength(16);
  });

  it("computes median, p90 and MAD stats", () => {
    const vals = [1, 2, 3, 4, 20];
    expect(median(vals)).toBe(3);
    expect(p90(vals)).toBe(20);
    expect(mad(vals)).toBe(1);
  });

  it("export whitelist has fixed keys, small size, no banned payload terms", () => {
    const payload = buildWebEyeTrackSpikeExport({
      bundle: fixtureBundle(),
      nowMs: 2,
    });
    expect(Object.keys(payload)).toEqual([
      "schemaVersion",
      "exportedAtMs",
      "privacy",
      "experiment",
    ]);
    const json = webEyeTrackSpikeExportJson(payload);
    expect(json).not.toMatch(/landmark|patch|image|pixel|tensor|frameData/i);
    const obj = JSON.parse(json);
    const visit = (v: unknown): void => {
      if (Array.isArray(v)) expect(v.length).toBeLessThanOrEqual(16);
      if (v && typeof v === "object") for (const x of Object.values(v)) visit(x);
    };
    visit(obj);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(50 * 1024);
  });

  it("no-network strings in vendored and spike code", () => {
    const roots = [
      "src/vendor/webeyetrack",
      "src/gaze/webEyeTrackSpikeSession.ts",
      "src/gaze/webEyeTrackSpikeTargets.ts",
      "src/gaze/webEyeTrackSpikeExport.ts",
      "src/components/WebEyeTrackSpikePanel.tsx",
    ];
    const readAllFiles = (p: string): string[] => {
      if (statSync(p).isFile()) return [p];
      return readdirSync(p)
        .flatMap((n) => readAllFiles(join(p, n)))
        .filter((f) => !f.endsWith("LICENSE") && !f.endsWith("VENDOR.md"));
    };
    const files = roots.flatMap((p) => readAllFiles(p));
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text).not.toMatch(/http:\/\//);
      expect(text).not.toMatch(/https:\/\//);
    }
  });

  it("blazegaze weights hashes match pinned values", () => {
    const hash = (p: string) =>
      createHash("sha256").update(readFileSync(p)).digest("hex");
    expect(hash("public/models/blazegaze/model.json")).toBe(
      "a214f074ccd4724cf4ebf008814a05485e7eaa5faf5aaeb85e66b24a1af55688",
    );
    expect(hash("public/models/blazegaze/group1-shard1of1.bin")).toBe(
      "c030a762a2d21ac0f3c59700a723b2d8790f2003b3f8e72fbe31129fcb234e58",
    );
  });
});

