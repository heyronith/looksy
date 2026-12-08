/**
 * Stream session artifacts to memory (CI) or OPFS (browser).
 */

import { zipSync, strToU8 } from "fflate";
import type { CropTransform } from "../capture/cropExport";
import {
  BYTES_PER_FRAME,
  concatLandmarkFrames,
  packLandmarksFrame,
} from "./landmarksBin";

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
  belowTargetHz: boolean;
  targetHz: 27;
  frameCount: number;
  keyboard: unknown;
  wordsMeta: unknown;
  phrasesLicense: unknown;
};

const NEXT_SESSION_PREFIX = "looksy.collector.nextSession.";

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
  const next = Math.min(6, Math.max(1, session));
  localStorage.setItem(nextSessionKey(code), String(next));
}

export class SessionStore {
  readonly participantCode: string;
  readonly sessionIndex: number;
  private frames: FrameJsonlRow[] = [];
  private landmarkChunks: Float32Array[] = [];
  private crops = new Map<string, Uint8Array>();
  private session: SessionJson | null = null;

  constructor(participantCode: string, sessionIndex: number) {
    this.participantCode = participantCode;
    this.sessionIndex = sessionIndex;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  appendFrame(row: FrameJsonlRow, landmarks: Array<{ x: number; y: number; z?: number }>): void {
    this.frames.push(row);
    this.landmarkChunks.push(packLandmarksFrame(landmarks));
  }

  putCrop(path: string, bytes: Uint8Array): void {
    this.crops.set(path, bytes);
  }

  setSession(meta: SessionJson): void {
    this.session = meta;
  }

  getSession(): SessionJson | null {
    return this.session;
  }

  getFrames(): readonly FrameJsonlRow[] {
    return this.frames;
  }

  landmarksByteLength(): number {
    return this.landmarkChunks.length * BYTES_PER_FRAME;
  }

  buildZip(): Uint8Array {
    if (!this.session) throw new Error("session.json missing");
    const files: Record<string, Uint8Array> = {
      "session.json": strToU8(`${JSON.stringify(this.session, null, 2)}\n`),
      "frames.jsonl": strToU8(
        this.frames.map((f) => JSON.stringify(f)).join("\n") +
          (this.frames.length ? "\n" : ""),
      ),
      "landmarks.f32": new Uint8Array(
        concatLandmarkFrames(this.landmarkChunks).buffer,
      ),
    };
    for (const [path, bytes] of this.crops) {
      files[`crops/${path}`] = bytes;
    }
    return zipSync(files, { level: 1 });
  }

  zipFilename(): string {
    return `looksy-${this.participantCode}-s${this.sessionIndex}.zip`;
  }

  clear(): void {
    this.frames = [];
    this.landmarkChunks = [];
    this.crops.clear();
    this.session = null;
  }
}
