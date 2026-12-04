#!/usr/bin/env node
/**
 * Ensures offline MediaPipe assets exist under public/mediapipe/.
 * Copies WASM from the installed @mediapipe/tasks-vision package and, if missing,
 * downloads face_landmarker.task once (build-time only — never at app runtime).
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "node_modules", "@mediapipe", "tasks-vision");
const outDir = join(root, "public", "mediapipe");
const wasmSrc = join(pkgDir, "wasm");
const wasmDst = join(outDir, "wasm");
const modelPath = join(outDir, "face_landmarker.task");
const modelUrl =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

if (!existsSync(wasmSrc)) {
  console.error("Missing @mediapipe/tasks-vision. Run npm install first.");
  process.exit(1);
}

mkdirSync(wasmDst, { recursive: true });
cpSync(wasmSrc, wasmDst, { recursive: true });

const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
writeFileSync(join(outDir, "PACKAGE_VERSION"), `${pkg.version}\n`);

if (!existsSync(modelPath)) {
  console.log("Downloading face_landmarker.task (one-time build step)…");
  const res = await fetch(modelUrl);
  if (!res.ok) {
    console.error(`Model download failed: ${res.status} ${res.statusText}`);
    process.exit(1);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(modelPath, buf);
}

const files = [
  modelPath,
  join(wasmDst, "vision_wasm_internal.js"),
  join(wasmDst, "vision_wasm_internal.wasm"),
  join(wasmDst, "vision_wasm_nosimd_internal.js"),
  join(wasmDst, "vision_wasm_nosimd_internal.wasm"),
];

const lines = files.map((file) => {
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  const rel = file.slice(outDir.length + 1);
  return `${hash}  ${rel}`;
});
writeFileSync(join(outDir, "SHA256SUMS"), `${lines.join("\n")}\n`);
console.log("MediaPipe assets ready at public/mediapipe/");
