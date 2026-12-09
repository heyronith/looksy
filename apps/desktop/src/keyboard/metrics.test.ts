import { describe, expect, it } from "vitest";
import {
  computeWer,
  computeWpm,
  rankOfIntended,
  tokenizeWords,
  wordEditDistance,
} from "./metrics";

describe("typing metrics", () => {
  it("computes WPM from (chars-1)/seconds*60/5", () => {
    // 21 chars over 60s → (20/60)*12 = 4 WPM
    expect(computeWpm({ finalText: "a".repeat(21), durationSec: 60 })).toBe(4);
    expect(computeWpm({ finalText: "", durationSec: 10 })).toBeNull();
  });

  it("computes word-level WER", () => {
    expect(wordEditDistance(["a", "b"], ["a", "c"])).toBe(1);
    expect(
      computeWer({ phrase: "the quick fox", finalText: "the quiet fox" }),
    ).toBeCloseTo(1 / 3);
    expect(
      computeWer({ phrase: "hello world", finalText: "hello world" }),
    ).toBe(0);
    expect(tokenizeWords("  Hello   WORLD ")).toEqual(["hello", "world"]);
  });

  it("ranks intended candidate", () => {
    expect(rankOfIntended("world", ["hello", "world", "word"])).toBe(2);
    expect(rankOfIntended("missing", ["hello", "world"])).toBeNull();
  });
});
