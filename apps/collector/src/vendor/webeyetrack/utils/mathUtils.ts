/**
 * WebEyeTrack eye-patch normalization (MIT) — TF-free subset for Looksy collector.
 * Ports obtainEyePatch + homography helpers from vendor/webeyetrack/utils/mathUtils.ts
 */
import { Matrix, inverse } from "ml-matrix";
import { safeSVD } from "./safeSVD";

export type Point = number[];

export function computeHomography(src: Point[], dst: Point[]): number[][] {
  if (src.length !== 4 || dst.length !== 4) {
    throw new Error("Need exactly 4 source and 4 destination points");
  }
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i]!;
    const [u, v] = dst[i]!;
    A.push([-x, -y, -1, 0, 0, 0, x * u, y * u, u]);
    A.push([0, 0, 0, -x, -y, -1, x * v, y * v, v]);
  }
  const A_mat = new Matrix(A);
  const svd = safeSVD(A_mat);
  const V = svd.rightSingularVectors;
  const h = V.getColumn(V.columns - 1);
  return [h.slice(0, 3), h.slice(3, 6), h.slice(6, 9)];
}

export function applyHomography(H: number[][], pt: number[]): number[] {
  const [x, y] = pt;
  const denom = H[2]![0]! * x + H[2]![1]! * y + H[2]![2]!;
  const xPrime = (H[0]![0]! * x + H[0]![1]! * y + H[0]![2]!) / denom;
  const yPrime = (H[1]![0]! * x + H[1]![1]! * y + H[1]![2]!) / denom;
  return [xPrime, yPrime];
}

export function warpImageData(
  srcImage: ImageData,
  H: number[][],
  outWidth: number,
  outHeight: number,
): ImageData {
  const Hinv = inverse(new Matrix(H)).to2DArray();
  const output = new ImageData(outWidth, outHeight);
  const src = srcImage.data;
  const dst = output.data;
  const srcW = srcImage.width;
  const srcH = srcImage.height;
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      const denom = Hinv[2]![0]! * x + Hinv[2]![1]! * y + Hinv[2]![2]!;
      const srcX = (Hinv[0]![0]! * x + Hinv[0]![1]! * y + Hinv[0]![2]!) / denom;
      const srcY = (Hinv[1]![0]! * x + Hinv[1]![1]! * y + Hinv[1]![2]!) / denom;
      const ix = Math.floor(srcX);
      const iy = Math.floor(srcY);
      if (ix < 0 || iy < 0 || ix >= srcW || iy >= srcH) continue;
      const srcIdx = (iy * srcW + ix) * 4;
      const dstIdx = (y * outWidth + x) * 4;
      dst[dstIdx] = src[srcIdx]!;
      dst[dstIdx + 1] = src[srcIdx + 1]!;
      dst[dstIdx + 2] = src[srcIdx + 2]!;
      dst[dstIdx + 3] = src[srcIdx + 3]!;
    }
  }
  return output;
}

export function cropImageData(
  source: ImageData,
  x: number,
  y: number,
  width: number,
  height: number,
): ImageData {
  const output = new ImageData(width, height);
  const src = source.data;
  const dst = output.data;
  const srcWidth = source.width;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const srcIdx = ((y + j) * srcWidth + (x + i)) * 4;
      const dstIdx = (j * width + i) * 4;
      dst[dstIdx] = src[srcIdx]!;
      dst[dstIdx + 1] = src[srcIdx + 1]!;
      dst[dstIdx + 2] = src[srcIdx + 2]!;
      dst[dstIdx + 3] = src[srcIdx + 3]!;
    }
  }
  return output;
}

/** Dual-eye patch 512×128 matching WebEyeTrack obtainEyePatch. */
export function obtainEyePatch(
  frame: ImageData,
  faceLandmarks: Point[],
  facePaddingCoefs: [number, number] = [0.4, 0.2],
  faceCropSize: number = 512,
  dstImgSize: [number, number] = [512, 128],
): ImageData {
  const center = faceLandmarks[4]!;
  const leftTop = faceLandmarks[103]!;
  const leftBottom = faceLandmarks[150]!;
  const rightTop = faceLandmarks[332]!;
  const rightBottom = faceLandmarks[379]!;
  let srcPts: Point[] = [leftTop, leftBottom, rightBottom, rightTop];
  srcPts = srcPts.map(([x, y]) => {
    const dx = x - center[0]!;
    const dy = y - center[1]!;
    return [x + dx * facePaddingCoefs[0], y + dy * facePaddingCoefs[1]];
  });
  const dstPts: Point[] = [
    [0, 0],
    [0, faceCropSize],
    [faceCropSize, faceCropSize],
    [faceCropSize, 0],
  ];
  const H = computeHomography(srcPts, dstPts);
  const warped = warpImageData(frame, H, faceCropSize, faceCropSize);
  const warpedLandmarks = faceLandmarks.map((pt) => applyHomography(H, pt));
  const top_eyes_patch = warpedLandmarks[151]!;
  const bottom_eyes_patch = warpedLandmarks[195]!;
  const eye_patch = cropImageData(
    warped,
    0,
    Math.round(top_eyes_patch[1]!),
    warped.width,
    Math.round(bottom_eyes_patch[1]! - top_eyes_patch[1]!),
  );
  const eyePatchSrcPts: Point[] = [
    [0, 0],
    [0, eye_patch.height],
    [eye_patch.width, eye_patch.height],
    [eye_patch.width, 0],
  ];
  const eyePatchDstPts: Point[] = [
    [0, 0],
    [0, dstImgSize[1]],
    [dstImgSize[0], dstImgSize[1]],
    [dstImgSize[0], 0],
  ];
  const eyePatchH = computeHomography(eyePatchSrcPts, eyePatchDstPts);
  return warpImageData(eye_patch, eyePatchH, dstImgSize[0], dstImgSize[1]);
}

/** Split WET dual-eye 512×128 into left/right 256×128 halves. */
export function splitEyePatchHalves(dual: ImageData): {
  left: ImageData;
  right: ImageData;
} {
  const half = Math.floor(dual.width / 2);
  return {
    left: cropImageData(dual, 0, 0, half, dual.height),
    right: cropImageData(dual, half, 0, dual.width - half, dual.height),
  };
}
