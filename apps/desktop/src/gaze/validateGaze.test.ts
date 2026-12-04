import { describe, expect, it } from "vitest";
import { validateGazeSampleV1 } from "./validateGaze";

describe("validateGazeSampleV1", () => {
  it("allows overshoot outside the unit square", () => {
    const s = validateGazeSampleV1({
      schema_version: 1,
      timestamp_ms: 10,
      x: -0.05,
      y: 1.2,
      confidence: 0.4,
    });
    expect(s.x).toBe(-0.05);
  });

  it("rejects bad confidence", () => {
    expect(() =>
      validateGazeSampleV1({
        schema_version: 1,
        timestamp_ms: 10,
        x: 0.5,
        y: 0.5,
        confidence: 1.5,
      }),
    ).toThrow(/confidence/);
  });
});
