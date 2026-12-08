/** Packed landmarks.f32: nFrames × 478 × 3 float32 (x,y,z). */

export const LANDMARK_COUNT = 478;
export const LANDMARK_COMPONENTS = 3;
export const BYTES_PER_FRAME =
  LANDMARK_COUNT * LANDMARK_COMPONENTS * Float32Array.BYTES_PER_ELEMENT;

export function landmarksByteLength(frameCount: number): number {
  return frameCount * BYTES_PER_FRAME;
}

export function packLandmarksFrame(
  landmarks: Array<{ x: number; y: number; z?: number }>,
): Float32Array {
  const out = new Float32Array(LANDMARK_COUNT * LANDMARK_COMPONENTS);
  for (let i = 0; i < LANDMARK_COUNT; i++) {
    const p = landmarks[i];
    const o = i * 3;
    out[o] = p?.x ?? 0;
    out[o + 1] = p?.y ?? 0;
    out[o + 2] = p?.z ?? 0;
  }
  return out;
}

export function concatLandmarkFrames(frames: Float32Array[]): Float32Array {
  const total = frames.reduce((s, f) => s + f.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const f of frames) {
    out.set(f, o);
    o += f.length;
  }
  return out;
}
