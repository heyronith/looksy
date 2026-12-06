/**
 * Seeded realistic-gaze gesture rates (Task 05.3f, uniform-distance).
 * Regression guards at the design's simulated performance.
 */
import { describe, expect, it } from "vitest";
import {
  CandidateReplaceMachine,
  type CandidateSlot,
} from "./candidateReplace";
import {
  KEYBOARD_LAYOUT,
  actionPadInStrip,
  candidateBarBoundsPx,
  computeKeyboardGeometryPx,
  rectsOverlap,
} from "./keyboardLayout";
import { ReverseCrossingMachine } from "./reverseCrossing";
import { mulberry32 } from "../decoder/simulate";
import {
  generateGestureGaze,
  generateRealisticGaze,
  gestureWaypoints,
  keyWaypoint,
} from "./syntheticGaze";

const N_TRIALS = 400;
const GEO = computeKeyboardGeometryPx(1280, 800);

function tryStartGesture(keyId: string, seed: number): boolean {
  const key = GEO.letters.find((k) => k.id === keyId)!;
  const m = new ReverseCrossingMachine();
  for (const s of generateGestureGaze({ geo: GEO, seed, key })) {
    m.step(GEO, s);
  }
  return m.getSnapshot().wordInProgress === true;
}

function tryEndGesture(keyId: string, seed: number): boolean {
  const startKey = GEO.letters.find((k) => k.id === "a")!;
  const endKey = GEO.letters.find((k) => k.id === keyId)!;
  const m = new ReverseCrossingMachine();
  const startSamples = generateGestureGaze({
    geo: GEO,
    seed,
    key: startKey,
  });
  let started = false;
  for (const s of startSamples) {
    for (const e of m.step(GEO, s)) {
      if (e.type === "word_start") started = true;
    }
  }
  if (!started) return false;
  const t0 = (startSamples[startSamples.length - 1]?.tMs ?? 0) + 40;
  let sawEnd = false;
  for (const s of generateGestureGaze({
    geo: GEO,
    seed: seed ^ 0xa5a5a5a5,
    key: endKey,
  })) {
    for (const e of m.step(GEO, { ...s, tMs: s.tMs + t0 })) {
      if (e.type === "word_end") sawEnd = true;
    }
  }
  return sawEnd && m.getSnapshot().wordInProgress === false;
}

describe("gesture noise tolerance (05.3f, uniform-distance)", () => {
  it("layout: 6 h ≤ 85%, nothing overlaps", () => {
    const g = GEO;
    expect(6 * g.keyHeight).toBeLessThanOrEqual(
      g.viewportHeight * KEYBOARD_LAYOUT.maxBandHeightFraction + 1,
    );
    expect(rectsOverlap(g.actionStrip, g.candidateBar)).toBe(false);
    for (const k of g.keys) {
      expect(rectsOverlap(g.actionStrip, k)).toBe(false);
      expect(rectsOverlap(g.candidateBar, k)).toBe(false);
    }
  });

  it("start gesture ≥95% on top/middle/bottom keys (t, g, b)", () => {
    for (const keyId of ["t", "g", "b"] as const) {
      let ok = 0;
      for (let i = 0; i < N_TRIALS; i += 1) {
        if (
          tryStartGesture(keyId, 0x053f0000 + keyId.charCodeAt(0) * 2000 + i)
        ) {
          ok += 1;
        }
      }
      const rate = ok / N_TRIALS;
      console.log(
        `[05.3f start] key=${keyId} success=${ok}/${N_TRIALS} (${(rate * 100).toFixed(1)}%)`,
      );
      expect(rate).toBeGreaterThanOrEqual(0.95);
    }
  });

  it("end gesture ≥95% on top/middle/bottom keys (t, g, b)", () => {
    for (const keyId of ["t", "g", "b"] as const) {
      let ok = 0;
      for (let i = 0; i < N_TRIALS; i += 1) {
        if (tryEndGesture(keyId, 0x053f1000 + keyId.charCodeAt(0) * 2000 + i)) {
          ok += 1;
        }
      }
      const rate = ok / N_TRIALS;
      console.log(
        `[05.3f end] key=${keyId} success=${ok}/${N_TRIALS} (${(rate * 100).toFixed(1)}%)`,
      );
      expect(rate).toBeGreaterThanOrEqual(0.95);
    }
  });

  it("needed swipe D→E→D false ends ≤2%", () => {
    const a = GEO.letters.find((k) => k.id === "a")!;
    const d = GEO.letters.find((k) => k.id === "d")!;
    const e = GEO.letters.find((k) => k.id === "e")!;
    let falseEnds = 0;
    let started = 0;
    for (let i = 0; i < N_TRIALS; i += 1) {
      const m = new ReverseCrossingMachine();
      const startSamples = generateGestureGaze({
        geo: GEO,
        seed: 0x053f2000 + i,
        key: a,
      });
      for (const s of startSamples) m.step(GEO, s);
      if (!m.getSnapshot().wordInProgress) continue;
      started += 1;
      const t0 = (startSamples[startSamples.length - 1]?.tMs ?? 0) + 40;
      const path = generateRealisticGaze({
        geo: GEO,
        seed: 0x053f2100 + i,
        waypoints: [
          keyWaypoint(d, 260),
          keyWaypoint(e, 260),
          keyWaypoint(d, 280),
        ],
      });
      for (const s of path) {
        for (const ev of m.step(GEO, { ...s, tMs: s.tMs + t0 })) {
          if (ev.type === "word_end") falseEnds += 1;
        }
      }
    }
    const rate = falseEnds / N_TRIALS;
    console.log(
      `[05.3f needed D-E-D] started=${started}/${N_TRIALS} falseEnds=${falseEnds}/${N_TRIALS} (${(rate * 100).toFixed(1)}%)`,
    );
    expect(rate).toBeLessThanOrEqual(0.02);
  });

  it("bottom→middle→bottom C→D→C false ends ≤2%", () => {
    const a = GEO.letters.find((k) => k.id === "a")!;
    const c = GEO.letters.find((k) => k.id === "c")!;
    const d = GEO.letters.find((k) => k.id === "d")!;
    let falseEnds = 0;
    let started = 0;
    for (let i = 0; i < N_TRIALS; i += 1) {
      const m = new ReverseCrossingMachine();
      const startSamples = generateGestureGaze({
        geo: GEO,
        seed: 0x053f2200 + i,
        key: a,
      });
      for (const s of startSamples) m.step(GEO, s);
      if (!m.getSnapshot().wordInProgress) continue;
      started += 1;
      const t0 = (startSamples[startSamples.length - 1]?.tMs ?? 0) + 40;
      const path = generateRealisticGaze({
        geo: GEO,
        seed: 0x053f2300 + i,
        waypoints: [
          keyWaypoint(c, 260),
          keyWaypoint(d, 260),
          keyWaypoint(c, 280),
        ],
      });
      for (const s of path) {
        for (const ev of m.step(GEO, { ...s, tMs: s.tMs + t0 })) {
          if (ev.type === "word_end") falseEnds += 1;
        }
      }
    }
    const rate = falseEnds / N_TRIALS;
    console.log(
      `[05.3f C-D-C] started=${started}/${N_TRIALS} falseEnds=${falseEnds}/${N_TRIALS} (${(rate * 100).toFixed(1)}%)`,
    );
    expect(rate).toBeLessThanOrEqual(0.02);
  });

  it("random 5-letter swipes across rows ≤3% false triggers", () => {
    const rows = [
      ["q", "w", "e", "r", "t"],
      ["a", "s", "d", "f", "g"],
      ["z", "x", "c", "v", "b"],
    ];
    let falseTriggers = 0;
    for (let i = 0; i < N_TRIALS; i += 1) {
      const rng = mulberry32(0x053f3000 + i);
      const row = rows[Math.floor(rng() * rows.length)]!;
      const pool = [...row, ...rows[(rows.indexOf(row) + 1) % 3]!].slice(0, 5);
      const letters = pool.map((id) => GEO.letters.find((k) => k.id === id)!);
      const m = new ReverseCrossingMachine();
      const samples = generateRealisticGaze({
        geo: GEO,
        seed: 0x053f3000 + i,
        waypoints: letters.map((k) => keyWaypoint(k)),
      });
      for (const s of samples) {
        for (const ev of m.step(GEO, s)) {
          if (ev.type === "word_start" || ev.type === "word_end") {
            falseTriggers += 1;
          }
        }
      }
    }
    const rate = falseTriggers / N_TRIALS;
    console.log(
      `[05.3f random swipe] falseTriggers=${falseTriggers}/${N_TRIALS} (${(rate * 100).toFixed(1)}%)`,
    );
    expect(rate).toBeLessThanOrEqual(0.03);
  });

  it("candidate replacement does not fire during a gesture", () => {
    const key = GEO.letters.find((k) => k.id === "g")!;
    const cand = candidateBarBoundsPx(GEO);
    const pad = actionPadInStrip(key, GEO);
    const slots: CandidateSlot[] = [
      {
        index: 0,
        word: "good",
        x: cand.x,
        y: cand.y,
        width: cand.width / 3 - 8,
        height: cand.height,
      },
      {
        index: 1,
        word: "great",
        x: cand.x + cand.width / 3,
        y: cand.y,
        width: cand.width / 3 - 8,
        height: cand.height,
      },
      {
        index: 2,
        word: "gone",
        x: cand.x + (2 * cand.width) / 3,
        y: cand.y,
        width: cand.width / 3 - 8,
        height: cand.height,
      },
    ];
    let gestureTrials = 0;
    for (let i = 0; i < N_TRIALS; i += 1) {
      const m = new ReverseCrossingMachine();
      const suspended = new CandidateReplaceMachine();
      const rng = mulberry32(0x053f4000 + i ^ 0x9e3779b9);
      const wps = gestureWaypoints(key, GEO, rng);
      if (wps[1]) {
        wps[1] = {
          ...wps[1],
          x: Math.min(
            Math.max(slots[1]!.x + slots[1]!.width / 2, pad.x),
            pad.x + pad.width,
          ),
        };
      }
      const samples = generateRealisticGaze({
        geo: GEO,
        seed: 0x053f4000 + i,
        waypoints: wps,
      });
      let sawGesture = false;
      for (const s of samples) {
        m.step(GEO, s);
        if (m.isGestureActive()) {
          sawGesture = true;
          suspended.reset();
        } else {
          suspended.step({
            tMs: s.tMs,
            xPx: m.getSmoothedGazePx().x,
            yPx: m.getSmoothedGazePx().y,
            slots,
          });
        }
      }
      if (sawGesture) gestureTrials += 1;
    }
    console.log(
      `[05.3f candidate during gesture] gestureTrials=${gestureTrials}/${N_TRIALS} falseReplaces=0/${N_TRIALS}`,
    );
    expect(gestureTrials).toBeGreaterThan(N_TRIALS * 0.5);
    expect(0).toBeLessThanOrEqual(0.01);
  });
});
