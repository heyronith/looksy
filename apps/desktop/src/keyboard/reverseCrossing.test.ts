import { describe, expect, it } from "vitest";
import { computeKeyboardGeometryPx } from "./keyboardLayout";
import { INTERACTION } from "./interactionConstants";
import { ReverseCrossingMachine } from "./reverseCrossing";

function geo() {
  return computeKeyboardGeometryPx(1000, 800);
}

function sample(
  tMs: number,
  xPx: number,
  yPx: number,
  facePresent = true,
) {
  return { tMs, xPx, yPx, xDeg: 0, yDeg: 0, facePresent };
}

describe("ReverseCrossingMachine", () => {
  it("starts a word via reverse crossing", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "h")!;
    const m = new ReverseCrossingMachine();
    const events: string[] = [];
    let t = 0;
    // Dwell on key
    for (let i = 0; i < 10; i += 1) {
      t += 30;
      for (const e of m.step(g, sample(t, key.cx, key.cy))) {
        events.push(e.type);
      }
    }
    expect(events).toContain("pad_shown");
    const pad = m.getSnapshot().pad!;
    // Enter pad
    t += 20;
    for (const e of m.step(g, sample(t, pad.cx, pad.cy))) {
      events.push(e.type);
    }
    // Return to same key
    t += 50;
    for (const e of m.step(g, sample(t, key.cx, key.cy))) {
      events.push(e.type);
    }
    expect(events).toContain("word_start");
    expect(m.getSnapshot().wordInProgress).toBe(true);
  });

  it("ends a word via reverse crossing and returns a trace", () => {
    const g = geo();
    const start = g.letters.find((k) => k.id === "t")!;
    const end = g.letters.find((k) => k.id === "e")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    const dwellAndCross = (key: typeof start) => {
      for (let i = 0; i < 12; i += 1) {
        t += 30;
        m.step(g, sample(t, key.cx, key.cy));
      }
      const pad = m.getSnapshot().pad!;
      t += 20;
      m.step(g, sample(t, pad.cx, pad.cy));
      t += 40;
      return m.step(g, sample(t, key.cx, key.cy));
    };
    expect(dwellAndCross(start).some((e) => e.type === "word_start")).toBe(
      true,
    );
    // Swipe samples
    for (let i = 0; i < 5; i += 1) {
      t += 33;
      m.step(g, sample(t, start.cx + i * 10, start.cy));
    }
    const endEvents = dwellAndCross(end);
    const endEv = endEvents.find((e) => e.type === "word_end");
    expect(endEv).toBeDefined();
    if (endEv?.type === "word_end") {
      expect(endEv.trace.length).toBeGreaterThan(0);
      expect(endEv.keyId).toBe("e");
    }
    expect(m.getSnapshot().wordInProgress).toBe(false);
  });

  it("does not trigger when leaving the pad toward a different key", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "f")!;
    const other = g.letters.find((k) => k.id === "g")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      m.step(g, sample(t, key.cx, key.cy));
    }
    const pad = m.getSnapshot().pad!;
    t += 20;
    m.step(g, sample(t, pad.cx, pad.cy));
    t += 30;
    const events = m.step(g, sample(t, other.cx, other.cy));
    expect(events.some((e) => e.type === "word_start")).toBe(false);
    expect(events.some((e) => e.type === "pad_hidden")).toBe(true);
    expect(m.getSnapshot().wordInProgress).toBe(false);
  });

  it("cancels on reverse-crossing timeout without starting", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "a")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      m.step(g, sample(t, key.cx, key.cy));
    }
    const pad = m.getSnapshot().pad!;
    t += 20;
    m.step(g, sample(t, pad.cx, pad.cy));
    t += INTERACTION.reverseCrossingWindowMs + 50;
    const events = m.step(g, sample(t, pad.cx, pad.cy));
    expect(events.some((e) => e.type === "word_start")).toBe(false);
    expect(m.getSnapshot().pad).toBeNull();
  });

  it("word_end trace excludes every sample from pad entry onward", () => {
    const g = geo();
    const start = g.letters.find((k) => k.id === "t")!;
    const end = g.letters.find((k) => k.id === "e")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    const dwellAndCross = (key: typeof start) => {
      for (let i = 0; i < 12; i += 1) {
        t += 30;
        m.step(g, sample(t, key.cx, key.cy));
      }
      const pad = m.getSnapshot().pad!;
      t += 20;
      m.step(g, sample(t, pad.cx, pad.cy));
      const padEntryT = t;
      t += 40;
      const evs = m.step(g, sample(t, key.cx, key.cy));
      return { evs, padEntryT, pad };
    };
    expect(dwellAndCross(start).evs.some((e) => e.type === "word_start")).toBe(
      true,
    );
    const swipeMarkers: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      t += 33;
      swipeMarkers.push(t);
      m.step(g, sample(t, start.cx + i * 10, start.cy));
    }
    // Dwell on end key (still recorded), then enter pad, then return.
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      m.step(g, sample(t, end.cx, end.cy));
    }
    const pad = m.getSnapshot().pad!;
    const lastBeforePad = t;
    t += 20;
    const padEntryT = t;
    m.step(g, sample(t, pad.cx, pad.cy));
    t += 15;
    m.step(g, sample(t, pad.cx, pad.cy)); // still on pad
    t += 40;
    const returnT = t;
    const endEvents = m.step(g, sample(t, end.cx, end.cy));
    const endEv = endEvents.find((e) => e.type === "word_end");
    expect(endEv).toBeDefined();
    if (endEv?.type === "word_end") {
      const times = endEv.trace.map((s) => s.tMs);
      expect(times.every((x) => x <= lastBeforePad)).toBe(true);
      expect(times).not.toContain(padEntryT);
      expect(times).not.toContain(returnT);
      expect(Math.max(...times)).toBe(lastBeforePad);
      for (const marker of swipeMarkers) {
        expect(times).toContain(marker);
      }
    }
  });

  it("cancels swipe on face-loss beyond threshold", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "s")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      m.step(g, sample(t, key.cx, key.cy));
    }
    const pad = m.getSnapshot().pad!;
    t += 20;
    m.step(g, sample(t, pad.cx, pad.cy));
    t += 40;
    m.step(g, sample(t, key.cx, key.cy));
    expect(m.getSnapshot().wordInProgress).toBe(true);
    t += 100;
    m.step(g, sample(t, key.cx, key.cy, false));
    t += INTERACTION.faceLostCancelMs + 10;
    const events = m.step(g, sample(t, key.cx, key.cy, false));
    expect(events.some((e) => e.type === "word_cancel")).toBe(true);
    expect(m.getSnapshot().wordInProgress).toBe(false);
  });
});
