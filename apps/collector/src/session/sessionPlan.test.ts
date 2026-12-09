import { describe, expect, it } from "vitest";
import { COLLECTOR_SESSION_LISTS } from "../words/generatedLists";
import { MACKENZIE_PHRASES_10 } from "../words/phrasesMackenzie";
import {
  freeBlockPresentationOrder,
  freePracticeWords,
  freeScoredItems,
  guidedBlockPresentationOrder,
  isPhraseWord,
} from "./sessionPlan";

describe("session presentation order (06.0e)", () => {
  it("presents every free list word exactly once per session (plus all phrase words)", () => {
    for (const session of COLLECTOR_SESSION_LISTS) {
      const order = freeBlockPresentationOrder(session);
      const listWords = order.filter((w) => !isPhraseWord(w)).map((w) => w.id);
      expect(listWords).toEqual(session.free.map((w) => w.id));
      expect(new Set(listWords).size).toBe(listWords.length);

      const practice = freePracticeWords(session);
      expect(practice).toHaveLength(5);
      expect(practice.map((w) => w.id)).toEqual(
        session.free.slice(0, 5).map((w) => w.id),
      );

      const scored = freeScoredItems(session);
      expect(scored.filter((w) => !isPhraseWord(w)).map((w) => w.id)).toEqual(
        session.free.slice(5).map((w) => w.id),
      );

      const phraseCount = scored.filter(isPhraseWord).length;
      const expectedPhraseWords = MACKENZIE_PHRASES_10.flatMap((p) =>
        p
          .split(/\s+/)
          .map((w) => w.toLowerCase().replace(/[^a-z]/g, ""))
          .filter(Boolean),
      ).length;
      expect(phraseCount).toBe(expectedPhraseWords);

      if (session.session >= 4) {
        const held = order.filter(
          (w) => !isPhraseWord(w) && w.heldOut,
        );
        expect(held.length).toBeGreaterThan(0);
      }
    }
  });

  it("presents every guided list word exactly once across practice + 3 speeds", () => {
    for (const session of COLLECTOR_SESSION_LISTS) {
      const order = guidedBlockPresentationOrder(session);
      expect(order.map((w) => w.id).sort()).toEqual(
        session.guided.map((w) => w.id).sort(),
      );
      expect(new Set(order.map((w) => w.id)).size).toBe(session.guided.length);
    }
  });
});
