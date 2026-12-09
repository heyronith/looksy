/**
 * Glance-lab word / letter lists (Task 05.5).
 * Block A: 15 real words (3–6 letters) from the phrase list.
 * Block B: 10 random letters (seeded).
 */

import { PHRASES_EN } from "./phrases_en";
import { mulberry32 } from "../decoder/simulate";
import { GLANCE_LAB_LAYOUT } from "./glanceLabLayout";

export const GLANCE_LAB_WORD_COUNT = 15;
export const GLANCE_LAB_STARE_LETTER_COUNT = 10;
export const GLANCE_LAB_WORD_SEED = 0x0550_0001;

/** Extract unique 3–6 letter tokens from PHRASES_EN in first-seen order. */
export function wordsFromPhraseList(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const phrase of PHRASES_EN) {
    for (const raw of phrase.split(/\s+/)) {
      const w = raw.toLowerCase().replace(/[^a-z]/g, "");
      if (w.length < 3 || w.length > 6) continue;
      if (seen.has(w)) continue;
      seen.add(w);
      out.push(w);
    }
  }
  return out;
}

/** Fixed 15-word Block A list (seeded slice of the phrase-derived pool). */
export function glanceLabTypingWords(
  seed = GLANCE_LAB_WORD_SEED,
): string[] {
  const pool = wordsFromPhraseList();
  const rng = mulberry32(seed);
  // Stable shuffle copy, then take 15 that are 3–6 letters (already filtered).
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  const picked = copy.slice(0, GLANCE_LAB_WORD_COUNT);
  if (picked.length < GLANCE_LAB_WORD_COUNT) {
    throw new Error("phrase list lacks enough 3–6 letter words");
  }
  return picked;
}

/** 10 seeded random letters for Block B. */
export function glanceLabStareLetters(
  seed = GLANCE_LAB_WORD_SEED ^ 0xabc,
): string[] {
  const alphabet = GLANCE_LAB_LAYOUT.letterRows.flatMap((r) => [...r]);
  const rng = mulberry32(seed);
  const out: string[] = [];
  for (let i = 0; i < GLANCE_LAB_STARE_LETTER_COUNT; i += 1) {
    out.push(alphabet[Math.floor(rng() * alphabet.length)]!);
  }
  return out;
}
