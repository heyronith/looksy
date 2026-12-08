/**
 * Off-main-thread JPEG encoder for three crops per frame.
 * Loaded as a Vite worker; also runnable inline for Node dry-run tests.
 */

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
};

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
  return { type: "encoded", frameIndex: req.frameIndex, eyeLeft, eyeRight, face };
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
    // jpeg-js expects RGBA Buffer-like
    const encoded = jpeg.encode(
      { data: raw, width: part.width, height: part.height },
      Math.round(req.quality * 100),
    );
    const copy = new Uint8Array(encoded.data.byteLength);
    copy.set(
      encoded.data.subarray(
        0,
        encoded.data.byteLength,
      ),
    );
    return copy.buffer;
  };
  return {
    type: "encoded",
    frameIndex: req.frameIndex,
    eyeLeft: toBuf(req.eyeLeft),
    eyeRight: toBuf(req.eyeRight),
    face: toBuf(req.face),
  };
}

const workerScope = globalThis as unknown as {
  postMessage?: (msg: unknown, transfer?: Transferable[]) => void;
  onmessage?: ((ev: MessageEvent<EncodeRequest>) => void) | null;
};

if (
  typeof workerScope.postMessage === "function" &&
  typeof OffscreenCanvas !== "undefined" &&
  typeof (globalThis as { importScripts?: unknown }).importScripts === "function"
) {
  workerScope.onmessage = (ev: MessageEvent<EncodeRequest>) => {
    const msg = ev.data;
    if (msg?.type !== "encode") return;
    void encodeCrops(msg)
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
