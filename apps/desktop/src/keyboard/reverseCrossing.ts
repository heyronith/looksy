/**
 * Uniform-distance reverse-crossing (Task 05.3f).
 *
 * On 5-sample median-smoothed gaze (degrees; no row/pad-position terms):
 * - W = smoothed samples in the last fixationWindowMs
 * - if max dist(W, mean(W)) ≤ fixationRadiusDeg → update P0, anchorIdx
 * - within gestureWindowMs of anchorIdx:
 *     Up: (P0.y − y) ≥ upTravelKeyHeights · h_deg
 *         and |x − P0.x| ≤ upMaxLateralKeyWidths · keyW_deg
 *     Return: after Up, returnConsecutiveSamples within
 *         returnRadiusKeyWidths · keyW_deg of P0
 * - on Return → start or end word; reset
 * End-trace cut at anchorIdx. Pad visual = key under P0.
 */

import {
  DEFAULT_DISPLAY_METRICS,
  degDistance,
  pxToDegX,
  pxToDegY,
  type DisplayMetrics,
} from "./displayDegrees";
import { INTERACTION } from "./interactionConstants";
import { MovingMedian2D } from "./gazeMedian";
import {
  actionPadInStrip,
  hitTestKey,
  type KeyId,
  type KeyRectPx,
  type KeyboardGeometryPx,
} from "./keyboardLayout";

export type GazeSampleIn = {
  tMs: number;
  xPx: number;
  yPx: number;
  xDeg: number;
  yDeg: number;
  facePresent: boolean;
};

export type ReverseCrossingEvent =
  | { type: "pad_shown"; keyId: KeyId; pad: KeyRectPx }
  | { type: "pad_hidden" }
  | { type: "gesture_up"; tMs: number }
  | { type: "word_start"; keyId: KeyId; tMs: number }
  | { type: "word_end"; keyId: KeyId; tMs: number; trace: GazeSampleIn[] }
  | { type: "word_cancel"; reason: "face_lost" | "timeout" | "manual" }
  | { type: "gesture_failed"; tMs: number }
  | { type: "special_fire"; keyId: "backspace" | "space" | "enter"; tMs: number }
  | {
      type: "dwell_progress";
      targetId: string;
      progress: number;
    };

export type ReverseCrossingSnapshot = {
  wordInProgress: boolean;
  padKeyId: KeyId | null;
  pad: KeyRectPx | null;
  phase:
    | "idle"
    | "anchored"
    | "up_seen"
    | "swiping"
    | "special_dwell";
  dwellProgress: number;
  dwellTargetId: string | null;
  faceLostSinceMs: number | null;
  swipeStartedAtMs: number | null;
  p0: { x: number; y: number } | null;
};

type SmoothSample = { tMs: number; x: number; y: number };

type Internal = {
  wordInProgress: boolean;
  phase:
    | "idle"
    | "anchored"
    | "up_seen"
    | "swiping"
    | "special_dwell";
  padKeyId: KeyId | null;
  pad: KeyRectPx | null;
  p0: { x: number; y: number } | null;
  /** Sample ordinal (0-based) of the latest anchor update. */
  anchorIdx: number | null;
  /** Time of the latest anchor update. */
  anchorAtMs: number | null;
  /** Index in swipeTrace corresponding to the latest anchor (while swiping). */
  anchorSwipeIndex: number | null;
  returnStreak: number;
  sampleOrdinal: number;
  specialKeyId: "backspace" | "space" | "enter" | null;
  specialStartedAtMs: number | null;
  specialOffSinceMs: number | null;
  swipeStartedAtMs: number | null;
  swipeTrace: GazeSampleIn[];
  faceLostSinceMs: number | null;
  smoothHistory: SmoothSample[];
};

export class ReverseCrossingMachine {
  private s: Internal = this.freshState();
  private median = new MovingMedian2D();
  private lastTMs: number | null = null;
  private lastSmoothed: { x: number; y: number } = { x: 0, y: 0 };
  private display: DisplayMetrics = DEFAULT_DISPLAY_METRICS;

  private freshState(): Internal {
    return {
      wordInProgress: false,
      phase: "idle",
      padKeyId: null,
      pad: null,
      p0: null,
      anchorIdx: null,
      anchorAtMs: null,
      anchorSwipeIndex: null,
      returnStreak: 0,
      sampleOrdinal: -1,
      specialKeyId: null,
      specialStartedAtMs: null,
      specialOffSinceMs: null,
      swipeStartedAtMs: null,
      swipeTrace: [],
      faceLostSinceMs: null,
      smoothHistory: [],
    };
  }

  setDisplayMetrics(display: DisplayMetrics): void {
    this.display = display;
  }

  getSnapshot(): ReverseCrossingSnapshot {
    let dwellProgress = 0;
    let dwellTargetId: string | null = null;
    if (
      (this.s.phase === "anchored" || this.s.phase === "up_seen") &&
      this.s.padKeyId
    ) {
      dwellTargetId = this.s.padKeyId;
      dwellProgress = this.s.phase === "up_seen" ? 0.5 : 1;
    } else if (
      this.s.phase === "special_dwell" &&
      this.s.specialStartedAtMs != null &&
      this.s.specialKeyId
    ) {
      dwellTargetId = this.s.specialKeyId;
      dwellProgress = Math.min(
        1,
        ((this.lastTMs ?? this.s.specialStartedAtMs) -
          this.s.specialStartedAtMs) /
          INTERACTION.specialKeyDwellMs,
      );
    }
    return {
      wordInProgress: this.s.wordInProgress,
      padKeyId: this.s.padKeyId,
      pad: this.s.pad,
      phase: this.s.phase,
      dwellProgress,
      dwellTargetId,
      faceLostSinceMs: this.s.faceLostSinceMs,
      swipeStartedAtMs: this.s.swipeStartedAtMs,
      p0: this.s.p0 ? { ...this.s.p0 } : null,
    };
  }

  getSmoothedGazePx(): { x: number; y: number } {
    return { ...this.lastSmoothed };
  }

  /** Samples currently in the hit-test median window. */
  getMedianSampleCount(): number {
    return this.median.size;
  }

  isPadActive(): boolean {
    return this.s.phase === "anchored" || this.s.phase === "up_seen";
  }

  isGestureActive(): boolean {
    return this.isPadActive();
  }

  reset(): void {
    this.s = this.freshState();
    this.median.reset();
    this.lastTMs = null;
    this.lastSmoothed = { x: 0, y: 0 };
  }

  clearSwipe(): void {
    this.s.wordInProgress = false;
    this.s.swipeTrace = [];
    this.s.swipeStartedAtMs = null;
    this.s.anchorSwipeIndex = null;
    this.hideGesture();
    this.s.phase = "idle";
  }

  getSwipeTraceLength(): number {
    return this.s.swipeTrace.length;
  }

  private hideGesture(): void {
    this.s.pad = null;
    this.s.padKeyId = null;
    this.s.p0 = null;
    this.s.anchorIdx = null;
    this.s.anchorAtMs = null;
    this.s.returnStreak = 0;
  }

  private pushSmoothHistory(tMs: number, x: number, y: number): void {
    this.s.smoothHistory.push({ tMs, x, y });
    const cutoff = tMs - INTERACTION.fixationWindowMs - 50;
    while (
      this.s.smoothHistory.length > 0 &&
      this.s.smoothHistory[0]!.tMs < cutoff
    ) {
      this.s.smoothHistory.shift();
    }
  }

  /**
   * If the last fixationWindowMs of smoothed samples are tight around their
   * mean, update P0 / anchorIdx. Returns whether the pad key newly appeared
   * or changed (for pad_shown events).
   */
  private tryUpdateAnchor(
    geo: KeyboardGeometryPx,
    sampleOrdinal: number,
    tMs: number,
  ): "none" | "shown" | "changed" {
    // Do not update the anchor after Up until the gesture resets.
    if (this.s.phase === "up_seen") return "none";

    const h = this.s.smoothHistory;
    if (h.length < 2) return "none";
    const tNow = h[h.length - 1]!.tMs;
    const win = h.filter(
      (p) => tNow - p.tMs <= INTERACTION.fixationWindowMs,
    );
    if (win.length < 2) return "none";
    // Require a nearly full 250 ms span.
    if (tNow - win[0]!.tMs < INTERACTION.fixationWindowMs - 40) return "none";

    let sx = 0;
    let sy = 0;
    for (const p of win) {
      sx += p.x;
      sy += p.y;
    }
    const mx = sx / win.length;
    const my = sy / win.length;
    for (const p of win) {
      const d = degDistance(
        p.x,
        p.y,
        mx,
        my,
        geo.viewportWidth,
        geo.viewportHeight,
        this.display,
      );
      if (d > INTERACTION.fixationRadiusDeg) return "none";
    }

    // Key under P0; if bias pushed the mean off-rect (common on the bottom
    // row), use the nearest letter centre for the pad visual only. P0 itself
    // stays the fixation mean for Up / Return.
    let key = hitTestKey(geo, mx, my);
    if (!key || key.kind !== "letter") {
      let best: KeyRectPx | null = null;
      let bestD = Infinity;
      for (const letter of geo.letters) {
        const d = degDistance(
          mx,
          my,
          letter.cx,
          letter.cy,
          geo.viewportWidth,
          geo.viewportHeight,
          this.display,
        );
        if (d < bestD) {
          bestD = d;
          best = letter;
        }
      }
      if (!best) return "none";
      key = best;
    }

    const prevKey = this.s.padKeyId;
    this.s.p0 = { x: mx, y: my };
    this.s.anchorIdx = sampleOrdinal;
    this.s.anchorAtMs = tMs;
    if (this.s.wordInProgress) {
      this.s.anchorSwipeIndex = this.s.swipeTrace.length - 1;
    }
    this.s.pad = actionPadInStrip(key, geo);
    this.s.padKeyId = key.id;
    if (this.s.phase === "idle" || this.s.phase === "swiping") {
      this.s.phase = "anchored";
    } else if (this.s.phase !== "anchored") {
      this.s.phase = "anchored";
    }
    if (prevKey == null) return "shown";
    if (prevKey !== key.id) return "changed";
    return "none";
  }

  private isUp(geo: KeyboardGeometryPx, sm: { x: number; y: number }): boolean {
    if (!this.s.p0) return false;
    const p0 = this.s.p0;
    const upNeed = pxToDegY(
      INTERACTION.upTravelKeyHeights * geo.keyHeight,
      geo.viewportHeight,
      this.display,
    );
    const dy = pxToDegY(p0.y - sm.y, geo.viewportHeight, this.display);
    if (dy < upNeed) return false;
    const dx = Math.abs(
      pxToDegX(sm.x - p0.x, geo.viewportWidth, this.display),
    );
    const maxLat = pxToDegX(
      INTERACTION.upMaxLateralKeyWidths * geo.keyWidth,
      geo.viewportWidth,
      this.display,
    );
    return dx <= maxLat;
  }

  private isNearP0(
    geo: KeyboardGeometryPx,
    sm: { x: number; y: number },
  ): boolean {
    if (!this.s.p0) return false;
    const d = degDistance(
      sm.x,
      sm.y,
      this.s.p0.x,
      this.s.p0.y,
      geo.viewportWidth,
      geo.viewportHeight,
      this.display,
    );
    const maxD = pxToDegX(
      INTERACTION.returnRadiusKeyWidths * geo.keyWidth,
      geo.viewportWidth,
      this.display,
    );
    return d <= maxD;
  }

  private fireReturn(
    sample: GazeSampleIn,
    events: ReverseCrossingEvent[],
  ): void {
    const keyId = this.s.padKeyId!;
    if (!this.s.wordInProgress) {
      this.s.wordInProgress = true;
      this.s.swipeStartedAtMs = sample.tMs;
      this.s.swipeTrace = [sample];
      this.s.anchorSwipeIndex = null;
      this.hideGesture();
      this.s.phase = "swiping";
      this.s.smoothHistory = [];
      events.push({ type: "pad_hidden" });
      events.push({ type: "word_start", keyId, tMs: sample.tMs });
    } else {
      const cut = this.s.anchorSwipeIndex;
      const trace =
        cut != null && cut >= 0
          ? this.s.swipeTrace.slice(0, cut + 1)
          : [...this.s.swipeTrace];
      this.s.wordInProgress = false;
      this.s.swipeTrace = [];
      this.s.swipeStartedAtMs = null;
      this.s.anchorSwipeIndex = null;
      this.hideGesture();
      this.s.phase = "idle";
      this.s.smoothHistory = [];
      events.push({ type: "pad_hidden" });
      events.push({ type: "word_end", keyId, tMs: sample.tMs, trace });
    }
  }

  private failGesture(
    sample: GazeSampleIn,
    events: ReverseCrossingEvent[],
  ): void {
    const hadUp = this.s.phase === "up_seen";
    this.hideGesture();
    this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
    this.s.smoothHistory = [];
    events.push({ type: "pad_hidden" });
    if (hadUp) {
      events.push({ type: "gesture_failed", tMs: sample.tMs });
    }
  }

  step(
    geo: KeyboardGeometryPx,
    sample: GazeSampleIn,
  ): ReverseCrossingEvent[] {
    this.lastTMs = sample.tMs;
    const events: ReverseCrossingEvent[] = [];
    this.s.sampleOrdinal += 1;
    const ordinal = this.s.sampleOrdinal;
    this.lastSmoothed = this.median.push(sample.xPx, sample.yPx);
    const sm = this.lastSmoothed;

    if (!sample.facePresent) {
      if (this.s.faceLostSinceMs == null) this.s.faceLostSinceMs = sample.tMs;
      if (
        this.s.wordInProgress &&
        sample.tMs - this.s.faceLostSinceMs >= INTERACTION.faceLostCancelMs
      ) {
        this.clearSwipe();
        events.push({ type: "word_cancel", reason: "face_lost" });
      }
      return events;
    }
    this.s.faceLostSinceMs = null;

    if (
      this.s.wordInProgress &&
      this.s.swipeStartedAtMs != null &&
      sample.tMs - this.s.swipeStartedAtMs >= INTERACTION.swipeMaxDurationMs
    ) {
      this.clearSwipe();
      events.push({ type: "word_cancel", reason: "timeout" });
      return events;
    }

    if (this.s.wordInProgress) {
      this.s.swipeTrace.push(sample);
    }

    this.pushSmoothHistory(sample.tMs, sm.x, sm.y);

    if (this.s.phase === "swiping") {
      this.s.phase = "idle";
    }

    // --- Anchor update first (letter gestures beat special keys under bias) ---
    const anchorEvent = this.tryUpdateAnchor(geo, ordinal, sample.tMs);
    if (anchorEvent === "shown" && this.s.padKeyId && this.s.pad) {
      // Leave special dwell if a letter fixation won.
      this.s.specialKeyId = null;
      this.s.specialStartedAtMs = null;
      this.s.specialOffSinceMs = null;
      events.push({
        type: "pad_shown",
        keyId: this.s.padKeyId,
        pad: this.s.pad,
      });
    } else if (anchorEvent === "changed" && this.s.padKeyId && this.s.pad) {
      events.push({ type: "pad_hidden" });
      events.push({
        type: "pad_shown",
        keyId: this.s.padKeyId,
        pad: this.s.pad,
      });
    }

    // --- Gesture window after an anchor ---
    if (
      this.s.p0 &&
      this.s.anchorAtMs != null &&
      (this.s.phase === "anchored" || this.s.phase === "up_seen")
    ) {
      if (sample.tMs - this.s.anchorAtMs > INTERACTION.gestureWindowMs) {
        this.failGesture(sample, events);
        return events;
      }

      if (this.s.phase === "anchored") {
        if (this.isUp(geo, sm)) {
          this.s.phase = "up_seen";
          this.s.returnStreak = 0;
          // Freeze swipe cut at the last anchor sample.
          if (this.s.wordInProgress && this.s.anchorSwipeIndex != null) {
            // already set on last anchor update
          } else if (this.s.wordInProgress && this.s.swipeTrace.length > 1) {
            this.s.anchorSwipeIndex = Math.max(
              0,
              this.s.swipeTrace.length - 2,
            );
          }
          events.push({ type: "gesture_up", tMs: sample.tMs });
          return events;
        }
        return events;
      }

      // up_seen → Return
      if (this.isNearP0(geo, sm)) {
        this.s.returnStreak += 1;
        if (this.s.returnStreak >= INTERACTION.returnConsecutiveSamples) {
          this.fireReturn(sample, events);
        }
      } else {
        this.s.returnStreak = 0;
      }
      return events;
    }

    // --- Special keys (only when no letter gesture is active) ---
    const hit = hitTestKey(geo, sm.x, sm.y);
    if (
      hit &&
      hit.kind === "special" &&
      (hit.id === "backspace" || hit.id === "space" || hit.id === "enter")
    ) {
      if (
        this.s.phase !== "special_dwell" ||
        this.s.specialKeyId !== hit.id
      ) {
        this.hideGesture();
        this.s.phase = "special_dwell";
        this.s.specialKeyId = hit.id;
        this.s.specialStartedAtMs = sample.tMs;
        this.s.specialOffSinceMs = null;
        this.s.smoothHistory = [];
      } else {
        this.s.specialOffSinceMs = null;
        if (
          this.s.specialStartedAtMs != null &&
          sample.tMs - this.s.specialStartedAtMs >=
            INTERACTION.specialKeyDwellMs
        ) {
          const keyId = hit.id;
          this.s.phase = "idle";
          this.s.specialKeyId = null;
          this.s.specialStartedAtMs = null;
          events.push({ type: "special_fire", keyId, tMs: sample.tMs });
        }
      }
      return events;
    }

    if (this.s.phase === "special_dwell" && this.s.specialKeyId) {
      if (this.s.specialOffSinceMs == null) {
        this.s.specialOffSinceMs = sample.tMs;
      } else if (
        sample.tMs - this.s.specialOffSinceMs >
        INTERACTION.dwellOffTargetGraceMs
      ) {
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        this.s.specialKeyId = null;
        this.s.specialStartedAtMs = null;
        this.s.specialOffSinceMs = null;
      }
      return events;
    }
    this.s.specialKeyId = null;
    this.s.specialStartedAtMs = null;
    this.s.specialOffSinceMs = null;

    return events;
  }
}
