/**
 * Off-main-thread JPEG encoder (Task 06.0b).
 * Accepts transferred ImageBitmaps (zero-copy) or ImageData ArrayBuffers (tests).
 */

import { eyeLightingStats } from "../keyboard/sessionQuality";

export type EncodeBitmapRequest = {
  type: "encode_bitmaps";
  frameIndex: number;
  quality: number;
  eyeLeft: ImageBitmap;
  eyeRight: ImageBitmap;
  face: ImageBitmap;
};

export type EncodeRequest = {
  type: "encode";
  frameIndex: number;
  eyeLeft: { data: ArrayBuffer; width: number; height: number };
  eyeRight: { data: ArrayBuffer; width: number; height: number };
  face: { data: ArrayBuffer; width: number; height: number };
  quality: number;
};

export type EncodeResponse = {
  type: "encoded";
  frameIndex: number;
  eyeLeft: ArrayBuffer;
  eyeRight: ArrayBuffer;
  face: ArrayBuffer;
  eyeBrightness: number | null;
  eyeContrast: number | null;
};

async function bitmapToJpeg(
  bmp: ImageBitmap,
  quality: number,
  resize?: { width: number; height: number },
): Promise<{ jpeg: ArrayBuffer; imageData: ImageData | null }> {
  const w = resize?.width ?? bmp.width;
  const h = resize?.height ?? bmp.height;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2d unavailable");
  ctx.drawImage(bmp, 0, 0, w, h);
  let imageData: ImageData | null = null;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    imageData = null;
  }
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  bmp.close();
  return { jpeg: await blob.arrayBuffer(), imageData };
}

export async function encodeBitmaps(
  req: EncodeBitmapRequest,
): Promise<EncodeResponse> {
  const [left, right, face] = await Promise.all([
    bitmapToJpeg(req.eyeLeft, req.quality),
    bitmapToJpeg(req.eyeRight, req.quality),
    bitmapToJpeg(req.face, req.quality, { width: 224, height: 224 }),
  ]);
  const lighting = left.imageData ? eyeLightingStats(left.imageData) : null;
  return {
    type: "encoded",
    frameIndex: req.frameIndex,
    eyeLeft: left.jpeg,
    eyeRight: right.jpeg,
    face: face.jpeg,
    eyeBrightness: lighting?.brightness ?? null,
    eyeContrast: lighting?.contrast ?? null,
  };
}

async function encodeOne(
  buf: ArrayBuffer,
  width: number,
  height: number,
  quality: number,
): Promise<ArrayBuffer> {
  const data = new Uint8ClampedArray(buf);
  const image = new ImageData(data, width, height);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("OffscreenCanvas 2d unavailable");
  ctx.putImageData(image, 0, 0);
  const blob = await canvas.convertToBlob({
    type: "image/jpeg",
    quality,
  });
  return blob.arrayBuffer();
}

export async function encodeCrops(req: EncodeRequest): Promise<EncodeResponse> {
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
  };
}

/** Node / CI fallback when OffscreenCanvas is missing (jpeg-js). */
export async function encodeCropsNodeFallback(
  req: EncodeRequest,
): Promise<EncodeResponse> {
  const jpeg = await import("jpeg-js");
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
  };
}

type WorkerInbound = EncodeBitmapRequest | EncodeRequest;

const workerScope = globalThis as unknown as {
  postMessage?: (msg: unknown, transfer?: Transferable[]) => void;
  onmessage?: ((ev: MessageEvent<WorkerInbound>) => void) | null;
};

async function handle(msg: WorkerInbound): Promise<EncodeResponse> {
  if (msg.type === "encode_bitmaps") return encodeBitmaps(msg);
  if (msg.type === "encode") {
    if (typeof OffscreenCanvas !== "undefined") return encodeCrops(msg);
    return encodeCropsNodeFallback(msg);
  }
  throw new Error(`unknown encode message`);
}

// Module workers (Vite) and classic workers both hit this top-level registration.
if (typeof workerScope.postMessage === "function") {
  workerScope.onmessage = (ev: MessageEvent<WorkerInbound>) => {
    const msg = ev.data;
    if (!msg || (msg.type !== "encode" && msg.type !== "encode_bitmaps")) return;
    void handle(msg)
      .then((res) => {
        workerScope.postMessage?.(res, [res.eyeLeft, res.eyeRight, res.face]);
      })
      .catch((err) => {
        workerScope.postMessage?.({
          type: "error",
          frameIndex: msg.frameIndex,
          message: err instanceof Error ? err.message : String(err),
        });
      });
  };
}
