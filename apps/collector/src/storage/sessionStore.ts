/**
 * Stream session artifacts to OPFS (browser) or memory (CI).
 * Crops/landmarks never accumulate in RAM beyond the current frame.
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

export type FrameJsonlRow = {
  frameIndex: number;
  tPerfMs: number;
  mediaTime: number | null;
  captureTime: number | null;
  expectedDisplayTime: number | null;
  dropped: boolean;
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
};

export type SessionEvent = {
  tPerfMs: number;
  type:
    | "pause"
    | "resume"
    | "phase"
    | "rest"
    | "face_lost"
    | "distance_drift"
    | "backpressure";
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
  maxQueueDepth?: number;
  backpressureEvents?: number;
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
  private session: SessionJson | null = null;
  private events: SessionEvent[] = [];
  private intervalMs: number[] = [];
  private lastT: number | null = null;
  private peakHeap = 0;

  /** Memory fallback for CI / Node. */
  private memFrames: FrameJsonlRow[] = [];
  private memLandmarks: Uint8Array[] = [];
  private memCrops = new Map<string, Uint8Array>();
  private memEvents: SessionEvent[] = [];

  private opfs: DirHandle | null = null;
  private sessionDir: DirHandle | null = null;
  private cropsDir: DirHandle | null = null;
  private landmarksHandle: FileSystemFileHandle | null = null;
  private framesHandle: FileSystemFileHandle | null = null;
  private useOpfs = false;

  constructor(participantCode: string, sessionIndex: number) {
    this.participantCode = participantCode;
    this.sessionIndex = sessionIndex;
    this.opfsPath = `looksy-${participantCode}-s${sessionIndex}`;
  }

  get frameCount(): number {
    return this.frameCount_;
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
    this.cropsDir = await this.sessionDir.getDirectoryHandle("crops", {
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

  private sampleHeap(): void {
    const perf = performance as Performance & {
      memory?: { usedJSHeapSize: number };
    };
    const used = perf.memory?.usedJSHeapSize;
    if (used != null && used > this.peakHeap) this.peakHeap = used;
  }

  pushEvent(ev: SessionEvent): void {
    this.events.push(ev);
    this.memEvents.push(ev);
  }

  getEvents(): readonly SessionEvent[] {
    return this.events;
  }

  /**
   * Append one completed frame. Crops written to OPFS immediately;
   * landmarks appended as binary; jsonl line appended. No crop buffers retained.
   */
  async appendFrame(
    row: FrameJsonlRow,
    landmarks: Array<{ x: number; y: number; z?: number }>,
    crops: { eyeLeft: Uint8Array; eyeRight: Uint8Array; face: Uint8Array },
  ): Promise<void> {
    this.sampleHeap();
    if (this.lastT != null) {
      const dt = row.tPerfMs - this.lastT;
      if (dt > 0 && dt < 500) this.intervalMs.push(dt);
    }
    this.lastT = row.tPerfMs;

    const packed = packLandmarksFrame(landmarks);
    const packedBytes = new Uint8Array(
      packed.buffer,
      packed.byteOffset,
      packed.byteLength,
    );

    if (this.useOpfs && this.cropsDir && this.landmarksHandle && this.framesHandle) {
      await Promise.all([
        this.writeCrop(row.eyeLeftPath, crops.eyeLeft),
        this.writeCrop(row.eyeRightPath, crops.eyeRight),
        this.writeCrop(row.facePath, crops.face),
      ]);
      {
        const w = await this.landmarksHandle.createWritable({
          keepExistingData: true,
        });
        const offset = this.frameCount_ * BYTES_PER_FRAME;
        await w.seek(offset);
        await w.write(
          packedBytes.buffer.slice(
            packedBytes.byteOffset,
            packedBytes.byteOffset + packedBytes.byteLength,
          ) as ArrayBuffer,
        );
        await w.close();
      }
      {
        const w = await this.framesHandle.createWritable({
          keepExistingData: true,
        });
        const file = await this.framesHandle.getFile();
        await w.seek(file.size);
        await w.write(strToU8(`${JSON.stringify(row)}\n`));
        await w.close();
      }
    } else {
      this.memFrames.push(row);
      this.memLandmarks.push(packedBytes.slice());
      this.memCrops.set(row.eyeLeftPath, crops.eyeLeft.slice());
      this.memCrops.set(row.eyeRightPath, crops.eyeRight.slice());
      this.memCrops.set(row.facePath, crops.face.slice());
    }
    this.frameCount_ += 1;
  }

  /** Sync helper for tests / dry-run that already have crops stored separately. */
  appendFrameSync(
    row: FrameJsonlRow,
    landmarks: Array<{ x: number; y: number; z?: number }>,
  ): void {
    this.sampleHeap();
    if (this.lastT != null) {
      const dt = row.tPerfMs - this.lastT;
      if (dt > 0 && dt < 500) this.intervalMs.push(dt);
    }
    this.lastT = row.tPerfMs;
    const packed = packLandmarksFrame(landmarks);
    this.memFrames.push(row);
    this.memLandmarks.push(
      new Uint8Array(packed.buffer, packed.byteOffset, packed.byteLength).slice(),
    );
    this.frameCount_ += 1;
  }

  putCrop(path: string, bytes: Uint8Array): void {
    this.memCrops.set(path, bytes);
  }

  private async writeCrop(name: string, bytes: Uint8Array): Promise<void> {
    const fh = await this.cropsDir!.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
    );
    await w.close();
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

  /** Streaming ZIP from OPFS (or memory). */
  async buildZipStreaming(): Promise<Uint8Array> {
    if (!this.session) throw new Error("session.json missing");
    this.session.peakJsHeapBytes = this.peakHeap || null;
    this.session.events = [...this.events];
    const rates = this.rateStats();
    this.session.medianFrameIntervalMs = rates.medianFrameIntervalMs;
    this.session.medianFrameHz = rates.medianFrameHz;
    this.session.p10FrameHz = rates.p10FrameHz;
    this.session.belowTargetHz =
      rates.medianFrameHz != null ? rates.medianFrameHz < 27 : false;
    this.session.frameCount = this.frameCount_;

    if (!this.useOpfs || !this.sessionDir) {
      return this.buildZipMemory();
    }

    // Write session.json + events.jsonl to OPFS first.
    {
      const fh = await this.sessionDir.getFileHandle("session.json", {
        create: true,
      });
      const w = await fh.createWritable();
      await w.write(strToU8(`${JSON.stringify(this.session, null, 2)}\n`));
      await w.close();
    }
    {
      const fh = await this.sessionDir.getFileHandle("events.jsonl", {
        create: true,
      });
      const w = await fh.createWritable();
      await w.write(
        strToU8(this.events.map((e) => JSON.stringify(e)).join("\n") + "\n"),
      );
      await w.close();
    }

    const chunks: Uint8Array[] = [];
    await new Promise<void>((resolve, reject) => {
      const zip = new Zip((err, data, final) => {
        if (err) {
          reject(err);
          return;
        }
        if (data?.length) chunks.push(data.slice());
        if (final) resolve();
      });

      const addFile = async (name: string, bytes: Uint8Array) => {
        const f = new ZipPassThrough(name);
        zip.add(f);
        f.push(bytes, true);
      };

      void (async () => {
        try {
          const sessionFile = await (
            await this.sessionDir!.getFileHandle("session.json")
          ).getFile();
          await addFile(
            "session.json",
            new Uint8Array(await sessionFile.arrayBuffer()),
          );

          const framesFile = await (
            await this.sessionDir!.getFileHandle("frames.jsonl")
          ).getFile();
          await addFile(
            "frames.jsonl",
            new Uint8Array(await framesFile.arrayBuffer()),
          );

          const lmFile = await (
            await this.sessionDir!.getFileHandle("landmarks.f32")
          ).getFile();
          await addFile(
            "landmarks.f32",
            new Uint8Array(await lmFile.arrayBuffer()),
          );

          try {
            const evFile = await (
              await this.sessionDir!.getFileHandle("events.jsonl")
            ).getFile();
            await addFile(
              "events.jsonl",
              new Uint8Array(await evFile.arrayBuffer()),
            );
          } catch {
            /* optional */
          }

          const crops = await this.sessionDir!.getDirectoryHandle("crops");
          // FileSystemDirectoryHandle.values() is the portable iterator.
          const iter = (
            crops as FileSystemDirectoryHandle & {
              values: () => AsyncIterable<FileSystemHandle>;
            }
          ).values();
          for await (const handle of iter) {
            if (handle.kind !== "file") continue;
            const file = await (handle as FileSystemFileHandle).getFile();
            await addFile(
              `crops/${handle.name}`,
              new Uint8Array(await file.arrayBuffer()),
            );
          }
          zip.end();
        } catch (e) {
          reject(e);
        }
      })();
    });

    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }

  buildZip(): Uint8Array {
    return this.buildZipMemory();
  }

  private buildZipMemory(): Uint8Array {
    if (!this.session) throw new Error("session.json missing");
    const rates = this.rateStats();
    this.session.peakJsHeapBytes = this.peakHeap || null;
    this.session.events = [...this.events];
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
    const files: Record<string, Uint8Array> = {
      "session.json": strToU8(`${JSON.stringify(this.session, null, 2)}\n`),
      "frames.jsonl": strToU8(
        this.memFrames.map((f) => JSON.stringify(f)).join("\n") +
          (this.memFrames.length ? "\n" : ""),
      ),
      "landmarks.f32": lm,
      "events.jsonl": strToU8(
        this.events.map((e) => JSON.stringify(e)).join("\n") + "\n",
      ),
    };
    for (const [path, bytes] of this.memCrops) {
      files[`crops/${path}`] = bytes;
    }
    return zipSync(files, { level: 1 });
  }

  zipFilename(): string {
    return `looksy-${this.participantCode}-s${this.sessionIndex}.zip`;
  }

  /** Reload OPFS session for resume / download-partial after tab close. */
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
    this.memCrops.clear();
    this.events = [];
    this.memEvents = [];
    this.session = null;
    this.frameCount_ = 0;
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
