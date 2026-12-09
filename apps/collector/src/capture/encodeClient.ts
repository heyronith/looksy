import type {
  EncodeRequest,
  EncodeStoreRequest,
  EncodeStoreResponse,
} from "./encodeWorker";
import { encodeCrops, encodeCropsNodeFallback } from "./encodeWorker";

export type JpegCropBundle = {
  frameIndex: number;
  eyeLeft: Uint8Array;
  eyeRight: Uint8Array;
  face: Uint8Array;
  eyeBrightness: number | null;
  eyeContrast: number | null;
  encodeMs: number;
  storeMs: number;
  cropsMissing: boolean;
  /** True when worker already wrote pack/landmarks. */
  storedInWorker: boolean;
};

/**
 * Prefer a real Worker with OPFS sync handles; fall back for Node/CI.
 */
export class CropEncodeClient {
  private worker: Worker | null = null;
  private pending = new Map<
    number,
    { resolve: (v: JpegCropBundle) => void; reject: (e: Error) => void }
  >();
  private useWorker: boolean;
  private opfsReady = false;
  private initWaiters: Array<() => void> = [];
  private nextId = 0;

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
            | EncodeStoreResponse
            | { type: "opfs_ready" }
            | { type: "error"; frameIndex: number; message: string };
          if (data.type === "opfs_ready") {
            this.opfsReady = true;
            for (const w of this.initWaiters) w();
            this.initWaiters = [];
            return;
          }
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
            eyeLeft: data.eyeLeft
              ? new Uint8Array(data.eyeLeft)
              : new Uint8Array(0),
            eyeRight: data.eyeRight
              ? new Uint8Array(data.eyeRight)
              : new Uint8Array(0),
            face: data.face ? new Uint8Array(data.face) : new Uint8Array(0),
            eyeBrightness: data.eyeBrightness ?? null,
            eyeContrast: data.eyeContrast ?? null,
            encodeMs: data.encodeMs,
            storeMs: data.storeMs,
            cropsMissing: data.cropsMissing,
            storedInWorker: this.opfsReady && !data.eyeLeft,
          });
        };
      } catch {
        this.useWorker = false;
        this.worker = null;
      }
    }
  }

  async initOpfs(handles: {
    pack: FileSystemFileHandle;
    index: FileSystemFileHandle;
    landmarks: FileSystemFileHandle;
  }): Promise<void> {
    if (!this.worker) return;
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(
        () => reject(new Error("OPFS worker init timeout")),
        10_000,
      );
      this.initWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
      this.worker!.postMessage({
        type: "init_opfs",
        pack: handles.pack,
        index: handles.index,
        landmarks: handles.landmarks,
      });
    });
  }

  /** Live path: region + face bitmaps, optional cropsMissing. */
  async encodeAndStore(req: {
    frameIndex: number;
    landmarks: Array<{ x: number; y: number; z?: number }>;
    eyeRegion?: ImageBitmap | null;
    face?: ImageBitmap | null;
    offsetX?: number;
    offsetY?: number;
    sourceW?: number;
    sourceH?: number;
    eyeLeft?: ImageBitmap | null;
    eyeRight?: ImageBitmap | null;
    cropsMissing?: boolean;
    quality?: number;
  }): Promise<JpegCropBundle> {
    const quality = req.quality ?? 0.9;
    const msg: EncodeStoreRequest = {
      type: "encode_store",
      frameIndex: req.frameIndex,
      quality,
      landmarks: req.landmarks,
      cropsMissing: req.cropsMissing,
      eyeRegion: req.eyeRegion,
      face: req.face,
      offsetX: req.offsetX,
      offsetY: req.offsetY,
      sourceW: req.sourceW,
      sourceH: req.sourceH,
      eyeLeft: req.eyeLeft,
      eyeRight: req.eyeRight,
    };

    if (this.worker && this.useWorker) {
      const transfer: Transferable[] = [];
      if (msg.eyeRegion) transfer.push(msg.eyeRegion);
      if (msg.face) transfer.push(msg.face);
      if (msg.eyeLeft) transfer.push(msg.eyeLeft);
      if (msg.eyeRight) transfer.push(msg.eyeRight);
      return new Promise((resolve, reject) => {
        this.pending.set(req.frameIndex, { resolve, reject });
        this.worker!.postMessage(msg, transfer);
      });
    }

    const { encodeStoreBitmaps } = await import("./encodeWorker");
    const res = await encodeStoreBitmaps(msg);
    return {
      frameIndex: res.frameIndex,
      eyeLeft: res.eyeLeft ? new Uint8Array(res.eyeLeft) : new Uint8Array(0),
      eyeRight: res.eyeRight ? new Uint8Array(res.eyeRight) : new Uint8Array(0),
      face: res.face ? new Uint8Array(res.face) : new Uint8Array(0),
      eyeBrightness: res.eyeBrightness,
      eyeContrast: res.eyeContrast,
      encodeMs: res.encodeMs,
      storeMs: res.storeMs,
      cropsMissing: res.cropsMissing,
      storedInWorker: false,
    };
  }

  async encodeBitmaps(
    frameIndex: number,
    eyeLeft: ImageBitmap,
    eyeRight: ImageBitmap,
    face: ImageBitmap,
    quality = 0.9,
  ): Promise<JpegCropBundle> {
    return this.encodeAndStore({
      frameIndex,
      landmarks: [],
      eyeLeft,
      eyeRight,
      face,
      quality,
    });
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
      // Use unique pending key — reuse frameIndex
      void this.nextId;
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
      eyeLeft: new Uint8Array(res.eyeLeft!),
      eyeRight: new Uint8Array(res.eyeRight!),
      face: new Uint8Array(res.face!),
      eyeBrightness: res.eyeBrightness,
      eyeContrast: res.eyeContrast,
      encodeMs: res.encodeMs,
      storeMs: res.storeMs,
      cropsMissing: false,
      storedInWorker: false,
    };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
