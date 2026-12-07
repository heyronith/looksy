/**
 * Swipe-lab word boundaries by region (Task 05.4).
 * 5-sample median-smoothed gaze; no dwell, no pads, no flick gestures.
 *
 * Start: was in the prompt area, then enters the expanded keyboard and
 * stays ≥ startHoldMs. Trace begins at entry.
 * End: gaze is ≥ endAboveKeyHeights × keyH above keyboard top for ≥ endHoldMs.
 * Trace ends at the last sample inside the (expanded) keyboard rectangle.
 */

import { INTERACTION } from "./interactionConstants";
import { MovingMedian2D } from "./gazeMedian";
import {
  expandedKeyboardRect,
  pointInRect,
  type SwipeLabGeometryPx,
} from "./swipeLabLayout";

export type SwipeLabRegionSample = {
  tMs: number;
  xPx: number;
  yPx: number;
  xDeg: number;
  yDeg: number;
  facePresent: boolean;
};

export type SwipeLabRegionEvent =
  | {
      type: "swipe_start";
      tMs: number;
      /** Sample index (0-based) where gaze first entered the keyboard. */
      entryIndex: number;
    }
  | {
      type: "swipe_end";
      tMs: number;
      /** Last sample that was inside the expanded keyboard. */
      lastInsideIndex: number;
    }
  | { type: "swipe_invalid"; reason: "too_few_fixations" | "too_long" };

export type SwipeLabRegionSnapshot = {
  phase: "idle" | "armed_prompt" | "entering" | "swiping" | "ending";
  inPrompt: boolean;
  inKeyboard: boolean;
  aboveKeyboard: boolean;
};

type Options = {
  startHoldMs?: number;
  endHoldMs?: number;
  keyboardPadKeyHeights?: number;
  endAboveKeyHeights?: number;
  maxDurationMs?: number;
  medianWindow?: number;
};

export class SwipeLabRegionMachine {
  private readonly startHoldMs: number;
  private readonly endHoldMs: number;
  private readonly padKeyHeights: number;
  private readonly endAboveKeyHeights: number;
  private readonly maxDurationMs: number;
  private readonly median: MovingMedian2D;

  private phase: SwipeLabRegionSnapshot["phase"] = "idle";
  private inPrompt = false;
  private inKeyboard = false;
  private aboveKeyboard = false;

  private enterSinceMs: number | null = null;
  private entryIndex: number | null = null;
  private aboveSinceMs: number | null = null;
  private lastInsideIndex: number | null = null;
  private swipeStartMs: number | null = null;
  private sampleIndex = -1;

  constructor(options: Options = {}) {
    this.startHoldMs = options.startHoldMs ?? INTERACTION.swipeLabStartHoldMs;
    this.endHoldMs = options.endHoldMs ?? INTERACTION.swipeLabEndHoldMs;
    this.padKeyHeights =
      options.keyboardPadKeyHeights ?? INTERACTION.swipeLabKeyboardPadKeyHeights;
    this.endAboveKeyHeights =
      options.endAboveKeyHeights ?? INTERACTION.swipeLabEndAboveKeyHeights;
    this.maxDurationMs =
      options.maxDurationMs ?? INTERACTION.swipeLabMaxDurationMs;
    this.median = new MovingMedian2D();
    void options.medianWindow;
  }

  reset(): void {
    this.phase = "idle";
    this.inPrompt = false;
    this.inKeyboard = false;
    this.aboveKeyboard = false;
    this.enterSinceMs = null;
    this.entryIndex = null;
    this.aboveSinceMs = null;
    this.lastInsideIndex = null;
    this.swipeStartMs = null;
    this.sampleIndex = -1;
    this.median.reset();
  }

  getSnapshot(): SwipeLabRegionSnapshot {
    return {
      phase: this.phase,
      inPrompt: this.inPrompt,
      inKeyboard: this.inKeyboard,
      aboveKeyboard: this.aboveKeyboard,
    };
  }

  step(
    geo: SwipeLabGeometryPx,
    sample: SwipeLabRegionSample,
  ): SwipeLabRegionEvent[] {
    this.sampleIndex += 1;
    const events: SwipeLabRegionEvent[] = [];
    if (!sample.facePresent) {
      // Soft: do not cancel mid-swipe on brief face loss here; session may.
      return events;
    }

    const sm = this.median.push(sample.xPx, sample.yPx);
    const kb = expandedKeyboardRect(geo, this.padKeyHeights);
    this.inPrompt = pointInRect(sm.x, sm.y, geo.prompt);
    this.inKeyboard = pointInRect(sm.x, sm.y, kb);
    const aboveThresh = geo.keyboard.y - this.endAboveKeyHeights * geo.keyHeight;
    this.aboveKeyboard = sm.y <= aboveThresh;

    if (this.inKeyboard) {
      this.lastInsideIndex = this.sampleIndex;
    }

    if (this.phase === "idle" || this.phase === "armed_prompt") {
      if (this.inPrompt) this.phase = "armed_prompt";
      if (this.phase === "armed_prompt" && this.inKeyboard) {
        this.phase = "entering";
        this.enterSinceMs = sample.tMs;
        this.entryIndex = this.sampleIndex;
      }
      return events;
    }

    if (this.phase === "entering") {
      if (!this.inKeyboard) {
        this.phase = this.inPrompt ? "armed_prompt" : "idle";
        this.enterSinceMs = null;
        this.entryIndex = null;
        return events;
      }
      if (
        this.enterSinceMs != null &&
        sample.tMs - this.enterSinceMs >= this.startHoldMs
      ) {
        this.phase = "swiping";
        this.swipeStartMs = sample.tMs;
        events.push({
          type: "swipe_start",
          tMs: sample.tMs,
          entryIndex: this.entryIndex ?? this.sampleIndex,
        });
      }
      return events;
    }

    if (this.phase === "swiping" || this.phase === "ending") {
      if (
        this.swipeStartMs != null &&
        sample.tMs - this.swipeStartMs > this.maxDurationMs
      ) {
        events.push({ type: "swipe_invalid", reason: "too_long" });
        this.resetAfterSwipe();
        return events;
      }

      if (this.aboveKeyboard) {
        if (this.phase === "swiping") {
          this.phase = "ending";
          this.aboveSinceMs = sample.tMs;
        } else if (
          this.aboveSinceMs != null &&
          sample.tMs - this.aboveSinceMs >= this.endHoldMs
        ) {
          events.push({
            type: "swipe_end",
            tMs: sample.tMs,
            lastInsideIndex: this.lastInsideIndex ?? this.sampleIndex,
          });
          this.resetAfterSwipe();
          return events;
        }
      } else if (this.phase === "ending") {
        // Dropped back toward / into keyboard — cancel end hold.
        this.phase = "swiping";
        this.aboveSinceMs = null;
      }
    }

    return events;
  }

  private resetAfterSwipe(): void {
    this.phase = "idle";
    this.enterSinceMs = null;
    this.entryIndex = null;
    this.aboveSinceMs = null;
    this.lastInsideIndex = null;
    this.swipeStartMs = null;
    // Keep median continuity across words.
  }
}
