#!/usr/bin/env node
/**
 * Synthesize short demo GIFs for guided + 13-dot guidance review (§13.9).
 * Pure Node — no browser required.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "../docs");
mkdirSync(outDir, { recursive: true });

/** Minimal animated GIF87a writer (uncompressed RGB→palette). */
function writeGif(frames, width, height, delayCs) {
  const palette = [];
  const colorIndex = new Map();
  const quant = (r, g, b) => {
    const R = r & 0xe0;
    const G = g & 0xe0;
    const B = b & 0xe0;
    const key = (R << 16) | (G << 8) | B;
    let idx = colorIndex.get(key);
    if (idx == null) {
      if (palette.length >= 256) return 0;
      idx = palette.length;
      palette.push([R, G, B]);
      colorIndex.set(key, idx);
    }
    return idx;
  };

  const indexed = frames.map((rgba) => {
    const idx = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      idx[i] = quant(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    }
    return idx;
  });

  while (palette.length < 256) palette.push([0, 0, 0]);
  const parts = [];
  parts.push(Buffer.from("GIF89a"));
  const hdr = Buffer.alloc(7);
  hdr.writeUInt16LE(width, 0);
  hdr.writeUInt16LE(height, 2);
  hdr[4] = 0xf7; // GCT 256
  hdr[5] = 0;
  hdr[6] = 0;
  parts.push(hdr);
  const gct = Buffer.alloc(256 * 3);
  for (let i = 0; i < 256; i++) {
    gct[i * 3] = palette[i][0];
    gct[i * 3 + 1] = palette[i][1];
    gct[i * 3 + 2] = palette[i][2];
  }
  parts.push(gct);
  // Netscape loop
  parts.push(Buffer.from([0x21, 0xff, 0x0b]));
  parts.push(Buffer.from("NETSCAPE2.0"));
  parts.push(Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]));

  for (const frame of indexed) {
    const gce = Buffer.alloc(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    gce[3] = 0x00;
    gce.writeUInt16LE(delayCs, 4);
    gce[6] = 0;
    gce[7] = 0;
    parts.push(gce);
    const img = Buffer.alloc(10);
    img[0] = 0x2c;
    img.writeUInt16LE(0, 1);
    img.writeUInt16LE(0, 3);
    img.writeUInt16LE(width, 5);
    img.writeUInt16LE(height, 7);
    img[9] = 0x00;
    parts.push(img);
    // Uncompressed GIF LZW with clear codes each line — use min code size 8
    parts.push(Buffer.from([0x08]));
    const CLEAR = 256;
    const STOP = 257;
    const stream = [];
    stream.push(CLEAR);
    for (let i = 0; i < frame.length; i++) {
      stream.push(frame[i]);
      if ((i + 1) % width === 0) stream.push(CLEAR);
    }
    stream.push(STOP);
    // pack 9-bit codes
    let acc = 0;
    let bits = 0;
    const bytes = [];
    for (const code of stream) {
      acc |= code << bits;
      bits += 9;
      while (bits >= 8) {
        bytes.push(acc & 0xff);
        acc >>= 8;
        bits -= 8;
      }
    }
    if (bits > 0) bytes.push(acc & 0xff);
    for (let i = 0; i < bytes.length; i += 255) {
      const chunk = bytes.slice(i, i + 255);
      parts.push(Buffer.from([chunk.length, ...chunk]));
    }
    parts.push(Buffer.from([0x00]));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

function frameDots(t, w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = 14;
    data[i * 4 + 1] = 17;
    data[i * 4 + 2] = 22;
    data[i * 4 + 3] = 255;
  }
  const positions = [
    [0.1, 0.1],
    [0.5, 0.1],
    [0.9, 0.1],
    [0.5, 0.5],
    [0.9, 0.9],
  ];
  const idx = Math.min(positions.length - 1, Math.floor(t * positions.length));
  const local = (t * positions.length) % 1;
  const [nx, ny] = positions[idx];
  const cx = Math.floor(nx * w);
  const cy = Math.floor(ny * h);
  const r = Math.max(2, Math.floor(14 * (1 - local * 0.85)));
  for (let y = cy - r - 8; y <= cy + r + 8; y++) {
    for (let x = cx - r - 8; x <= cx + r + 8; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const d = Math.hypot(x - cx, y - cy);
      const i = (y * w + x) * 4;
      if (d <= r) {
        data[i] = 61;
        data[i + 1] = 214;
        data[i + 2] = 198;
      } else if (d < r + 6 + (1 - local) * 10) {
        data[i] = 40;
        data[i + 1] = 90;
        data[i + 2] = 90;
      }
    }
  }
  return data;
}

function frameGuided(t, w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = 14;
    data[i * 4 + 1] = 17;
    data[i * 4 + 2] = 22;
    data[i * 4 + 3] = 255;
  }
  const word = "cat";
  const letter = Math.min(2, Math.floor(t * 3));
  // prompt
  // keys row
  const keys = ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"];
  const keyW = Math.floor(w / 12);
  const keyY = Math.floor(h * 0.55);
  for (let i = 0; i < keys.length; i++) {
    const x0 = 20 + i * (keyW + 4);
    const lit = keys[i] === word[letter];
    for (let y = keyY; y < keyY + 36; y++) {
      for (let x = x0; x < x0 + keyW; x++) {
        if (x >= w || y >= h) continue;
        const p = (y * w + x) * 4;
        if (lit) {
          data[p] = 255;
          data[p + 1] = 107;
          data[p + 2] = 74;
        } else {
          data[p] = 28;
          data[p + 1] = 35;
          data[p + 2] = 48;
        }
      }
    }
  }
  // countdown ring approx as square border shrink
  const ring = 1 - ((t * 3) % 1);
  void ring;
  return data;
}

const W = 160;
const H = 100;
const dotsFrames = [];
const guidedFrames = [];
for (let i = 0; i < 12; i++) {
  dotsFrames.push(frameDots(i / 12, W, H));
  guidedFrames.push(frameGuided(i / 12, W, H));
}

writeFileSync(join(outDir, "dots.gif"), writeGif(dotsFrames, W, H, 12));
writeFileSync(join(outDir, "guided.gif"), writeGif(guidedFrames, W, H, 12));
console.log("wrote docs/dots.gif and docs/guided.gif");
