/**
 * Encode + OPFS pack writer (Task 06.0c).
 * JPEGs append to crops.pack; index/landmarks via createSyncAccessHandle.
 */

import { eyeLightingStats } from "../keyboard/sessionQuality";
import {
  obtainEyePatch,
  splitEyePatchHalves,
} from "../vendor/webeyetrack/utils/mathUtils";
import { BYTES_PER_FRAME, packLandmarksFrame } from "../storage/landmarksBin";
import {
  encodeIndexRecord,
  type CropKindName,
} from "../storage/cropPack";

export type OpfsInitRequest = {
  type: "init_opfs";
  pack: FileSystemFileHandle;
  index: FileSystemFileHandle;
  landmarks: FileSystemFileHandle;
};

export type EncodeStoreRequest = {
  type: "encode_store";
  frameIndex: number;
  quality: number;
  landmarks: Array<{ x: number; y: number; z?: number }>;
  cropsMissing?: boolean;
  /** Dual-eye region bitmap + full-frame geometry for obtainEyePatch. */
  eyeRegion?: ImageBitmap | null;
  face?: ImageBitmap | null;
  offsetX?: number;
  offsetY?: number;
  sourceW?: number;
  sourceH?: number;
  /** Legacy three-bitmap path (tests). */
  eyeLeft?: ImageBitmap | null;
  eyeRight?: ImageBitmap | null;
};

export type EncodeRequest = {
  type: "encode";
  frameIndex: number;
  eyeLeft: { data: ArrayBuffer; width: number; height: number };
  eyeRight: { data: ArrayBuffer; width: number; height: number };
  face: { data: ArrayBuffer; width: number; height: number };
  quality: number;
};

export type EncodeStoreResponse = {
  type: "encoded";
  frameIndex: number;
  eyeBrightness: number | null;
  eyeContrast: number | null;
  encodeMs: number;
  storeMs: number;
  cropsMissing: boolean;
  eyeLeft?: ArrayBuffer;
  eyeRight?: ArrayBuffer;
  face?: ArrayBuffer;
};

type SyncHandle = FileSystemSyncAccessHandle;

let packAh: SyncHandle | null = null;
let indexAh: SyncHandle | null = null;
let landmarksAh: SyncHandle | null = null;
let packOffset = 0;
let indexOffset = 0;

async function bitmapToImageData(bmp: ImageBitmap): Promise<ImageData> {
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2d unavailable");
  ctx.drawImage(bmp, 0, 0);
  const image = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return image;
}

async function imageDataToJpeg(
  image: ImageData,
  quality: number,
): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2d unavailable");
  ctx.putImageData(image, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return blob.arrayBuffer();
}

async function bitmapToJpeg(
  bmp: ImageBitmap,
  quality: number,
  resize?: { width: number; height: number },
): Promise<ArrayBuffer> {
  const w = resize?.width ?? bmp.width;
  const h = resize?.height ?? bmp.height;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2d unavailable");
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return blob.arrayBuffer();
}

function appendPack(
  kind: CropKindName,
  frameIndex: number,
  jpeg: ArrayBuffer,
  missing: boolean,
): void {
  const bytes = new Uint8Array(jpeg);
  const offset = packOffset;
  if (bytes.byteLength > 0 && packAh) {
    packAh.write(bytes, { at: packOffset });
    packOffset += bytes.byteLength;
  }
  const rec = encodeIndexRecord({
    frameIndex,
    kind,
    offset,
    length: bytes.byteLength,
    missing: missing || bytes.byteLength === 0,
  });
  if (indexAh) {
    indexAh.write(rec, { at: indexOffset });
    indexOffset += rec.byteLength;
  }
}

function writeLandmarks(
  frameIndex: number,
  landmarks: Array<{ x: number; y: number; z?: number }>,
): void {
  if (!landmarksAh) return;
  const packed = packLandmarksFrame(landmarks);
  const bytes = new Uint8Array(
    packed.buffer,
    packed.byteOffset,
    packed.byteLength,
  );
  landmarksAh.write(bytes, { at: frameIndex * BYTES_PER_FRAME });
}

export async function encodeStoreBitmaps(
  req: EncodeStoreRequest,
): Promise<EncodeStoreResponse> {
  const tEnc0 = performance.now();
  let eyeLeftJpeg = new ArrayBuffer(0);
  let eyeRightJpeg = new ArrayBuffer(0);
  let faceJpeg = new ArrayBuffer(0);
  let eyeBrightness: number | null = null;
  let eyeContrast: number | null = null;
  const missing = Boolean(req.cropsMissing);

  if (!missing) {
    if (
      req.eyeRegion &&
      req.offsetX != null &&
      req.offsetY != null &&
      req.sourceW != null &&
      req.sourceH != null
    ) {
      const region = await bitmapToImageData(req.eyeRegion);
      const pts = req.landmarks.map((p) => [
        p.x * req.sourceW! - req.offsetX!,
        p.y * req.sourceH! - req.offsetY!,
        p.z ?? 0,
      ]);
      const dual = obtainEyePatch(region, pts);
      const { left, right } = splitEyePatchHalves(dual);
      const lighting = eyeLightingStats(left);
      eyeBrightness = lighting?.brightness ?? null;
      eyeContrast = lighting?.contrast ?? null;
      const [lJ, rJ, fJ] = await Promise.all([
        imageDataToJpeg(left, req.quality),
        imageDataToJpeg(right, req.quality),
        req.face
          ? bitmapToJpeg(req.face, req.quality, { width: 224, height: 224 })
          : Promise.resolve(new ArrayBuffer(0)),
      ]);
      eyeLeftJpeg = lJ;
      eyeRightJpeg = rJ;
      faceJpeg = fJ;
    } else if (req.eyeLeft && req.eyeRight && req.face) {
      const leftImg = await bitmapToImageData(req.eyeLeft);
      const lighting = eyeLightingStats(leftImg);
      eyeBrightness = lighting?.brightness ?? null;
      eyeContrast = lighting?.contrast ?? null;
      // Re-encode from ImageData (bitmap already consumed).
      const [l, r, f] = await Promise.all([
        imageDataToJpeg(leftImg, req.quality),
        bitmapToJpeg(req.eyeRight, req.quality),
        bitmapToJpeg(req.face, req.quality, { width: 224, height: 224 }),
      ]);
      eyeLeftJpeg = l;
      eyeRightJpeg = r;
      faceJpeg = f;
    }
  } else {
    req.eyeRegion?.close();
    req.face?.close();
    req.eyeLeft?.close();
    req.eyeRight?.close();
  }

  const encodeMs = performance.now() - tEnc0;
  const tStore0 = performance.now();
  if (packAh && indexAh && landmarksAh) {
    appendPack("eye_left", req.frameIndex, eyeLeftJpeg, missing);
    appendPack("eye_right", req.frameIndex, eyeRightJpeg, missing);
    appendPack("face", req.frameIndex, faceJpeg, missing);
    packAh.flush();
    indexAh.flush();
    writeLandmarks(req.frameIndex, req.landmarks);
    landmarksAh.flush();
    return {
      type: "encoded",
      frameIndex: req.frameIndex,
      eyeBrightness,
      eyeContrast,
      encodeMs,
      storeMs: performance.now() - tStore0,
      cropsMissing: missing,
    };
  }

  return {
    type: "encoded",
    frameIndex: req.frameIndex,
    eyeBrightness,
    eyeContrast,
    encodeMs,
    storeMs: performance.now() - tStore0,
    cropsMissing: missing,
    eyeLeft: eyeLeftJpeg,
    eyeRight: eyeRightJpeg,
    face: faceJpeg,
  };
}

async function encodeOne(
  buf: ArrayBuffer,
  width: number,
  height: number,
  quality: number,
): Promise<ArrayBuffer> {
  const data = new Uint8ClampedArray(buf);
  return imageDataToJpeg(new ImageData(data, width, height), quality);
}

export async function encodeCrops(
  req: EncodeRequest,
): Promise<EncodeStoreResponse> {
  const t0 = performance.now();
  const [eyeLeft, eyeRight, face] = await Promise.all([
    encodeOne(req.eyeLeft.data, req.eyeLeft.width, req.eyeLeft.height, req.quality),
    encodeOne(req.eyeRight.data, req.eyeRight.width, req.eyeRight.height, req.quality),
    encodeOne(req.face.data, req.face.width, req.face.height, req.quality),
  ]);
  const lighting = eyeLightingStats({
    data: new Uint8ClampedArray(req.eyeLeft.data),
    width: req.eyeLeft.width,
    height: req.eyeLeft.height,
  });
  return {
    type: "encoded",
    frameIndex: req.frameIndex,
    eyeLeft,
    eyeRight,
    face,
    eyeBrightness: lighting?.brightness ?? null,
    eyeContrast: lighting?.contrast ?? null,
    encodeMs: performance.now() - t0,
    storeMs: 0,
    cropsMissing: false,
  };
}

export async function encodeCropsNodeFallback(
  req: EncodeRequest,
): Promise<EncodeStoreResponse> {
  const jpeg = await import("jpeg-js");
  const t0 = performance.now();
  const toBuf = (part: {
    data: ArrayBuffer;
    width: number;
    height: number;
  }) => {
    const raw = new Uint8Array(part.data);
    const encoded = jpeg.encode(
      { data: raw, width: part.width, height: part.height },
      Math.round(req.quality * 100),
    );
    const copy = new Uint8Array(encoded.data.byteLength);
    copy.set(encoded.data.subarray(0, encoded.data.byteLength));
    return copy.buffer;
  };
  const lighting = eyeLightingStats({
    data: new Uint8ClampedArray(req.eyeLeft.data),
    width: req.eyeLeft.width,
    height: req.eyeLeft.height,
  });
  return {
    type: "encoded",
    frameIndex: req.frameIndex,
    eyeLeft: toBuf(req.eyeLeft),
    eyeRight: toBuf(req.eyeRight),
    face: toBuf(req.face),
    eyeBrightness: lighting?.brightness ?? null,
    eyeContrast: lighting?.contrast ?? null,
    encodeMs: performance.now() - t0,
    storeMs: 0,
    cropsMissing: false,
  };
}

/** Same-thread ImageBitmap encode for tests without a Worker. */
export async function encodeBitmaps(req: {
  type: "encode_bitmaps";
  frameIndex: number;
  quality: number;
  eyeLeft: ImageBitmap;
  eyeRight: ImageBitmap;
  face: ImageBitmap;
}): Promise<EncodeStoreResponse> {
  return encodeStoreBitmaps({
    type: "encode_store",
    frameIndex: req.frameIndex,
    quality: req.quality,
    eyeLeft: req.eyeLeft,
    eyeRight: req.eyeRight,
    face: req.face,
    landmarks: [],
  });
}

type WorkerInbound = OpfsInitRequest | EncodeStoreRequest | EncodeRequest;

const workerScope = globalThis as unknown as {
  postMessage?: (msg: unknown, transfer?: Transferable[]) => void;
  onmessage?: ((ev: MessageEvent<WorkerInbound>) => void) | null;
};

async function handle(msg: WorkerInbound): Promise<unknown> {
  if (msg.type === "init_opfs") {
    packAh = await msg.pack.createSyncAccessHandle();
    indexAh = await msg.index.createSyncAccessHandle();
    landmarksAh = await msg.landmarks.createSyncAccessHandle();
    packOffset = packAh.getSize();
    indexOffset = indexAh.getSize();
    return { type: "opfs_ready", packOffset, indexOffset };
  }
  if (msg.type === "encode_store") return encodeStoreBitmaps(msg);
  if (msg.type === "encode") {
    if (typeof OffscreenCanvas !== "undefined") return encodeCrops(msg);
    return encodeCropsNodeFallback(msg);
  }
  throw new Error("unknown encode message");
}

if (typeof workerScope.postMessage === "function") {
  workerScope.onmessage = (ev: MessageEvent<WorkerInbound>) => {
    const msg = ev.data;
    if (!msg?.type) return;
    void handle(msg)
      .then((res) => {
        const r = res as EncodeStoreResponse & { type: string };
        const transfer: Transferable[] = [];
        if (r.eyeLeft) transfer.push(r.eyeLeft);
        if (r.eyeRight) transfer.push(r.eyeRight);
        if (r.face) transfer.push(r.face);
        workerScope.postMessage?.(res, transfer);
      })
      .catch((err) => {
        workerScope.postMessage?.({
          type: "error",
          frameIndex: "frameIndex" in msg ? msg.frameIndex : -1,
          message: err instanceof Error ? err.message : String(err),
        });
      });
  };
}
