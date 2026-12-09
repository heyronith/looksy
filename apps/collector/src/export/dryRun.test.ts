import { describe, expect, it } from "vitest";
import { runCollectorDryRun } from "./dryRunPipeline";
import { BYTES_PER_FRAME } from "../storage/landmarksBin";

describe("collector dry-run ZIP path (06.0)", () => {
  it("runs crop → encode → store → ZIP with synthetic landmarks", async () => {
    const frameCount = 12;
    const result = await runCollectorDryRun({
      frameCount,
      participantCode: "ci",
      sessionIndex: 1,
    });
    expect(result.assert.ok).toBe(true);
    expect(result.assert.errors).toEqual([]);
    expect(result.assert.cropCount).toBe(frameCount * 3);
    expect(result.assert.landmarksBytes).toBe(frameCount * BYTES_PER_FRAME);
    expect(result.listing).toContain("session.json");
    expect(result.listing).toContain("frames.jsonl");
    expect(result.listing).toContain("landmarks.f32");
    expect(result.listing).toContain("crops.pack");
    expect(result.listing).toContain("crops.index");
    expect(result.assert.cropCount).toBe(frameCount * 3);

    const s = result.sessionJson;
    expect(s.task).toBe("06.0");
    expect(s.consentVersion).toBe("06.0");
    expect(s.frameCount).toBe(frameCount);
    expect(s.targetHz).toBe(27);
    expect(typeof s.medianFrameHz).toBe("number");
    expect(s.keyboard).toBeTruthy();
    expect(result.medianFrameHz).toBeGreaterThan(20);

    // Persist artifacts for the report when COLLECTOR_WRITE_ARTIFACTS=1
    if (process.env.COLLECTOR_WRITE_ARTIFACTS === "1") {
      const { writeFileSync, mkdirSync } = await import("node:fs");
      const { join } = await import("node:path");
      const dir = join(process.cwd(), "docs", "dry-run");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "session.json"),
        `${JSON.stringify(s, null, 2)}\n`,
      );
      writeFileSync(join(dir, "listing.txt"), `${result.listing.join("\n")}\n`);
      writeFileSync(join(dir, "looksy-ci-s1.zip"), result.zipBytes);
    }
  }, 60_000);
});
