import type { EncodeRequest, EncodeResponse } from "./encodeWorker";
import { encodeCrops, encodeCropsNodeFallback } from "./encodeWorker";

export type JpegCropBundle = {
  frameIndex: number;
  eyeLeft: Uint8Array;
  eyeRight: Uint8Array;
  face: Uint8Array;
  eyeBrightness: number | null;
  eyeContrast: number | null;
};

/**
 * Prefer a real Worker; fall back to same-thread encode for Node/CI dry-run.
 */
export class CropEncodeClient {
  private worker: Worker | null = null;
  private pending = new Map<
    number,
    { resolve: (v: JpegCropBundle) => void; reject: (e: Error) => void }
  >();
  private useWorker: boolean;

  constructor() {
    this.useWorker =
      typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined";
    if (this.useWorker) {
      try {
        this.worker = new Worker(
          new URL("./encodeWorker.ts", import.meta.url),
          { type: "module" },
        );
        this.worker.onmessage = (ev: MessageEvent) => {
          const data = ev.data as
            | EncodeResponse
            | { type: "error"; frameIndex: number; message: string };
          if (data.type === "error") {
            this.pending.get(data.frameIndex)?.reject(new Error(data.message));
            this.pending.delete(data.frameIndex);
            return;
          }
          if (data.type !== "encoded") return;
          const p = this.pending.get(data.frameIndex);
          if (!p) return;
          this.pending.delete(data.frameIndex);
          p.resolve({
            frameIndex: data.frameIndex,
            eyeLeft: new Uint8Array(data.eyeLeft),
            eyeRight: new Uint8Array(data.eyeRight),
            face: new Uint8Array(data.face),
            eyeBrightness: data.eyeBrightness ?? null,
            eyeContrast: data.eyeContrast ?? null,
          });
        };
      } catch {
        this.useWorker = false;
        this.worker = null;
      }
    }
  }

  /** Zero-copy ImageBitmap path (live capture). */
  async encodeBitmaps(
    frameIndex: number,
    eyeLeft: ImageBitmap,
    eyeRight: ImageBitmap,
    face: ImageBitmap,
    quality = 0.9,
  ): Promise<JpegCropBundle> {
    if (this.worker && this.useWorker) {
      return new Promise((resolve, reject) => {
        this.pending.set(frameIndex, { resolve, reject });
        this.worker!.postMessage(
          {
            type: "encode_bitmaps",
            frameIndex,
            quality,
            eyeLeft,
            eyeRight,
            face,
          },
          [eyeLeft, eyeRight, face],
        );
      });
    }
    // Same-thread fallback (tests / no worker).
    const { encodeBitmaps } = await import("./encodeWorker");
    const res = await encodeBitmaps({
      type: "encode_bitmaps",
      frameIndex,
      quality,
      eyeLeft,
      eyeRight,
      face,
    });
    return {
      frameIndex: res.frameIndex,
      eyeLeft: new Uint8Array(res.eyeLeft),
      eyeRight: new Uint8Array(res.eyeRight),
      face: new Uint8Array(res.face),
      eyeBrightness: res.eyeBrightness,
      eyeContrast: res.eyeContrast,
    };
  }

  async encode(
    frameIndex: number,
    eyeLeft: ImageData,
    eyeRight: ImageData,
    face: ImageData,
    quality = 0.9,
  ): Promise<JpegCropBundle> {
    const req: EncodeRequest = {
      type: "encode",
      frameIndex,
      quality,
      eyeLeft: {
        data: eyeLeft.data.buffer.slice(
          eyeLeft.data.byteOffset,
          eyeLeft.data.byteOffset + eyeLeft.data.byteLength,
        ) as ArrayBuffer,
        width: eyeLeft.width,
        height: eyeLeft.height,
      },
      eyeRight: {
        data: eyeRight.data.buffer.slice(
          eyeRight.data.byteOffset,
          eyeRight.data.byteOffset + eyeRight.data.byteLength,
        ) as ArrayBuffer,
        width: eyeRight.width,
        height: eyeRight.height,
      },
      face: {
        data: face.data.buffer.slice(
          face.data.byteOffset,
          face.data.byteOffset + face.data.byteLength,
        ) as ArrayBuffer,
        width: face.width,
        height: face.height,
      },
    };

    if (this.worker && this.useWorker) {
      return new Promise((resolve, reject) => {
        this.pending.set(frameIndex, { resolve, reject });
        this.worker!.postMessage(req, [
          req.eyeLeft.data,
          req.eyeRight.data,
          req.face.data,
        ]);
      });
    }

    const res =
      typeof OffscreenCanvas !== "undefined"
        ? await encodeCrops(req)
        : await encodeCropsNodeFallback(req);
    return {
      frameIndex: res.frameIndex,
      eyeLeft: new Uint8Array(res.eyeLeft),
      eyeRight: new Uint8Array(res.eyeRight),
      face: new Uint8Array(res.face),
      eyeBrightness: res.eyeBrightness,
      eyeContrast: res.eyeContrast,
    };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
