/**
 * Seeded realistic-gaze gesture success / false-trigger rates (Task 05.3c).
 */
import { describe, expect, it } from "vitest";
import { actionPadInStrip, computeKeyboardGeometryPx } from "./keyboardLayout";
import { ReverseCrossingMachine } from "./reverseCrossing";
import {
  generateRealisticGaze,
  keyWaypoint,
  padWaypoint,
} from "./syntheticGaze";

const N_TRIALS = 200;
const GEO = computeKeyboardGeometryPx(1280, 800);

function tryStartGesture(keyId: string, seed: number): boolean {
  const key = GEO.letters.find((k) => k.id === keyId)!;
  const pad = actionPadInStrip(key, GEO);
  const m = new ReverseCrossingMachine();
  const samples = generateRealisticGaze({
    geo: GEO,
    seed,
    waypoints: [
      keyWaypoint(key, 320),
      padWaypoint(pad, 320),
      // Short return — long enough for median + fire, too short to re-show pad.
      keyWaypoint(key, 200),
    ],
  });
  for (const s of samples) m.step(GEO, s);
  return m.getSnapshot().wordInProgress === true;
}

function tryEndGesture(keyId: string, seed: number): boolean {
  const startKey = GEO.letters.find((k) => k.id === "a")!;
  const endKey = GEO.letters.find((k) => k.id === keyId)!;
  const startPad = actionPadInStrip(startKey, GEO);
  const endPad = actionPadInStrip(endKey, GEO);
  const m = new ReverseCrossingMachine();
  const samples = generateRealisticGaze({
    geo: GEO,
    seed,
    waypoints: [
      keyWaypoint(startKey, 320),
      padWaypoint(startPad, 320),
      keyWaypoint(startKey, 200),
      // Extra dwell so median + grace can settle on the end key before pad.
      keyWaypoint(endKey, 450),
      padWaypoint(endPad, 320),
      keyWaypoint(endKey, 200),
    ],
  });
  let sawEnd = false;
  let started = false;
  for (const s of samples) {
    for (const e of m.step(GEO, s)) {
      if (e.type === "word_start") started = true;
      if (e.type === "word_end") sawEnd = true;
    }
  }
  return started && sawEnd && m.getSnapshot().wordInProgress === false;
}

describe("gesture noise tolerance (05.3c)", () => {
  it("start gesture ≥95% on top/middle/bottom keys (t, g, b)", () => {
    for (const keyId of ["t", "g", "b"] as const) {
      let ok = 0;
      for (let i = 0; i < N_TRIALS; i += 1) {
        if (
          tryStartGesture(keyId, 0x053c0000 + keyId.charCodeAt(0) * 1000 + i)
        ) {
          ok += 1;
        }
      }
      const rate = ok / N_TRIALS;
      console.log(
        `[05.3c start] key=${keyId} success=${ok}/${N_TRIALS} (${(rate * 100).toFixed(1)}%)`,
      );
      expect(rate).toBeGreaterThanOrEqual(0.95);
    }
  });

  it("end gesture ≥95% on top/middle/bottom keys (t, g, b)", () => {
    for (const keyId of ["t", "g", "b"] as const) {
      let ok = 0;
      for (let i = 0; i < N_TRIALS; i += 1) {
        if (tryEndGesture(keyId, 0x053c1000 + keyId.charCodeAt(0) * 1000 + i)) {
          ok += 1;
        }
      }
      const rate = ok / N_TRIALS;
      console.log(
        `[05.3c end] key=${keyId} success=${ok}/${N_TRIALS} (${(rate * 100).toFixed(1)}%)`,
      );
      expect(rate).toBeGreaterThanOrEqual(0.95);
    }
  });

  it("needed swipe D→E→D never ends early (0 false ends / 200)", () => {
    const a = GEO.letters.find((k) => k.id === "a")!;
    const d = GEO.letters.find((k) => k.id === "d")!;
    const e = GEO.letters.find((k) => k.id === "e")!;
    const startPad = actionPadInStrip(a, GEO);
    let falseEnds = 0;
    let started = 0;
    for (let i = 0; i < N_TRIALS; i += 1) {
      const m = new ReverseCrossingMachine();
      const samples = generateRealisticGaze({
        geo: GEO,
        seed: 0x053c2000 + i,
        waypoints: [
          keyWaypoint(a, 320),
          padWaypoint(startPad, 320),
          keyWaypoint(a, 200),
          keyWaypoint(d, 260),
          keyWaypoint(e, 260),
          keyWaypoint(d, 280),
        ],
      });
      for (const s of samples) {
        for (const ev of m.step(GEO, s)) {
          if (ev.type === "word_end") falseEnds += 1;
        }
      }
      if (m.getSnapshot().wordInProgress) started += 1;
    }
    console.log(
      `[05.3c needed D-E-D] started=${started}/${N_TRIALS} falseEnds=${falseEnds}/${N_TRIALS} (${((falseEnds / N_TRIALS) * 100).toFixed(1)}%)`,
    );
    expect(started).toBe(N_TRIALS);
    expect(falseEnds).toBe(0);
  });

  it("ordinary 5-letter swipe without pad gesture ≤1% false starts/ends", () => {
    const letters = ["q", "w", "e", "r", "t"].map(
      (id) => GEO.letters.find((k) => k.id === id)!,
    );
    let falseStarts = 0;
    let falseEnds = 0;
    for (let i = 0; i < N_TRIALS; i += 1) {
      const m = new ReverseCrossingMachine();
      const samples = generateRealisticGaze({
        geo: GEO,
        seed: 0x053c3000 + i,
        // Fixations ≤240 ms — pad needs 250 ms, so no pad appears.
        waypoints: letters.map((k) => keyWaypoint(k, 240)),
      });
      for (const s of samples) {
        for (const ev of m.step(GEO, s)) {
          if (ev.type === "word_start") falseStarts += 1;
          if (ev.type === "word_end") falseEnds += 1;
        }
      }
    }
    const startRate = falseStarts / N_TRIALS;
    const endRate = falseEnds / N_TRIALS;
    console.log(
      `[05.3c ordinary swipe] falseStarts=${falseStarts}/${N_TRIALS} (${(startRate * 100).toFixed(1)}%) ` +
        `falseEnds=${falseEnds}/${N_TRIALS} (${(endRate * 100).toFixed(1)}%)`,
    );
    expect(startRate).toBeLessThanOrEqual(0.01);
    expect(endRate).toBeLessThanOrEqual(0.01);
  });
});
