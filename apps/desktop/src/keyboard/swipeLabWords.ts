/**
 * Fixed seeded swipe-lab word list (Task 05.4).
 * 3 unscored practice + 40 scored; all in the top-20k lexicon pool;
 * 2–8 letters; ≥8 short (≤3); ≥8 with repeated or neighbouring letters.
 */

export const SWIPE_LAB_PRACTICE_COUNT = 3;
export const SWIPE_LAB_SCORED_COUNT = 40;
/** Lexicon candidate pool the words were drawn from. */
export const SWIPE_LAB_POOL_SIZE = 20_000;
/** Fixed seed documenting the curated order (not reshuffled at runtime). */
export const SWIPE_LAB_WORD_SEED = 0x0540_0001;

export type SwipeLabWord = {
  word: string;
  /** 1-based frequency rank in lexicon_en_v2 (count descending). */
  frequencyRank: number;
  practice: boolean;
};

const PRACTICE: ReadonlyArray<Omit<SwipeLabWord, "practice">> = [
  { word: "cat", frequencyRank: 3031 },
  { word: "home", frequencyRank: 229 },
  { word: "water", frequencyRank: 190 },
];

const SCORED: ReadonlyArray<Omit<SwipeLabWord, "practice">> = [
  // short 2–3 (12)
  { word: "to", frequencyRank: 4 },
  { word: "of", frequencyRank: 2 },
  { word: "in", frequencyRank: 5 },
  { word: "it", frequencyRank: 11 },
  { word: "on", frequencyRank: 14 },
  { word: "be", frequencyRank: 16 },
  { word: "we", frequencyRank: 35 },
  { word: "see", frequencyRank: 73 },
  { word: "add", frequencyRank: 1024 },
  { word: "all", frequencyRank: 38 },
  { word: "too", frequencyRank: 157 },
  { word: "off", frequencyRank: 191 },
  // repeated / neighbouring letters
  { word: "look", frequencyRank: 290 },
  { word: "book", frequencyRank: 254 },
  { word: "good", frequencyRank: 125 },
  { word: "need", frequencyRank: 176 },
  { word: "feel", frequencyRank: 516 },
  { word: "keep", frequencyRank: 490 },
  { word: "tree", frequencyRank: 1239 },
  { word: "food", frequencyRank: 489 },
  { word: "door", frequencyRank: 654 },
  { word: "moon", frequencyRank: 2707 },
  { word: "less", frequencyRank: 198 },
  { word: "pass", frequencyRank: 1379 },
  { word: "better", frequencyRank: 305 },
  { word: "letter", frequencyRank: 708 },
  { word: "happy", frequencyRank: 1525 },
  { word: "school", frequencyRank: 222 },
  // mixed frequency
  { word: "bring", frequencyRank: 812 },
  { word: "write", frequencyRank: 850 },
  { word: "plant", frequencyRank: 985 },
  { word: "catch", frequencyRank: 2934 },
  { word: "share", frequencyRank: 873 },
  { word: "count", frequencyRank: 2155 },
  { word: "paint", frequencyRank: 3677 },
  { word: "build", frequencyRank: 1640 },
  { word: "feed", frequencyRank: 3195 },
  { word: "fold", frequencyRank: 4998 },
  { word: "hang", frequencyRank: 5254 },
  { word: "join", frequencyRank: 2298 },
];

export function swipeLabWordList(): SwipeLabWord[] {
  return [
    ...PRACTICE.map((w) => ({ ...w, practice: true })),
    ...SCORED.map((w) => ({ ...w, practice: false })),
  ];
}

export function swipeLabPracticeWords(): string[] {
  return PRACTICE.map((w) => w.word);
}

export function swipeLabScoredWords(): string[] {
  return SCORED.map((w) => w.word);
}
