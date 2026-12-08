/**
 * Replay proof (Task 06.0c): rebuild WET 512×128 from stored raw eye crop.
 */

import { describe, expect, it } from "vitest";
import { computeEyeRegionCropBox, imageDataCrop } from "../gaze/engine/eyeCrop";
import {
  obtainEyePatch,
} from "../vendor/webeyetrack/utils/mathUtils";

function syntheticLandmarks(): Array<{ x: number; y: number; z: number }> {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i < 478; i++) {
    out.push({
      x: 0.4 + (i % 20) * 0.005,
      y: 0.35 + (i % 15) * 0.01,
      z: 0,
    });
  }
  // Face corners + eye landmarks for crop box / warp
  out[4] = { x: 0.5, y: 0.45, z: 0 };
  out[103] = { x: 0.32, y: 0.28, z: 0 };
  out[150] = { x: 0.3, y: 0.72, z: 0 };
  out[332] = { x: 0.68, y: 0.28, z: 0 };
  out[379] = { x: 0.7, y: 0.72, z: 0 };
  out[151] = { x: 0.5, y: 0.32, z: 0 };
  out[195] = { x: 0.5, y: 0.55, z: 0 };
  out[33] = { x: 0.38, y: 0.42, z: 0 };
  out[133] = { x: 0.45, y: 0.42, z: 0 };
  out[362] = { x: 0.55, y: 0.42, z: 0 };
  out[263] = { x: 0.62, y: 0.42, z: 0 };
  for (let i = 468; i <= 477; i++) {
    out[i] = {
      x: 0.4 + ((i - 468) % 5) * 0.02,
      y: 0.42 + Math.floor((i - 468) / 5) * 0.02,
      z: 0,
    };
  }
  return out;
}

function syntheticFullFrame(w = 640, h = 360): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = (x * 3 + y) % 200;
      data[i + 1] = (x + y * 2) % 180;
      data[i + 2] = (x * 5) % 160;
      data[i + 3] = 255;
    }
  }
  // Brighter eye band
  for (let y = Math.floor(h * 0.35); y < Math.floor(h * 0.55); y++) {
    for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x++) {
      const i = (y * w + x) * 4;
      data[i] = 180;
      data[i + 1] = 160;
      data[i + 2] = 140;
    }
  }
  return new ImageData(data, w, h);
}

function meanAbsDiff(a: ImageData, b: ImageData): number {
  expect(a.width).toBe(b.width);
  expect(a.height).toBe(b.height);
  let sum = 0;
  const n = a.width * a.height * 3;
  for (let i = 0; i < a.data.length; i += 4) {
    sum += Math.abs(a.data[i]! - b.data[i]!);
    sum += Math.abs(a.data[i + 1]! - b.data[i + 1]!);
    sum += Math.abs(a.data[i + 2]! - b.data[i + 2]!);
  }
  return sum / n;
}

describe("eye crop replay vs obtainEyePatch (06.0c)", () => {
  it("raw widened eye crop rebuilds 512×128 patch with MAD < 2/255", () => {
    const fullW = 640;
    const fullH = 360;
    const full = syntheticFullFrame(fullW, fullH);
    const landmarks = syntheticLandmarks();

    const box = computeEyeRegionCropBox(landmarks, fullW, fullH);
    expect(box.width).toBeGreaterThan(10);
    expect(box.height).toBeGreaterThan(10);

    const rawCrop = imageDataCrop(full, box.x0, box.y0, box.width, box.height);
    const transform = {
      offsetX: box.x0,
      offsetY: box.y0,
      cropWidth: box.width,
      cropHeight: box.height,
    };

    const ptsFull = landmarks.map((p) => [
      p.x * fullW,
      p.y * fullH,
      p.z ?? 0,
    ]);
    const ref = obtainEyePatch(full, ptsFull);
    expect(ref.width).toBe(512);
    expect(ref.height).toBe(128);

    const ptsCrop = landmarks.map((p) => [
      p.x * fullW - transform.offsetX,
      p.y * fullH - transform.offsetY,
      p.z ?? 0,
    ]);
    const rebuilt = obtainEyePatch(rawCrop, ptsCrop);
    expect(rebuilt.width).toBe(512);
    expect(rebuilt.height).toBe(128);

    const mad = meanAbsDiff(rebuilt, ref);
    // Target < 2/255 ≈ 0.00784
    expect(mad).toBeLessThan(2 / 255);
  });
});
