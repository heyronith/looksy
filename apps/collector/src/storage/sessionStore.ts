/**
 * Session store (Task 06.0c): crops.pack + crops.index + landmarks.f32.
 * Worker owns sync OPFS writes for pack/index/landmarks; main appends frames.jsonl.
 */

import {
  Zip,
  ZipPassThrough,
  zipSync,
  strToU8,
  unzipSync,
  strFromU8,
} from "fflate";
import type { CropTransform } from "../capture/cropExport";
import { BYTES_PER_FRAME, packLandmarksFrame } from "./landmarksBin";
import {
  encodeIndexRecord,
  decodeAllIndexEntries,
  type CropKindName,
} from "./cropPack";

export type FrameJsonlRow = {
  frameIndex: number;
  tPerfMs: number;
  mediaTime: number | null;
  captureTime: number | null;
  expectedDisplayTime: number | null;
  dropped: boolean;
  cropsMissing: boolean;
  landmarkIndex: number;
  eyeLeftPath: string;
  eyeRightPath: string;
  facePath: string;
  transforms: {
    eyeLeft: CropTransform;
    eyeRight: CropTransform;
    face: CropTransform;
  };
  facialMatrix4x4: number[] | null;
  yawDeg: number | null;
  pitchDeg: number | null;
  rollDeg: number | null;
  faceCentreNormX: number | null;
  faceCentreNormY: number | null;
  faceSizeNorm: number | null;
  irisDiameterPx: number | null;
  distanceMm: number | null;
  eyeBrightness: number | null;
  eyeContrast: number | null;
  phase: string;
  wordId: string | null;
  highlightKey: string | null;
  highlightPaintPerfMs: number | null;
  spaceEvent: boolean;
  rEvent: boolean;
  practice: boolean;
  dotIndex: number | null;
  dotTargetNormX: number | null;
  dotTargetNormY: number | null;
  dotTargetPxX: number | null;
  dotTargetPxY: number | null;
  dotTargetMmX: number | null;
  dotTargetMmY: number | null;
  dotPhase: "dwell" | "glide" | null;
  dotPaintPerfMs: number | null;
};

export type SessionEvent = {
  tPerfMs: number;
  type:
    | "pause"
    | "resume"
    | "rebaseline"
    | "phase"
    | "rest"
    | "face_lost"
    | "distance_drift"
    | "backpressure"
    | "fullscreen_enter"
    | "fullscreen_exit"
    | "fullscreen_blocked";
  detail?: Record<string, unknown>;
};

export type StageTimingReportJson = {
  draw: { medianMs: number | null; p90Ms: number | null; n: number };
  detect: { medianMs: number | null; p90Ms: number | null; n: number };
  crop: { medianMs: number | null; p90Ms: number | null; n: number };
  encode: { medianMs: number | null; p90Ms: number | null; n: number };
  store: { medianMs: number | null; p90Ms: number | null; n: number };
};

export type SessionJson = {
  schemaVersion: 1;
  task: "06.0";
  consentVersion: "06.0";
  participantCode: string;
  sessionIndex: number;
  appGitSha: string;
  userAgent: string;
  startedAtIso: string;
  endedAtIso: string | null;
  pxPerMm: number;
  mmPerPx: number;
  devicePixelRatio: number;
  window: { width: number; height: number };
  camera: {
    settings: Record<string, unknown>;
    capabilities: Record<string, unknown>;
  };
  cameraControlsSamples: Array<{
    tPerfMs: number;
    exposure: unknown;
    gain: unknown;
    whiteBalance: unknown;
  }>;
  medianFrameIntervalMs: number | null;
  medianFrameHz: number | null;
  p10FrameHz: number | null;
  belowTargetHz: boolean;
  targetHz: 27;
  frameCount: number;
  peakJsHeapBytes: number | null;
  distanceBaselineMm: number | null;
  events: SessionEvent[];
  keyboard: unknown;
  wordsMeta: unknown;
  phrasesLicense: unknown;
  mediapipeDelegate?: string | null;
  stageTimings?: StageTimingReportJson | null;
  /** Step-4 / 06.0c session stats (also shown on Done screen). */
  storeMedianMs?: number | null;
  storeP90Ms?: number | null;
  maxQueueDepth?: number;
  backpressureEvents?: number;
  cropCount?: number;
  framesWithCropsMissing?: number;
  packBytes?: number | null;
  zipBuildMs?: number | null;
  zipBytes?: number | null;
};

const NEXT_SESSION_PREFIX = "looksy.collector.nextSession.";
const RESUME_KEY = "looksy.collector.resume";

export function nextSessionKey(code: string): string {
  return `${NEXT_SESSION_PREFIX}${code.trim().toLowerCase()}`;
}

export function readNextSession(code: string): number {
  if (typeof localStorage === "undefined") return 1;
  const raw = localStorage.getItem(nextSessionKey(code));
  const n = raw ? Number(raw) : 1;
  if (!Number.isFinite(n) || n < 1 || n > 6) return 1;
  return Math.floor(n);
}

export function writeNextSession(code: string, session: number): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(
    nextSessionKey(code),
    String(Math.min(6, Math.max(1, session))),
  );
}

export function saveResumePointer(meta: {
  participantCode: string;
  sessionIndex: number;
  opfsPath: string;
}): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(RESUME_KEY, JSON.stringify(meta));
}

export function loadResumePointer(): {
  participantCode: string;
  sessionIndex: number;
  opfsPath: string;
} | null {
  if (typeof localStorage === "undefined") return null;
  const raw = localStorage.getItem(RESUME_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as {
      participantCode: string;
      sessionIndex: number;
      opfsPath: string;
    };
  } catch {
    return null;
  }
}

export function clearResumePointer(): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(RESUME_KEY);
}

type DirHandle = FileSystemDirectoryHandle;

async function getOpfsRoot(): Promise<DirHandle | null> {
  try {
    if (!navigator?.storage?.getDirectory) return null;
    return await navigator.storage.getDirectory();
  } catch {
    return null;
  }
}

export class SessionStore {
  readonly participantCode: string;
  readonly sessionIndex: number;
  readonly opfsPath: string;
  private frameCount_ = 0;
  private cropsMissingCount_ = 0;
  private session: SessionJson | null = null;
  private events: SessionEvent[] = [];
  private intervalMs: number[] = [];
  private lastT: number | null = null;
  private peakHeap = 0;

  private memFrames: FrameJsonlRow[] = [];
  private memLandmarks: Uint8Array[] = [];
  private memPack = new Uint8Array(0);
  private memIndex = new Uint8Array(0);
  private memPackOffset = 0;

  private opfs: DirHandle | null = null;
  private sessionDir: DirHandle | null = null;
  private packHandle: FileSystemFileHandle | null = null;
  private indexHandle: FileSystemFileHandle | null = null;
  private landmarksHandle: FileSystemFileHandle | null = null;
  private framesHandle: FileSystemFileHandle | null = null;
  private useOpfs = false;
  /** When worker owns pack/landmarks writes. */
  private workerOwnsPack = false;

  constructor(participantCode: string, sessionIndex: number) {
    this.participantCode = participantCode;
    this.sessionIndex = sessionIndex;
    this.opfsPath = `looksy-${participantCode}-s${sessionIndex}`;
  }

  get frameCount(): number {
    return this.frameCount_;
  }

  get framesWithCropsMissing(): number {
    return this.cropsMissingCount_;
  }

  get peakJsHeapBytes(): number {
    return this.peakHeap;
  }

  async init(): Promise<void> {
    const root = await getOpfsRoot();
    if (!root) {
      this.useOpfs = false;
      return;
    }
    this.opfs = root;
    this.sessionDir = await root.getDirectoryHandle(this.opfsPath, {
      create: true,
    });
    this.packHandle = await this.sessionDir.getFileHandle("crops.pack", {
      create: true,
    });
    this.indexHandle = await this.sessionDir.getFileHandle("crops.index", {
      create: true,
    });
    this.landmarksHandle = await this.sessionDir.getFileHandle(
      "landmarks.f32",
      { create: true },
    );
    this.framesHandle = await this.sessionDir.getFileHandle("frames.jsonl", {
      create: true,
    });
    this.useOpfs = true;
    saveResumePointer({
      participantCode: this.participantCode,
      sessionIndex: this.sessionIndex,
      opfsPath: this.opfsPath,
    });
  }

  getPackFileHandles(): {
    pack: FileSystemFileHandle;
    index: FileSystemFileHandle;
    landmarks: FileSystemFileHandle;
  } | null {
    if (!this.packHandle || !this.indexHandle || !this.landmarksHandle) {
      return null;
    }
    return {
      pack: this.packHandle,
      index: this.indexHandle,
      landmarks: this.landmarksHandle,
    };
  }

  markWorkerOwnsPack(): void {
    this.workerOwnsPack = true;
  }

  private sampleHeap(): void {
    const perf = performance as Performance & {
      memory?: { usedJSHeapSize: number };
    };
    const used = perf.memory?.usedJSHeapSize;
    if (used != null && used > this.peakHeap) this.peakHeap = used;
  }

  pushEvent(ev: SessionEvent): void {
    this.events.push(ev);
  }

  getEvents(): readonly SessionEvent[] {
    return this.events;
  }

  private noteInterval(row: FrameJsonlRow): void {
    if (this.lastT != null) {
      const dt = row.tPerfMs - this.lastT;
      if (dt > 0 && dt < 500) this.intervalMs.push(dt);
    }
    this.lastT = row.tPerfMs;
  }

  private memAppendCrops(
    frameIndex: number,
    crops: { eyeLeft: Uint8Array; eyeRight: Uint8Array; face: Uint8Array },
    missing: boolean,
  ): void {
    const kinds: Array<[CropKindName, Uint8Array]> = [
      ["eye_left", crops.eyeLeft],
      ["eye_right", crops.eyeRight],
      ["face", crops.face],
    ];
    for (const [kind, bytes] of kinds) {
      const offset = this.memPackOffset;
      if (bytes.byteLength > 0) {
        const next = new Uint8Array(this.memPackOffset + bytes.byteLength);
        next.set(this.memPack, 0);
        next.set(bytes, this.memPackOffset);
        this.memPack = next;
        this.memPackOffset += bytes.byteLength;
      }
      const rec = encodeIndexRecord({
        frameIndex,
        kind,
        offset,
        length: bytes.byteLength,
        missing: missing || bytes.byteLength === 0,
      });
      const idxNext = new Uint8Array(this.memIndex.length + rec.byteLength);
      idxNext.set(this.memIndex, 0);
      idxNext.set(rec, this.memIndex.length);
      this.memIndex = idxNext;
    }
  }

  /**
   * Worker already wrote pack/index/landmarks. Main only appends frames.jsonl.
   */
  async appendFrameMeta(row: FrameJsonlRow): Promise<void> {
    this.sampleHeap();
    this.noteInterval(row);
    if (row.cropsMissing) this.cropsMissingCount_ += 1;
    if (this.useOpfs && this.framesHandle) {
      const w = await this.framesHandle.createWritable({
        keepExistingData: true,
      });
      const file = await this.framesHandle.getFile();
      await w.seek(file.size);
      await w.write(strToU8(`${JSON.stringify(row)}\n`));
      await w.close();
    } else {
      this.memFrames.push(row);
    }
    this.frameCount_ += 1;
  }

  /**
   * Memory / CI path: encode result includes JPEG bytes; pack locally.
   */
  async appendFrame(
    row: FrameJsonlRow,
    landmarks: Array<{ x: number; y: number; z?: number }>,
    crops: { eyeLeft: Uint8Array; eyeRight: Uint8Array; face: Uint8Array },
  ): Promise<void> {
    this.sampleHeap();
    this.noteInterval(row);
    if (row.cropsMissing) this.cropsMissingCount_ += 1;

    const packed = packLandmarksFrame(landmarks);
    const packedBytes = new Uint8Array(
      packed.buffer,
      packed.byteOffset,
      packed.byteLength,
    );

    if (this.workerOwnsPack && this.useOpfs) {
      await this.appendFrameMeta(row);
      return;
    }

    this.memAppendCrops(row.frameIndex, crops, row.cropsMissing);
    this.memLandmarks.push(packedBytes.slice());
    this.memFrames.push(row);

    if (this.useOpfs && this.packHandle && this.indexHandle && this.landmarksHandle && this.framesHandle) {
      // Rare: OPFS without worker — write via createWritable (slower).
      const packFile = await this.packHandle.getFile();
      const packW = await this.packHandle.createWritable({
        keepExistingData: true,
      });
      await packW.seek(packFile.size);
      for (const bytes of [crops.eyeLeft, crops.eyeRight, crops.face]) {
        if (bytes.byteLength) {
          await packW.write(
            bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ) as ArrayBuffer,
          );
        }
      }
      await packW.close();

      const indexFile = await this.indexHandle.getFile();
      // Rebuild last 3 index records from memIndex tail
      const recBytes = this.memIndex.subarray(this.memIndex.length - 48);
      const indexW = await this.indexHandle.createWritable({
        keepExistingData: true,
      });
      await indexW.seek(indexFile.size);
      await indexW.write(
        recBytes.buffer.slice(
          recBytes.byteOffset,
          recBytes.byteOffset + recBytes.byteLength,
        ) as ArrayBuffer,
      );
      await indexW.close();

      const lmW = await this.landmarksHandle.createWritable({
        keepExistingData: true,
      });
      await lmW.seek(row.frameIndex * BYTES_PER_FRAME);
      await lmW.write(
        packedBytes.buffer.slice(
          packedBytes.byteOffset,
          packedBytes.byteOffset + packedBytes.byteLength,
        ) as ArrayBuffer,
      );
      await lmW.close();

      const framesFile = await this.framesHandle.getFile();
      const fw = await this.framesHandle.createWritable({
        keepExistingData: true,
      });
      await fw.seek(framesFile.size);
      await fw.write(strToU8(`${JSON.stringify(row)}\n`));
      await fw.close();
    }

    this.frameCount_ += 1;
  }

  appendFrameSync(
    row: FrameJsonlRow,
    landmarks: Array<{ x: number; y: number; z?: number }>,
  ): void {
    this.sampleHeap();
    this.noteInterval(row);
    if (row.cropsMissing) this.cropsMissingCount_ += 1;
    const packed = packLandmarksFrame(landmarks);
    this.memLandmarks.push(
      new Uint8Array(packed.buffer, packed.byteOffset, packed.byteLength).slice(),
    );
    this.memFrames.push(row);
    this.frameCount_ += 1;
  }

  putCrop(_path: string, _bytes: Uint8Array): void {
    /* legacy no-op — use appendFrame pack path */
  }

  setSession(meta: SessionJson): void {
    this.session = meta;
  }

  getSession(): SessionJson | null {
    return this.session;
  }

  getFrames(): readonly FrameJsonlRow[] {
    return this.memFrames;
  }

  getMemPack(): Uint8Array {
    return this.memPack;
  }

  getMemIndex(): Uint8Array {
    return this.memIndex;
  }

  rateStats(): {
    medianFrameIntervalMs: number | null;
    medianFrameHz: number | null;
    p10FrameHz: number | null;
  } {
    if (!this.intervalMs.length) {
      return {
        medianFrameIntervalMs: null,
        medianFrameHz: null,
        p10FrameHz: null,
      };
    }
    const s = [...this.intervalMs].sort((a, b) => a - b);
    const mid = s.length >> 1;
    const median =
      s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
    const p90Interval = s[Math.min(s.length - 1, Math.floor(0.9 * s.length))]!;
    return {
      medianFrameIntervalMs: median,
      medianFrameHz: 1000 / median,
      p10FrameHz: 1000 / p90Interval,
    };
  }

  landmarksByteLength(): number {
    return this.frameCount_ * BYTES_PER_FRAME;
  }

  /** Byte length of crops.pack (OPFS or memory). */
  async packByteLength(): Promise<number> {
    if (this.useOpfs && this.packHandle) {
      try {
        const f = await this.packHandle.getFile();
        return f.size;
      } catch {
        return 0;
      }
    }
    return this.memPack.byteLength;
  }

  private syncSessionStats(): void {
    if (!this.session) throw new Error("session.json missing");
    this.session.peakJsHeapBytes = this.peakHeap || null;
    this.session.events = [...this.events];
    this.session.framesWithCropsMissing = this.cropsMissingCount_;
    const rates = this.rateStats();
    this.session.medianFrameIntervalMs = rates.medianFrameIntervalMs;
    this.session.medianFrameHz = rates.medianFrameHz;
    this.session.p10FrameHz = rates.p10FrameHz;
    this.session.belowTargetHz =
      rates.medianFrameHz != null ? rates.medianFrameHz < 27 : false;
    this.session.frameCount = this.frameCount_;
  }

  /**
   * Stream ZIP into OPFS `session.zip` via fflate; return a File handle for
   * object-URL download without assembling a full in-memory Uint8Array copy.
   */
  async buildZipToOpfsFile(
    onProgress?: (done: number, totalApprox: number) => void,
  ): Promise<{ file: File; filename: string; sizeBytes: number }> {
    this.syncSessionStats();
    if (!this.useOpfs || !this.sessionDir) {
      const bytes = this.buildZipMemory();
      const file = new File([bytes as BlobPart], this.zipFilename(), {
        type: "application/zip",
      });
      return { file, filename: this.zipFilename(), sizeBytes: bytes.byteLength };
    }

    {
      const fh = await this.sessionDir.getFileHandle("session.json", {
        create: true,
      });
      const w = await fh.createWritable();
      await w.write(strToU8(`${JSON.stringify(this.session, null, 2)}\n`));
      await w.close();
    }

    const zipHandle = await this.sessionDir.getFileHandle("session.zip", {
      create: true,
    });
    const writable = await zipHandle.createWritable();
    const names = [
      "session.json",
      "frames.jsonl",
      "landmarks.f32",
      "crops.pack",
      "crops.index",
    ] as const;
    let doneFiles = 0;

    await new Promise<void>((resolve, reject) => {
      let writeChain: Promise<void> = Promise.resolve();
      const zip = new Zip((err, data, final) => {
        if (err) {
          reject(err);
          return;
        }
        if (data?.length) {
          const chunk = data.slice();
          writeChain = writeChain.then(() => writable.write(chunk));
        }
        if (final) {
          writeChain.then(() => resolve()).catch(reject);
        }
      });

      void (async () => {
        try {
          for (const name of names) {
            const file = await (
              await this.sessionDir!.getFileHandle(name)
            ).getFile();
            // Stream in slices to avoid one giant ArrayBuffer for crops.pack.
            const f = new ZipPassThrough(name);
            zip.add(f);
            const reader = file.stream().getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value?.length) f.push(value, false);
            }
            f.push(new Uint8Array(0), true);
            doneFiles += 1;
            onProgress?.(doneFiles, names.length);
          }
          zip.end();
        } catch (e) {
          reject(e);
        }
      })();
    });

    await writable.close();
    const file = await zipHandle.getFile();
    return {
      file,
      filename: this.zipFilename(),
      sizeBytes: file.size,
    };
  }

  /** @deprecated Prefer buildZipToOpfsFile — keeps a full copy in memory. */
  async buildZipStreaming(): Promise<Uint8Array> {
    this.syncSessionStats();
    if (!this.useOpfs || !this.sessionDir) {
      return this.buildZipMemory();
    }
    const { file } = await this.buildZipToOpfsFile();
    return new Uint8Array(await file.arrayBuffer());
  }

  buildZip(): Uint8Array {
    return this.buildZipMemory();
  }

  private buildZipMemory(): Uint8Array {
    if (!this.session) throw new Error("session.json missing");
    const rates = this.rateStats();
    this.session.peakJsHeapBytes = this.peakHeap || null;
    this.session.events = [...this.events];
    this.session.framesWithCropsMissing = this.cropsMissingCount_;
    this.session.medianFrameIntervalMs = rates.medianFrameIntervalMs;
    this.session.medianFrameHz = rates.medianFrameHz;
    this.session.p10FrameHz = rates.p10FrameHz;
    this.session.belowTargetHz =
      rates.medianFrameHz != null ? rates.medianFrameHz < 27 : false;
    this.session.frameCount = this.frameCount_;

    const lm = new Uint8Array(this.frameCount_ * BYTES_PER_FRAME);
    let o = 0;
    for (const chunk of this.memLandmarks) {
      lm.set(chunk, o);
      o += chunk.length;
    }
    // level 0 = store uncompressed (JPEGs don't compress)
    return zipSync(
      {
        "session.json": strToU8(
          `${JSON.stringify(this.session, null, 2)}\n`,
        ),
        "frames.jsonl": strToU8(
          this.memFrames.map((f) => JSON.stringify(f)).join("\n") +
            (this.memFrames.length ? "\n" : ""),
        ),
        "landmarks.f32": lm,
        "crops.pack": this.memPack,
        "crops.index": this.memIndex,
      },
      { level: 0 },
    );
  }

  zipFilename(): string {
    return `looksy-${this.participantCode}-s${this.sessionIndex}.zip`;
  }

  async openExisting(): Promise<boolean> {
    await this.init();
    if (!this.useOpfs || !this.sessionDir || !this.landmarksHandle) return false;
    try {
      const lm = await this.landmarksHandle.getFile();
      this.frameCount_ = Math.floor(lm.size / BYTES_PER_FRAME);
      try {
        const sj = await (
          await this.sessionDir.getFileHandle("session.json")
        ).getFile();
        this.session = JSON.parse(await sj.text()) as SessionJson;
      } catch {
        this.session = null;
      }
      return this.frameCount_ > 0 || this.session != null;
    } catch {
      return false;
    }
  }

  async clear(): Promise<void> {
    this.memFrames = [];
    this.memLandmarks = [];
    this.memPack = new Uint8Array(0);
    this.memIndex = new Uint8Array(0);
    this.memPackOffset = 0;
    this.events = [];
    this.session = null;
    this.frameCount_ = 0;
    this.cropsMissingCount_ = 0;
    clearResumePointer();
    if (this.opfs && this.useOpfs) {
      try {
        await this.opfs.removeEntry(this.opfsPath, { recursive: true });
      } catch {
        /* ignore */
      }
    }
  }
}

export function unzipListing(zipBytes: Uint8Array): string[] {
  return Object.keys(unzipSync(zipBytes)).sort();
}

export function readSessionFromZip(zipBytes: Uint8Array): unknown {
  const entries = unzipSync(zipBytes);
  return JSON.parse(strFromU8(entries["session.json"]!));
}

export function readPackFromZip(zipBytes: Uint8Array): {
  pack: Uint8Array;
  index: ReturnType<typeof decodeAllIndexEntries>;
} {
  const entries = unzipSync(zipBytes);
  return {
    pack: entries["crops.pack"] ?? new Uint8Array(0),
    index: decodeAllIndexEntries(entries["crops.index"] ?? new Uint8Array(0)),
  };
}
