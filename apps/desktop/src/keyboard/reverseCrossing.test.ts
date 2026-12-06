import { describe, expect, it } from "vitest";
import {
  KEYBOARD_LAYOUT,
  actionPadInStrip,
  computeKeyboardGeometryPx,
  rectsOverlap,
} from "./keyboardLayout";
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

function dwellAndCross(
  m: ReverseCrossingMachine,
  g: ReturnType<typeof geo>,
  key: { id: string; cx: number; cy: number },
  t0: number,
  returnDelayMs = 400,
): { t: number; events: ReturnType<ReverseCrossingMachine["step"]> } {
  let t = t0;
  for (let i = 0; i < 12; i += 1) {
    t += 30;
    m.step(g, sample(t, key.cx, key.cy));
  }
  const pad = m.getSnapshot().pad!;
  expect(pad).not.toBeNull();
  t += 20;
  m.step(g, sample(t, pad.cx, pad.cy));
  t += returnDelayMs;
  const events = m.step(g, sample(t, key.cx, key.cy));
  return { t, events };
}

describe("ReverseCrossingMachine", () => {
  it("starts a word via reverse crossing", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "h")!;
    const m = new ReverseCrossingMachine();
    const { events } = dwellAndCross(m, g, key, 0);
    expect(events.some((e) => e.type === "word_start")).toBe(true);
    expect(m.getSnapshot().wordInProgress).toBe(true);
    const padShown = m.getSnapshot().pad;
    // Pad was cleared after start; verify placement helper puts pad in strip.
    const preview = actionPadInStrip(key, g);
    expect(preview.y).toBe(g.actionStrip.y);
    expect(preview.height).toBe(g.actionStrip.height);
    expect(Math.abs(preview.cx - key.cx)).toBeLessThan(1);
    expect(padShown).toBeNull();
  });

  it("ends a word via reverse crossing and returns a trace", () => {
    const g = geo();
    const start = g.letters.find((k) => k.id === "t")!;
    const end = g.letters.find((k) => k.id === "e")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    expect(dwellAndCross(m, g, start, t).events.some((e) => e.type === "word_start")).toBe(
      true,
    );
    t = 500;
    for (let i = 0; i < 5; i += 1) {
      t += 33;
      m.step(g, sample(t, start.cx + i * 10, start.cy));
    }
    const { events: endEvents } = dwellAndCross(m, g, end, t);
    const endEv = endEvents.find((e) => e.type === "word_end");
    expect(endEv).toBeDefined();
    if (endEv?.type === "word_end") {
      expect(endEv.trace.length).toBeGreaterThan(0);
      expect(endEv.keyId).toBe("e");
    }
    expect(m.getSnapshot().wordInProgress).toBe(false);
  });

  it("needed swipe D→E→D with dwell ≥ 250 ms on D does not end the word", () => {
    const g = geo();
    const a = g.letters.find((k) => k.id === "a")!;
    const d = g.letters.find((k) => k.id === "d")!;
    const e = g.letters.find((k) => k.id === "e")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, a, 0).t;
    expect(m.getSnapshot().wordInProgress).toBe(true);

    // Path D → E → D (needed revisit) with long dwell on D.
    for (const key of [d, e, d]) {
      for (let i = 0; i < 3; i += 1) {
        t += 30;
        m.step(g, sample(t, key.cx, key.cy));
      }
    }
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      const evs = m.step(g, sample(t, d.cx, d.cy));
      expect(evs.some((e) => e.type === "word_end")).toBe(false);
    }
    expect(m.getSnapshot().phase).toBe("pad_visible");
    expect(m.getSnapshot().wordInProgress).toBe(true);
    expect(m.getSnapshot().pad).not.toBeNull();
  });

  it("start and end gestures from each row work within 1,500 ms", () => {
    const g = geo();
    expect(INTERACTION.reverseCrossingWindowMs).toBe(1_500);
    const rows = [
      g.letters.find((k) => k.id === "t")!, // top
      g.letters.find((k) => k.id === "g")!, // middle
      g.letters.find((k) => k.id === "b")!, // bottom
    ];
    for (const key of rows) {
      const m = new ReverseCrossingMachine();
      // Travel time from pad back to key approaches the window for bottom row.
      const travel = key.id === "b" ? 1_400 : 600;
      const start = dwellAndCross(m, g, key, 0, travel);
      expect(start.events.some((e) => e.type === "word_start")).toBe(true);
      const endKey = g.letters.find((k) => k.id === "m")!;
      let t = start.t;
      for (let i = 0; i < 4; i += 1) {
        t += 33;
        m.step(g, sample(t, endKey.cx, endKey.cy));
      }
      const end = dwellAndCross(m, g, endKey, t, travel);
      expect(end.events.some((e) => e.type === "word_end")).toBe(true);
    }
  });

  it("incomplete pad visit keeps its samples in the swipe trace", () => {
    const g = geo();
    const start = g.letters.find((k) => k.id === "f")!;
    const other = g.letters.find((k) => k.id === "g")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, start, 0).t;
    const afterStart = m.getSwipeTraceLength();

    // Dwell on a letter until pad, enter pad, then leave to a different key.
    const mid = g.letters.find((k) => k.id === "h")!;
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      m.step(g, sample(t, mid.cx, mid.cy));
    }
    const pad = m.getSnapshot().pad!;
    t += 20;
    m.step(g, sample(t, pad.cx, pad.cy));
    t += 30;
    m.step(g, sample(t, pad.cx, pad.cy));
    const beforeLeave = m.getSwipeTraceLength();
    expect(beforeLeave).toBeGreaterThan(afterStart);
    t += 30;
    const events = m.step(g, sample(t, other.cx, other.cy));
    expect(events.some((e) => e.type === "word_end")).toBe(false);
    expect(events.some((e) => e.type === "pad_hidden")).toBe(true);
    expect(m.getSnapshot().wordInProgress).toBe(true);
    // Pad samples remain in the live swipe trace.
    expect(m.getSwipeTraceLength()).toBeGreaterThanOrEqual(beforeLeave);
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

  it("end trace is cut at last on-key sample before leaving toward the pad", () => {
    const g = geo();
    const start = g.letters.find((k) => k.id === "t")!;
    const end = g.letters.find((k) => k.id === "e")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, start, 0).t;
    const swipeMarkers: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      t += 33;
      swipeMarkers.push(t);
      m.step(g, sample(t, start.cx + i * 10, start.cy));
    }
    for (let i = 0; i < 12; i += 1) {
      t += 30;
      m.step(g, sample(t, end.cx, end.cy));
    }
    const lastOnEndKey = t;
    const pad = m.getSnapshot().pad!;
    t += 20;
    const padEntryT = t;
    m.step(g, sample(t, pad.cx, pad.cy));
    t += 15;
    m.step(g, sample(t, pad.cx, pad.cy));
    t += 40;
    const returnT = t;
    const endEvents = m.step(g, sample(t, end.cx, end.cy));
    const endEv = endEvents.find((e) => e.type === "word_end");
    expect(endEv).toBeDefined();
    if (endEv?.type === "word_end") {
      const times = endEv.trace.map((s) => s.tMs);
      expect(Math.max(...times)).toBe(lastOnEndKey);
      expect(times).not.toContain(padEntryT);
      expect(times).not.toContain(returnT);
      for (const marker of swipeMarkers) {
        expect(times).toContain(marker);
      }
    }
  });

  it("cancels swipe on face-loss beyond threshold", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "s")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, key, 0).t;
    expect(m.getSnapshot().wordInProgress).toBe(true);
    t += 100;
    m.step(g, sample(t, key.cx, key.cy, false));
    t += INTERACTION.faceLostCancelMs + 10;
    const events = m.step(g, sample(t, key.cx, key.cy, false));
    expect(events.some((e) => e.type === "word_cancel")).toBe(true);
    expect(m.getSnapshot().wordInProgress).toBe(false);
  });
});

describe("action strip layout (05.3b)", () => {
  it("keeps ≤60% height, strip between candidates and keys, no overlaps", () => {
    const g = computeKeyboardGeometryPx(1280, 800);
    const maxH = 800 * KEYBOARD_LAYOUT.maxKeyboardHeightFraction;
    expect(g.keyboardHeight).toBeLessThanOrEqual(maxH + 1);
    expect(g.actionStrip.height).toBeCloseTo(
      g.keyHeight * KEYBOARD_LAYOUT.actionStripHeightFractionOfKey,
      5,
    );
    expect(g.actionStrip.y).toBe(g.keyboardTop);

    const topLetters = g.letters.filter((k) => "qwertyuiop".includes(k.id));
    const minLetterY = Math.min(...topLetters.map((k) => k.y));
    expect(g.actionStrip.y + g.actionStrip.height).toBeLessThanOrEqual(
      minLetterY,
    );

    for (const k of g.keys) {
      expect(rectsOverlap(g.actionStrip, k)).toBe(false);
    }

    // Candidate region sits above the strip (same placement as EyeSwipeKeyboard).
    const candidateH = Math.max(36, 800 * 0.06);
    const candidateTop = Math.max(24, g.actionStrip.y - candidateH - 8);
    const candidateRect = {
      x: 24,
      y: candidateTop,
      width: 1280 - 48,
      height: candidateH,
    };
    expect(rectsOverlap(candidateRect, g.actionStrip)).toBe(false);
    for (const k of g.keys) {
      expect(rectsOverlap(candidateRect, k)).toBe(false);
    }

    const pad = actionPadInStrip(g.letters.find((k) => k.id === "z")!, g);
    expect(pad.y).toBe(g.actionStrip.y);
    expect(pad.x).toBeGreaterThanOrEqual(0);
    expect(pad.x + pad.width).toBeLessThanOrEqual(g.viewportWidth);
  });
});
