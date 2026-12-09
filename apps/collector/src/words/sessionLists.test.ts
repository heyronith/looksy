import { describe, expect, it } from "vitest";
import {
  COLLECTOR_SESSION_LISTS,
  HELD_OUT_WORDS,
  SHARED_ANCHOR_WORDS,
} from "./generatedLists";

describe("collector word lists (06.0)", () => {
  it("has six sessions of about 150 words covering letters and held-out", () => {
    expect(COLLECTOR_SESSION_LISTS).toHaveLength(6);
    const letters = new Set<string>();
    for (const s of COLLECTOR_SESSION_LISTS) {
      const n = s.guided.length + s.free.length;
      expect(n).toBeGreaterThanOrEqual(140);
      expect(n).toBeLessThanOrEqual(160);
      for (const w of [...s.guided, ...s.free]) {
        expect(w.session).toBe(s.session);
        expect(w.id).toContain(`s${s.session}`);
        for (const c of w.word) letters.add(c);
      }
    }
    expect([...letters].sort().join("")).toBe("abcdefghijklmnopqrstuvwxyz");
    expect(HELD_OUT_WORDS).toHaveLength(40);
    expect(SHARED_ANCHOR_WORDS).toHaveLength(30);

    for (const s of COLLECTOR_SESSION_LISTS.filter((x) => x.session >= 4)) {
      const held = s.free.filter((w) => w.heldOut);
      expect(held.length).toBeGreaterThan(0);
    }
    for (const s of COLLECTOR_SESSION_LISTS.filter((x) => x.session <= 3)) {
      expect(s.free.some((w) => w.heldOut)).toBe(false);
    }
  });
});
