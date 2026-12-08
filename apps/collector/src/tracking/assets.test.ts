import { describe, expect, it } from "vitest";
import { withBaseUrl } from "./assets";

describe("withBaseUrl (06.0d)", () => {
  it("prefixes BASE_URL without doubling slashes", () => {
    // Vitest uses Vite's default base "/"
    const url = withBaseUrl("mediapipe/face_landmarker.task");
    expect(url.endsWith("mediapipe/face_landmarker.task")).toBe(true);
    expect(url.includes("//mediapipe")).toBe(false);
    expect(url.startsWith("/")).toBe(true);
  });

  it("strips a leading slash on the asset path", () => {
    expect(withBaseUrl("/mediapipe/wasm")).toBe(withBaseUrl("mediapipe/wasm"));
  });
});
