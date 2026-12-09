#!/usr/bin/env node
/**
 * Build six ~150-word session lists from lexicon_en_v2.tsv covering
 * 26 letters + top-200 bigrams, ~20% cross-session repeats, held-out 40
 * for free blocks of sessions 4–6.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const lexPath = join(root, "ml/data/lexicon_en_v2.tsv");
const outPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../src/words/generatedLists.ts",
);

const lines = readFileSync(lexPath, "utf8").trim().split("\n");
const entries = lines.map((line) => {
  const [word, countStr] = line.split("\t");
  return { word, count: Number(countStr) || 0 };
});
entries.sort((a, b) => b.count - a.count);

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
function bigrams(w) {
  const out = [];
  for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  return out;
}

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const topPool = entries.filter((e) => e.word.length >= 3 && e.word.length <= 8);
const bigramFreq = new Map();
for (const e of topPool.slice(0, 20000)) {
  for (const b of bigrams(e.word)) {
    bigramFreq.set(b, (bigramFreq.get(b) || 0) + e.count);
  }
}
const top200Bigrams = [...bigramFreq.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 200)
  .map(([b]) => b);

const heldOut = topPool
  .filter((e) => e.word.length >= 4 && e.word.length <= 6)
  .slice(8000, 8040)
  .map((e) => e.word);
const heldOutSet = new Set(heldOut);

const sharedAnchors = topPool
  .filter((e) => !heldOutSet.has(e.word))
  .slice(100, 130)
  .map((e) => e.word);

const remaining = topPool
  .filter((e) => !heldOutSet.has(e.word) && !sharedAnchors.includes(e.word))
  .slice(0, 6000);
const pools = [[], [], [], [], [], []];
remaining.forEach((e, i) => {
  pools[i % 6].push(e.word);
});

function fillCover(baseWords, pool, targetN, seed) {
  const rng = mulberry32(seed);
  const picked = [...baseWords];
  const used = new Set(picked);
  const needLetters = new Set(LETTERS);
  const needBigrams = new Set(top200Bigrams);
  for (const w of picked) {
    for (const c of w) needLetters.delete(c);
    for (const b of bigrams(w)) needBigrams.delete(b);
  }
  const candidates = [...pool];
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  for (const w of candidates) {
    if (picked.length >= targetN) break;
    if (used.has(w)) continue;
    let score = 0;
    for (const c of w) if (needLetters.has(c)) score += 5;
    for (const b of bigrams(w)) if (needBigrams.has(b)) score += 2;
    if (score === 0 && needLetters.size === 0 && needBigrams.size < 20) {
      picked.push(w);
      used.add(w);
      continue;
    }
    if (score > 0) {
      picked.push(w);
      used.add(w);
      for (const c of w) needLetters.delete(c);
      for (const b of bigrams(w)) needBigrams.delete(b);
    }
  }
  for (const w of candidates) {
    if (picked.length >= targetN) break;
    if (!used.has(w)) {
      picked.push(w);
      used.add(w);
    }
  }
  return picked.slice(0, targetN);
}

const sessions = [];
for (let s = 0; s < 6; s++) {
  sessions.push(fillCover(sharedAnchors, pools[s], 150, 2000 + s * 17));
}

const allWords = sessions.flat();
const letterOk = [...LETTERS].every((c) => allWords.some((w) => w.includes(c)));
if (!letterOk) {
  console.error("letter coverage failed");
  process.exit(1);
}
const bgSet = new Set();
for (const w of allWords) for (const b of bigrams(w)) bgSet.add(b);
const bg = top200Bigrams.filter((b) => bgSet.has(b)).length;
console.log(`bigram coverage ${bg}/200`);

let sharedCount = 0;
let total = 0;
for (let s = 1; s < 6; s++) {
  for (const w of sessions[s]) {
    total += 1;
    if (sharedAnchors.includes(w)) sharedCount += 1;
  }
}
console.log(
  `intentional shared-anchor rate ~${((sharedCount / total) * 100).toFixed(1)}% (${sharedAnchors.length} anchors)`,
);

const tagged = sessions.map((words, si) => {
  const session = si + 1;
  const counts = new Map();
  const guided = words.slice(0, 70).map((word) => {
    const n = (counts.get(word) || 0) + 1;
    counts.set(word, n);
    return { id: `s${session}-g-${word}-${n}`, word, block: "guided", session, repeat: n };
  });
  let freeWords = words.slice(70);
  if (session >= 4) {
    freeWords = [
      ...freeWords.slice(0, Math.max(0, freeWords.length - 20)),
      ...heldOut.slice((session - 4) * 10, (session - 4) * 10 + 20),
    ];
  }
  const free = freeWords.map((word) => {
    const n = (counts.get(word) || 0) + 1;
    counts.set(word, n);
    return {
      id: `s${session}-f-${word}-${n}`,
      word,
      block: "free",
      session,
      repeat: n,
      heldOut: heldOutSet.has(word),
    };
  });
  return { session, guided, free };
});

const src = `/* Auto-generated by scripts/buildSessionLists.mjs — do not edit. */
export type CollectorWordTag = {
  id: string;
  word: string;
  block: "guided" | "free";
  session: number;
  repeat: number;
  heldOut?: boolean;
};

export type CollectorSessionList = {
  session: number;
  guided: CollectorWordTag[];
  free: CollectorWordTag[];
};

export const SHARED_ANCHOR_WORDS: readonly string[] = ${JSON.stringify(sharedAnchors)};

export const HELD_OUT_WORDS: readonly string[] = ${JSON.stringify(heldOut)};

export const COLLECTOR_SESSION_LISTS: readonly CollectorSessionList[] = ${JSON.stringify(tagged, null, 2)};
`;

writeFileSync(outPath, src);
console.log("wrote", outPath);
