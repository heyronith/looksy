import { describe, expect, it } from "vitest";
import { INTERACTION } from "./interactionConstants";
import {
  CandidateReplaceMachine,
  replaceLastInsertedWord,
} from "./candidateReplace";

describe("candidate replacement", () => {
  it("replaces the last inserted word in the buffer", () => {
    expect(replaceLastInsertedWord("hello world ", "word")).toBe("hello word ");
    expect(replaceLastInsertedWord("alone ", "solo")).toBe("solo ");
  });

  it("fires after dwell on a non-top1 candidate", () => {
    const m = new CandidateReplaceMachine();
    const slots = [
      { index: 0 as const, word: "hello", x: 0, y: 0, width: 100, height: 40 },
      { index: 1 as const, word: "hallo", x: 110, y: 0, width: 100, height: 40 },
      { index: 2 as const, word: "helix", x: 220, y: 0, width: 100, height: 40 },
    ];
    let t = 0;
    let replaced: string | null = null;
    for (let i = 0; i < 20; i += 1) {
      t += 50;
      for (const e of m.step({ tMs: t, xPx: 160, yPx: 20, slots })) {
        if (e.type === "replace") replaced = e.word;
      }
      if (replaced) break;
    }
    expect(t).toBeGreaterThanOrEqual(INTERACTION.candidateReplaceDwellMs);
    expect(replaced).toBe("hallo");
  });
});
