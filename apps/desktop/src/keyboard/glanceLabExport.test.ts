import { describe, expect, it } from "vitest";
import {
  buildGlanceLabExport,
  glanceLabExportJson,
  glanceLabGlanceFieldsAreAllowed,
  glanceLabPassesAggregateGuard,
  type GlanceLabBundle,
} from "./glanceLabExport";

function sampleBundle(withGlances: boolean): GlanceLabBundle {
  return {
    schemaVersion: 1,
    task: "05.5",
    createdAtMs: 1,
    appGitSha: "test",
    camera: { widthPx: 1920, heightPx: 1080 },
    calibrationValidationMedianDeg: 1.1,
    medianRenderDelayMs: 12,
    paintFallbacks: 0,
    arrivalCurve: [
      {
        binStartMs: 0,
        medianErrCurrentDeg: 8,
        medianErrPreviousDeg: 2,
        n: 3,
      },
    ],
    distance: {
      dCalMm: 550,
      irisPxCal: 42,
      medianMm: 548,
      iqrMm: 20,
      sanityOk: true,
      sanityLiveMedianMm: 548,
    },
    cells: {},
    glances: withGlances
      ? [
          {
            targetKey: "a",
            dxDeg: 0.2,
            dyDeg: -0.1,
            nearestKey: "a",
            distanceMm: 550,
            block: "typing",
            widthMode: "full",
            arrivalBins: [
              {
                binStartMs: 0,
                errCurrentDeg: 5,
                errPreviousDeg: 1,
              },
            ],
          },
        ]
      : undefined,
  };
}

describe("glance lab export (05.5a)", () => {
  it("aggregate export passes the guard and omits glances when off", () => {
    const payload = buildGlanceLabExport({
      bundle: sampleBundle(true),
      includeGlances: false,
    });
    expect(payload.experiment.glances).toBeUndefined();
    expect(payload.experiment.medianRenderDelayMs).toBe(12);
    expect(payload.experiment.arrivalCurve).toHaveLength(1);
    const json = glanceLabExportJson(payload);
    expect(glanceLabPassesAggregateGuard(json)).toBe(true);
    expect(json).not.toMatch(/"dxDeg"/);
  });

  it("opt-in glances allow arrivalBins and pass the guard", () => {
    const payload = buildGlanceLabExport({
      bundle: sampleBundle(true),
      includeGlances: true,
    });
    expect(glanceLabGlanceFieldsAreAllowed(payload.experiment.glances)).toBe(
      true,
    );
    const json = glanceLabExportJson(payload);
    expect(glanceLabPassesAggregateGuard(json)).toBe(true);
    expect(json).toMatch(/"targetKey"/);
    expect(json).toMatch(/"arrivalBins"/);
    expect(json).not.toMatch(/landmark|patch|left_iris|face_landmarks/i);
  });

  it("rejects biometric smuggling", () => {
    expect(
      glanceLabPassesAggregateGuard(
        JSON.stringify({ landmark: true, experiment: sampleBundle(false) }),
      ),
    ).toBe(false);
  });
});
