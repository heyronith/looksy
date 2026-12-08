/**
 * crops.pack / crops.index binary layout (Task 06.0c).
 *
 * crops.pack: concatenated JPEG bytes (append-only).
 * crops.index: fixed 16-byte LE records:
 *   u32 frameIndex
 *   u8  kind   (0=eye_left, 1=eye_right, 2=face)
 *   u8  flags  (bit0 = missing)
 *   u16 pad
 *   u32 offset
 *   u32 length
 */

export const CROP_KIND = {
  eye_left: 0,
  eye_right: 1,
  face: 2,
} as const;

export type CropKindName = keyof typeof CROP_KIND;

export const INDEX_RECORD_BYTES = 16;
export const FLAG_MISSING = 1;

export type CropIndexEntry = {
  frameIndex: number;
  kind: CropKindName;
  offset: number;
  length: number;
  missing: boolean;
};

export function kindFromByte(b: number): CropKindName {
  if (b === 1) return "eye_right";
  if (b === 2) return "face";
  return "eye_left";
}

export function encodeIndexRecord(entry: CropIndexEntry): Uint8Array {
  const buf = new ArrayBuffer(INDEX_RECORD_BYTES);
  const view = new DataView(buf);
  view.setUint32(0, entry.frameIndex >>> 0, true);
  view.setUint8(4, CROP_KIND[entry.kind]);
  view.setUint8(5, entry.missing ? FLAG_MISSING : 0);
  view.setUint16(6, 0, true);
  view.setUint32(8, entry.offset >>> 0, true);
  view.setUint32(12, entry.length >>> 0, true);
  return new Uint8Array(buf);
}

export function decodeIndexRecord(
  bytes: Uint8Array,
  at = 0,
): CropIndexEntry {
  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset + at,
    INDEX_RECORD_BYTES,
  );
  const flags = view.getUint8(5);
  return {
    frameIndex: view.getUint32(0, true),
    kind: kindFromByte(view.getUint8(4)),
    missing: (flags & FLAG_MISSING) !== 0,
    offset: view.getUint32(8, true),
    length: view.getUint32(12, true),
  };
}

export function decodeAllIndexEntries(bytes: Uint8Array): CropIndexEntry[] {
  const out: CropIndexEntry[] = [];
  for (let i = 0; i + INDEX_RECORD_BYTES <= bytes.length; i += INDEX_RECORD_BYTES) {
    out.push(decodeIndexRecord(bytes, i));
  }
  return out;
}

/** Find crop entry for frame + kind (last write wins). */
export function findCropEntry(
  entries: CropIndexEntry[],
  frameIndex: number,
  kind: CropKindName,
): CropIndexEntry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.frameIndex === frameIndex && e.kind === kind) return e;
  }
  return null;
}

export function sliceCrop(
  pack: Uint8Array,
  entry: CropIndexEntry,
): Uint8Array {
  if (entry.missing || entry.length === 0) return new Uint8Array(0);
  return pack.subarray(entry.offset, entry.offset + entry.length);
}
