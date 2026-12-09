#!/usr/bin/env node
/**
 * Extract crop N from a Looksy collector ZIP or bare crops.pack+crops.index.
 *
 * Usage:
 *   node scripts/readPack.mjs <zip|pack> <frameIndex> [kind] [out.jpg]
 *   kind: eye_left | eye_right | face  (default eye_left)
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { inflateSync, unzipSync, strFromU8 } from "fflate";

const INDEX_RECORD_BYTES = 16;
const KIND = { eye_left: 0, eye_right: 1, face: 2 };
const KIND_NAME = ["eye_left", "eye_right", "face"];

function decodeIndex(bytes) {
  const out = [];
  for (let i = 0; i + INDEX_RECORD_BYTES <= bytes.length; i += INDEX_RECORD_BYTES) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + i, INDEX_RECORD_BYTES);
    const kindByte = view.getUint8(4);
    out.push({
      frameIndex: view.getUint32(0, true),
      kind: KIND_NAME[kindByte] ?? "eye_left",
      missing: (view.getUint8(5) & 1) !== 0,
      offset: view.getUint32(8, true),
      length: view.getUint32(12, true),
    });
  }
  return out;
}

function loadPackAndIndex(path) {
  const raw = new Uint8Array(readFileSync(path));
  // ZIP?
  if (raw[0] === 0x50 && raw[1] === 0x4b) {
    const entries = unzipSync(raw);
    const pack = entries["crops.pack"];
    const index = entries["crops.index"];
    if (!pack || !index) {
      throw new Error("ZIP missing crops.pack or crops.index");
    }
    return { pack, index, from: "zip" };
  }
  // Bare pack — look for sibling crops.index
  const dir = dirname(path);
  const indexPath = join(dir, "crops.index");
  if (!existsSync(indexPath)) {
    throw new Error(`No crops.index next to ${path}`);
  }
  return {
    pack: raw,
    index: new Uint8Array(readFileSync(indexPath)),
    from: "pack",
  };
}

function main() {
  const [, , src, frameStr, kindArg = "eye_left", outArg] = process.argv;
  if (!src || frameStr == null) {
    console.error(
      "Usage: node scripts/readPack.mjs <zip|crops.pack> <frameIndex> [kind] [out.jpg]",
    );
    process.exit(1);
  }
  const frameIndex = Number(frameStr);
  if (!Number.isFinite(frameIndex) || frameIndex < 0) {
    console.error("frameIndex must be a non-negative integer");
    process.exit(1);
  }
  const kind = kindArg in KIND ? kindArg : "eye_left";
  const { pack, index } = loadPackAndIndex(src);
  const entries = decodeIndex(index);
  let hit = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].frameIndex === frameIndex && entries[i].kind === kind) {
      hit = entries[i];
      break;
    }
  }
  if (!hit) {
    console.error(`No entry for frame ${frameIndex} kind ${kind}`);
    process.exit(2);
  }
  if (hit.missing || hit.length === 0) {
    console.error(`Crop missing for frame ${frameIndex} kind ${kind}`);
    process.exit(3);
  }
  const slice = pack.subarray(hit.offset, hit.offset + hit.length);
  const out =
    outArg ??
    `crop-f${String(frameIndex).padStart(6, "0")}-${kind}.jpg`;
  writeFileSync(out, slice);
  console.log(
    JSON.stringify(
      {
        out,
        frameIndex,
        kind,
        offset: hit.offset,
        length: hit.length,
        source: basename(src),
      },
      null,
      2,
    ),
  );
  void inflateSync;
  void strFromU8;
}

main();
