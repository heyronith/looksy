import { unzipSync, strFromU8 } from "fflate";
import type { SessionStore } from "../storage/sessionStore";
import { BYTES_PER_FRAME } from "../storage/landmarksBin";
import { decodeAllIndexEntries } from "../storage/cropPack";

export type ZipAssertResult = {
  ok: boolean;
  errors: string[];
  listing: string[];
  sessionJson: unknown;
  frameCount: number;
  cropCount: number;
  landmarksBytes: number;
};

export function listZipContents(zipBytes: Uint8Array): string[] {
  const entries = unzipSync(zipBytes);
  return Object.keys(entries).sort();
}

export function assertCollectorZip(
  zipBytes: Uint8Array,
  expectedFrames: number,
): ZipAssertResult {
  const errors: string[] = [];
  const entries = unzipSync(zipBytes);
  const listing = Object.keys(entries).sort();
  for (const name of [
    "session.json",
    "frames.jsonl",
    "landmarks.f32",
    "crops.pack",
    "crops.index",
  ]) {
    if (!entries[name]) errors.push(`missing ${name}`);
  }

  let sessionJson: unknown = null;
  if (entries["session.json"]) {
    sessionJson = JSON.parse(strFromU8(entries["session.json"]));
    const s = sessionJson as Record<string, unknown>;
    for (const k of [
      "schemaVersion",
      "task",
      "consentVersion",
      "participantCode",
      "sessionIndex",
      "pxPerMm",
      "medianFrameHz",
      "p10FrameHz",
      "belowTargetHz",
      "frameCount",
      "keyboard",
      "events",
    ]) {
      if (!(k in s)) errors.push(`session.json missing ${k}`);
    }
  }

  const landmarks = entries["landmarks.f32"];
  const landmarksBytes = landmarks?.byteLength ?? 0;
  const expectedLm = expectedFrames * BYTES_PER_FRAME;
  if (landmarksBytes !== expectedLm) {
    errors.push(
      `landmarks.f32 size ${landmarksBytes} != ${expectedLm} (${expectedFrames} frames)`,
    );
  }

  const indexEntries = decodeAllIndexEntries(
    entries["crops.index"] ?? new Uint8Array(0),
  );
  const expectedIndex = expectedFrames * 3;
  if (indexEntries.length !== expectedIndex) {
    errors.push(
      `crops.index records ${indexEntries.length} != ${expectedIndex}`,
    );
  }
  const cropCount = indexEntries.filter((e) => !e.missing && e.length > 0)
    .length;

  return {
    ok: errors.length === 0,
    errors,
    listing,
    sessionJson,
    frameCount: expectedFrames,
    cropCount,
    landmarksBytes,
  };
}

export async function downloadZip(store: SessionStore): Promise<{
  filename: string;
  bytes: Uint8Array;
  sizeBytes: number;
}> {
  const bytes = await store.buildZipStreaming();
  return {
    filename: store.zipFilename(),
    bytes,
    sizeBytes: bytes.byteLength,
  };
}
