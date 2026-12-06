import { describe, expect, it } from "vitest";
import {
  SWIPE_LAB_PRACTICE_COUNT,
  SWIPE_LAB_SCORED_COUNT,
  swipeLabPracticeWords,
  swipeLabScoredWords,
  swipeLabWordList,
} from "./swipeLabWords";

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const POS = new Map<string, { r: number; c: number }>();
ROWS.forEach((row, r) => {
  [...row].forEach((ch, c) => POS.set(ch, { r, c }));
});

function hasRepeatOrNeighbor(w: string): boolean {
  for (let i = 0; i < w.length - 1; i += 1) {
    if (w[i] === w[i + 1]) return true;
    const a = POS.get(w[i]!);
    const b = POS.get(w[i + 1]!);
    if (
      a &&
      b &&
      Math.abs(a.r - b.r) <= 1 &&
      Math.abs(a.c - b.c) <= 1 &&
      !(a.r === b.r && a.c === b.c)
    ) {
      return true;
    }
  }
  return false;
}

describe("swipe lab word list (05.4)", () => {
  it("has 3 practice + 40 scored, lengths 2–8, short and repeat quotas", () => {
    const all = swipeLabWordList();
    expect(swipeLabPracticeWords()).toHaveLength(SWIPE_LAB_PRACTICE_COUNT);
    expect(swipeLabScoredWords()).toHaveLength(SWIPE_LAB_SCORED_COUNT);
    expect(all).toHaveLength(SWIPE_LAB_PRACTICE_COUNT + SWIPE_LAB_SCORED_COUNT);

    const scored = swipeLabScoredWords();
    for (const w of scored) {
      expect(w.length).toBeGreaterThanOrEqual(2);
      expect(w.length).toBeLessThanOrEqual(8);
    }
    expect(scored.filter((w) => w.length <= 3).length).toBeGreaterThanOrEqual(8);
    expect(scored.filter(hasRepeatOrNeighbor).length).toBeGreaterThanOrEqual(8);

    for (const row of all) {
      expect(row.frequencyRank).toBeGreaterThan(0);
      expect(row.frequencyRank).toBeLessThanOrEqual(20_000);
    }
  });
});
