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

/** Hold gaze; accumulate all events. Does not jump the clock without samples. */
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

function dwellAndCross(
  m: ReverseCrossingMachine,
  g: ReturnType<typeof geo>,
  key: { id: string; cx: number; cy: number },
  t0: number,
  /** Keep < actionPadDwellMs after the fire so a second pad does not appear. */
  returnSamplesMs = 200,
): { t: number; events: ReverseCrossingEvent[] } {
  const all: ReverseCrossingEvent[] = [];
  // Allow median to settle + off-target grace if the previous gaze was elsewhere.
  let { t, events } = hold(
    m,
    g,
    t0,
    key.cx,
    key.cy,
    INTERACTION.actionPadDwellMs + INTERACTION.dwellOffTargetGraceMs + 180,
  );
  all.push(...events);
  const pad = m.getSnapshot().pad;
  expect(pad).not.toBeNull();
  ({ t, events } = hold(m, g, t, pad!.cx, pad!.cy, 220));
  all.push(...events);
  // Return path: keep sampling (no silent clock jump — that would trip the timeout).
  ({ t, events } = hold(m, g, t, key.cx, key.cy, returnSamplesMs));
  all.push(...events);
  return { t, events: all };
}

describe("ReverseCrossingMachine", () => {
  it("starts a word via reverse crossing", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "h")!;
    const m = new ReverseCrossingMachine();
    const { events } = dwellAndCross(m, g, key, 0);
    expect(events.some((e) => e.type === "word_start")).toBe(true);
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

  it("needed swipe D→E→D with dwell ≥ 250 ms on D does not end the word", () => {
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

  it("start and end gestures from each row work within 1,500 ms", () => {
    const g = geo();
    expect(INTERACTION.reverseCrossingWindowMs).toBe(1_500);
    const rows = [
      g.letters.find((k) => k.id === "t")!,
      g.letters.find((k) => k.id === "g")!,
      g.letters.find((k) => k.id === "b")!,
    ];
    for (const key of rows) {
      const m = new ReverseCrossingMachine();
      const start = dwellAndCross(m, g, key, 0, 200);
      expect(start.events.some((e) => e.type === "word_start")).toBe(true);
      const endKey = g.letters.find((k) => k.id === "m")!;
      const end = dwellAndCross(m, g, endKey, start.t, 200);
      expect(end.events.some((e) => e.type === "word_end")).toBe(true);
    }
  });

  it("incomplete pad visit keeps its samples; dismiss needs >200 ms foreign rest", () => {
    const g = geo();
    const start = g.letters.find((k) => k.id === "f")!;
    const other = g.letters.find((k) => k.id === "g")!;
    const m = new ReverseCrossingMachine();
    let t = dwellAndCross(m, g, start, 0).t;
    const mid = g.letters.find((k) => k.id === "h")!;
    ({ t } = hold(
      m,
      g,
      t,
      mid.cx,
      mid.cy,
      INTERACTION.actionPadDwellMs + INTERACTION.dwellOffTargetGraceMs + 180,
    ));
    const pad = m.getSnapshot().pad!;
    expect(pad).not.toBeNull();
    ({ t } = hold(m, g, t, pad.cx, pad.cy, 220));
    const beforeLeave = m.getSwipeTraceLength();
    // Brief pass over other key — pad stays.
    t += 30;
    m.step(g, sample(t, other.cx, other.cy));
    expect(m.getSnapshot().pad).not.toBeNull();
    ({ t } = hold(
      m,
      g,
      t,
      other.cx,
      other.cy,
      INTERACTION.padForeignKeyRestMs + 90,
    ));
    expect(m.getSnapshot().pad).toBeNull();
    expect(m.getSnapshot().wordInProgress).toBe(true);
    expect(m.getSwipeTraceLength()).toBeGreaterThanOrEqual(beforeLeave);
  });

  it("does not start when leaving pad toward a different key (after rest)", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "f")!;
    const other = g.letters.find((k) => k.id === "g")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    ({ t } = hold(m, g, t, key.cx, key.cy, INTERACTION.actionPadDwellMs + 120));
    const pad = m.getSnapshot().pad!;
    ({ t } = hold(m, g, t, pad.cx, pad.cy, 220));
    ({ t } = hold(
      m,
      g,
      t,
      other.cx,
      other.cy,
      INTERACTION.padForeignKeyRestMs + 90,
    ));
    expect(m.getSnapshot().wordInProgress).toBe(false);
    expect(m.getSnapshot().pad).toBeNull();
  });

  it("cancels on reverse-crossing timeout without starting", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "a")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    ({ t } = hold(m, g, t, key.cx, key.cy, INTERACTION.actionPadDwellMs + 120));
    const pad = m.getSnapshot().pad!;
    ({ t } = hold(m, g, t, pad.cx, pad.cy, 220));
    // Keep sampling on the pad until the entry window expires.
    ({ t } = hold(
      m,
      g,
      t,
      pad.cx,
      pad.cy,
      INTERACTION.reverseCrossingWindowMs + 60,
    ));
    expect(m.getSnapshot().pad).toBeNull();
    expect(m.getSnapshot().wordInProgress).toBe(false);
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
    ({ t } = hold(
      m,
      g,
      t,
      end.cx,
      end.cy,
      INTERACTION.actionPadDwellMs + INTERACTION.dwellOffTargetGraceMs + 180,
    ));
    const lastOnEndKey = t;
    const pad = m.getSnapshot().pad!;
    const { t: tPad, events: padEv } = hold(m, g, t, pad.cx, pad.cy, 220);
    t = tPad;
    const { events: endEvents } = hold(m, g, t, end.cx, end.cy, 220);
    const endEv = [...padEv, ...endEvents].find((e) => e.type === "word_end");
    expect(endEv).toBeDefined();
    if (endEv?.type === "word_end") {
      const times = endEv.trace.map((s) => s.tMs);
      expect(Math.max(...times)).toBeLessThanOrEqual(lastOnEndKey);
      for (const marker of swipeMarkers) {
        expect(times).toContain(marker);
      }
    }
  });

  it("dwell survives ≤150 ms off-target excursions", () => {
    const g = geo();
    const key = g.letters.find((k) => k.id === "j")!;
    const other = g.letters.find((k) => k.id === "k")!;
    const m = new ReverseCrossingMachine();
    let t = 0;
    ({ t } = hold(m, g, t, key.cx, key.cy, 120));
    ({ t } = hold(m, g, t, other.cx, other.cy, 90));
    ({ t } = hold(m, g, t, key.cx, key.cy, 200));
    expect(m.getSnapshot().pad).not.toBeNull();
    expect(m.getSnapshot().padKeyId).toBe("j");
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

describe("action strip layout (05.3b)", () => {
  it("keeps ≤60% height, strip between candidates and keys, no overlaps", () => {
    const g = computeKeyboardGeometryPx(1280, 800);
    const maxH = 800 * KEYBOARD_LAYOUT.maxKeyboardHeightFraction;
    expect(g.keyboardHeight).toBeLessThanOrEqual(maxH + 1);
    expect(g.actionStrip.height).toBeCloseTo(
      g.keyHeight * KEYBOARD_LAYOUT.actionStripHeightFractionOfKey,
      5,
    );
    for (const k of g.keys) {
      expect(rectsOverlap(g.actionStrip, k)).toBe(false);
    }
  });
});
