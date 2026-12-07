/**
 * Swipe lab v2 word list (Task 05.6): 3 practice + 30 scored.
 * Same length mix as swipe lab v1 (short / repeated-neighbour / mixed).
 */

export const SWIPE_LAB_V2_PRACTICE_COUNT = 3;
export const SWIPE_LAB_V2_SCORED_COUNT = 30;
export const SWIPE_LAB_V2_WORD_SEED = 0x0560_0001;

export type SwipeLabV2Word = {
  word: string;
  frequencyRank: number;
  practice: boolean;
};

const PRACTICE: ReadonlyArray<Omit<SwipeLabV2Word, "practice">> = [
  { word: "cat", frequencyRank: 3031 },
  { word: "home", frequencyRank: 229 },
  { word: "water", frequencyRank: 190 },
];

/** 30 scored: 9 short, 12 repeated/neighbour, 9 mixed — same mix shape as v1. */
const SCORED: ReadonlyArray<Omit<SwipeLabV2Word, "practice">> = [
  // short 2–3 (9)
  { word: "to", frequencyRank: 4 },
  { word: "of", frequencyRank: 2 },
  { word: "in", frequencyRank: 5 },
  { word: "it", frequencyRank: 11 },
  { word: "on", frequencyRank: 14 },
  { word: "see", frequencyRank: 73 },
  { word: "all", frequencyRank: 38 },
  { word: "too", frequencyRank: 157 },
  { word: "off", frequencyRank: 191 },
  // repeated / neighbouring (12)
  { word: "look", frequencyRank: 290 },
  { word: "book", frequencyRank: 254 },
  { word: "good", frequencyRank: 125 },
  { word: "need", frequencyRank: 176 },
  { word: "feel", frequencyRank: 516 },
  { word: "keep", frequencyRank: 490 },
  { word: "food", frequencyRank: 489 },
  { word: "door", frequencyRank: 654 },
  { word: "less", frequencyRank: 198 },
  { word: "better", frequencyRank: 305 },
  { word: "letter", frequencyRank: 708 },
  { word: "school", frequencyRank: 222 },
  // mixed (9)
  { word: "bring", frequencyRank: 812 },
  { word: "write", frequencyRank: 850 },
  { word: "plant", frequencyRank: 985 },
  { word: "share", frequencyRank: 873 },
  { word: "count", frequencyRank: 2155 },
  { word: "build", frequencyRank: 1640 },
  { word: "feed", frequencyRank: 3195 },
  { word: "fold", frequencyRank: 4998 },
  { word: "join", frequencyRank: 2298 },
];

export function swipeLabV2WordList(): SwipeLabV2Word[] {
  return [
    ...PRACTICE.map((w) => ({ ...w, practice: true })),
    ...SCORED.map((w) => ({ ...w, practice: false })),
  ];
}

/** 12 letters spanning the keyboard for the post-calib glance check. */
export const SWIPE_LAB_V2_GLANCE_CHECK_LETTERS = [
  "q",
  "p",
  "a",
  "l",
  "z",
  "m",
  "w",
  "o",
  "s",
  "k",
  "c",
  "n",
] as const;
