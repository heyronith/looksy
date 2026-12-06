import { describe, expect, it } from "vitest";
import {
  KEYBOARD_LAYOUT,
  actionPadInStrip,
  computeKeyboardGeometryPx,
  rectsOverlap,
} from "./keyboardLayout";
import { INTERACTION } from "./interactionConstants";
import {
  ReverseCrossingMachine,
  type ReverseCrossingEvent,
} from "./reverseCrossing";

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

function hold(
  m: ReverseCrossingMachine,
  g: ReturnType<typeof geo>,
  t0: number,
  x: number,
  y: number,
  ms: number,
): { t: number; events: ReverseCrossingEvent[] } {
  let t = t0;
  const events: ReverseCrossingEvent[] = [];
  const end = t0 + ms;
  while (t < end) {
    t += 30;
    events.push(...m.step(g, sample(t, x, y)));
  }
  return { t, events };
}

/** Uniform-distance reverse cross: fixate → move up 1.5 h → return. */
function dwellAndCross(
  m: ReverseCrossingMachine,
  g: ReturnType<typeof geo>,
  key: { id: string; cx: number; cy: number },
  t0: number,
  returnSamplesMs = 120,
): { t: number; events: ReverseCrossingEvent[] } {
  const all: ReverseCrossingEvent[] = [];
  let { t, events } = hold(
    m,
    g,
    t0,
    key.cx,
    key.cy,
    INTERACTION.fixationWindowMs + 80,
  );
  all.push(...events);
  expect(m.getSnapshot().pad).not.toBeNull();
  // Up: at least 1.5 × key height above P0 / key centre.
  const upY = key.cy - INTERACTION.upTravelKeyHeights * g.keyHeight;
  ({ t, events } = hold(m, g, t, key.cx, upY, 180));
  all.push(...events);
  expect(m.getSnapshot().phase).toBe("up_seen");
  ({ t, events } = hold(m, g, t, key.cx, key.cy, returnSamplesMs));
  all.push(...events);
  return { t, events: all };
}

describe("ReverseCrossingMachine (05.3f)", () => {
  it("starts a word via uniform-distance reverse crossing", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "h")!;
    const m = new ReverseCrossingMachine();
    const { events } = dwellAndCross(m, g, key, 0);
    expect(events.some((e) => e.type === "word_start")).toBe(true);
    expect(events.some((e) => e.type === "gesture_up")).toBe(true);
    expect(m.getSnapshot().wordInProgress).toBe(true);
    const preview = actionPadInStrip(key, g);
    expect(preview.y).toBe(g.actionStrip.y);
  });

  it("ends a word via reverse crossing and returns a trace", () => {
    const g = geo();
    const start = g.letters.find((k) => k.id === "t")!;
    const end = g.letters.find((k) => k.id === "e")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, start, 0).t;
    for (let i = 0; i < 5; i += 1) {
      t += 33;
      m.step(g, sample(t, start.cx + i * 10, start.cy));
    }
    const { events: endEvents } = dwellAndCross(m, g, end, t);
    expect(endEvents.some((e) => e.type === "word_end")).toBe(true);
    expect(m.getSnapshot().wordInProgress).toBe(false);
  });

  it("needed swipe D→E→D does not end the word without Up", () => {
    const g = geo();
    const a = g.letters.find((k) => k.id === "a")!;
    const d = g.letters.find((k) => k.id === "d")!;
    const e = g.letters.find((k) => k.id === "e")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, a, 0).t;
    expect(m.getSnapshot().wordInProgress).toBe(true);
    for (const key of [d, e, d]) {
      const { t: t2, events } = hold(m, g, t, key.cx, key.cy, 280);
      t = t2;
      expect(events.some((e) => e.type === "word_end")).toBe(false);
    }
    expect(m.getSnapshot().wordInProgress).toBe(true);
  });

  it("start and end gestures from each row work", () => {
    const g = geo();
    const rows = [
      g.letters.find((k) => k.id === "t")!,
      g.letters.find((k) => k.id === "g")!,
      g.letters.find((k) => k.id === "b")!,
    ];
    for (const key of rows) {
      const m = new ReverseCrossingMachine();
      const start = dwellAndCross(m, g, key, 0, 120);
      expect(start.events.some((e) => e.type === "word_start")).toBe(true);
      const endKey = g.letters.find((k) => k.id === "m")!;
      const end = dwellAndCross(m, g, endKey, start.t, 120);
      expect(end.events.some((e) => e.type === "word_end")).toBe(true);
    }
  });

  it("cancels on gesture timeout after Up without Return", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "a")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    ({ t } = hold(m, g, t, key.cx, key.cy, INTERACTION.fixationWindowMs + 80));
    const upY = key.cy - INTERACTION.upTravelKeyHeights * g.keyHeight;
    ({ t } = hold(m, g, t, key.cx, upY, 180));
    expect(m.getSnapshot().phase).toBe("up_seen");
    const { events } = hold(
      m,
      g,
      t,
      key.cx,
      upY,
      INTERACTION.gestureWindowMs + 60,
    );
    expect(m.getSnapshot().pad).toBeNull();
    expect(m.getSnapshot().wordInProgress).toBe(false);
    expect(events.some((e) => e.type === "gesture_failed")).toBe(true);
  });

  it("cancels swipe on face-loss beyond threshold", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "s")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, key, 0).t;
    t += 100;
    m.step(g, sample(t, key.cx, key.cy, false));
    t += INTERACTION.faceLostCancelMs + 10;
    const events = m.step(g, sample(t, key.cx, key.cy, false));
    expect(events.some((e) => e.type === "word_cancel")).toBe(true);
  });
});

describe("layout (05.3f)", () => {
  it("6 h ≤ 85% of screen, strip→candidates→letters, no overlaps", () => {
    const g = computeKeyboardGeometryPx(1280, 800);
    const h = g.keyHeight;
    expect(6 * h).toBeLessThanOrEqual(
      800 * KEYBOARD_LAYOUT.maxBandHeightFraction + 1,
    );
    expect(g.actionStrip.height).toBeCloseTo(h, 5);
    expect(g.candidateBar.height).toBeCloseTo(h, 5);
    expect(g.candidateBar.y).toBeCloseTo(
      g.actionStrip.y + g.actionStrip.height,
      5,
    );
    const topLetter = g.letters.find((k) => k.id === "q")!;
    expect(topLetter.y).toBeCloseTo(
      g.candidateBar.y + g.candidateBar.height,
      5,
    );
    expect(rectsOverlap(g.actionStrip, g.candidateBar)).toBe(false);
    for (const k of g.keys) {
      expect(rectsOverlap(g.actionStrip, k)).toBe(false);
      expect(rectsOverlap(g.candidateBar, k)).toBe(false);
    }
  });
});
