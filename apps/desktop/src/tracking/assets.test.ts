import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const mediapipeDir = join(process.cwd(), "public", "mediapipe");

describe("local MediaPipe assets", () => {
  it("ships model, wasm, version pin, and checksums", () => {
    expect(existsSync(join(mediapipeDir, "face_landmarker.task"))).toBe(true);
    expect(existsSync(join(mediapipeDir, "wasm", "vision_wasm_internal.wasm"))).toBe(
      true,
    );
    expect(existsSync(join(mediapipeDir, "PACKAGE_VERSION"))).toBe(true);
    expect(existsSync(join(mediapipeDir, "SHA256SUMS"))).toBe(true);
    const version = readFileSync(join(mediapipeDir, "PACKAGE_VERSION"), "utf8").trim();
    expect(version).toBe("0.10.21");
  });
});
