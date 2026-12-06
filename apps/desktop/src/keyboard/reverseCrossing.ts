/**
 * Reverse-crossing state machine for eye-swipe word start/end (Task 05.3).
 *
 * Rest on a letter ≥ actionPadDwellMs → show pad above the key.
 * Enter pad, then return to the same key within reverseCrossingWindowMs → fire.
 * Leaving the pad toward a different key does not trigger.
 */

import { INTERACTION } from "./interactionConstants";
import type { KeyId, KeyRectPx, KeyboardGeometryPx } from "./keyboardLayout";
import { hitTestKey } from "./keyboardLayout";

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
  | { type: "word_start"; keyId: KeyId; tMs: number }
  | { type: "word_end"; keyId: KeyId; tMs: number; trace: GazeSampleIn[] }
  | { type: "word_cancel"; reason: "face_lost" | "timeout" | "manual" }
  | { type: "special_fire"; keyId: "backspace" | "space" | "enter"; tMs: number }
  | {
      type: "dwell_progress";
      targetId: string;
      progress: number; // 0..1
    };

export type ReverseCrossingSnapshot = {
  wordInProgress: boolean;
  padKeyId: KeyId | null;
  pad: KeyRectPx | null;
  phase:
    | "idle"
    | "key_dwell"
    | "pad_visible"
    | "pad_entered"
    | "swiping"
    | "special_dwell";
  dwellProgress: number;
  dwellTargetId: string | null;
  faceLostSinceMs: number | null;
  swipeStartedAtMs: number | null;
};

type Internal = {
  wordInProgress: boolean;
  phase:
    | "idle"
    | "key_dwell"
    | "pad_visible"
    | "pad_entered"
    | "swiping"
    | "special_dwell";
  dwellKeyId: KeyId | null;
  dwellStartedAtMs: number | null;
  padKeyId: KeyId | null;
  pad: KeyRectPx | null;
  padEnteredAtMs: number | null;
  specialKeyId: "backspace" | "space" | "enter" | null;
  specialStartedAtMs: number | null;
  swipeStartedAtMs: number | null;
  swipeTrace: GazeSampleIn[];
  faceLostSinceMs: number | null;
};

function actionPadForKey(key: KeyRectPx): KeyRectPx {
  const h = key.height * INTERACTION.actionPadHeightFraction;
  return {
    id: `pad:${key.id}`,
    label: "pad",
    kind: "special",
    x: key.x,
    y: key.y - h,
    width: key.width,
    height: h,
    cx: key.cx,
    cy: key.y - h / 2,
  };
}

function hitPad(pad: KeyRectPx, x: number, y: number): boolean {
  return (
    x >= pad.x &&
    x <= pad.x + pad.width &&
    y >= pad.y &&
    y <= pad.y + pad.height
  );
}

export class ReverseCrossingMachine {
  private s: Internal = {
    wordInProgress: false,
    phase: "idle",
    dwellKeyId: null,
    dwellStartedAtMs: null,
    padKeyId: null,
    pad: null,
    padEnteredAtMs: null,
    specialKeyId: null,
    specialStartedAtMs: null,
    swipeStartedAtMs: null,
    swipeTrace: [],
    faceLostSinceMs: null,
  };

  getSnapshot(): ReverseCrossingSnapshot {
    let dwellProgress = 0;
    let dwellTargetId: string | null = null;
    if (
      (this.s.phase === "key_dwell" || this.s.phase === "pad_visible") &&
      this.s.dwellStartedAtMs != null &&
      this.s.dwellKeyId
    ) {
      dwellTargetId = this.s.dwellKeyId;
      // After pad is shown, dwell for pad appearance is complete.
      dwellProgress =
        this.s.phase === "pad_visible"
          ? 1
          : Math.min(
              1,
              ((this.lastTMs ?? this.s.dwellStartedAtMs) -
                this.s.dwellStartedAtMs) /
                INTERACTION.actionPadDwellMs,
            );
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
    } else if (this.s.phase === "pad_entered" && this.s.padKeyId) {
      dwellTargetId = this.s.padKeyId;
      dwellProgress = 0.5;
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
    };
  }

  private lastTMs: number | null = null;

  reset(): void {
    this.s = {
      wordInProgress: false,
      phase: "idle",
      dwellKeyId: null,
      dwellStartedAtMs: null,
      padKeyId: null,
      pad: null,
      padEnteredAtMs: null,
      specialKeyId: null,
      specialStartedAtMs: null,
      swipeStartedAtMs: null,
      swipeTrace: [],
      faceLostSinceMs: null,
    };
    this.lastTMs = null;
  }

  /** Force-cancel an in-progress swipe without emitting (tests / teardown). */
  clearSwipe(): void {
    this.s.wordInProgress = false;
    this.s.swipeTrace = [];
    this.s.swipeStartedAtMs = null;
    this.hidePad();
    this.s.phase = "idle";
  }

  private hidePad(): void {
    this.s.pad = null;
    this.s.padKeyId = null;
    this.s.padEnteredAtMs = null;
    this.s.dwellKeyId = null;
    this.s.dwellStartedAtMs = null;
  }

  step(
    geo: KeyboardGeometryPx,
    sample: GazeSampleIn,
  ): ReverseCrossingEvent[] {
    this.lastTMs = sample.tMs;
    const events: ReverseCrossingEvent[] = [];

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

    const hit = hitTestKey(geo, sample.xPx, sample.yPx);
    const onPad =
      this.s.pad != null ? hitPad(this.s.pad, sample.xPx, sample.yPx) : false;

    // Record swipe samples until (but not including) end-pad entry / return.
    // Pad excursion and the reverse-crossing return are trimmed for the decoder.
    const enteringEndPad =
      this.s.wordInProgress &&
      this.s.phase === "pad_visible" &&
      onPad;
    if (
      this.s.wordInProgress &&
      this.s.phase !== "pad_entered" &&
      !enteringEndPad
    ) {
      this.s.swipeTrace.push(sample);
    }

    // Special keys: dwell only when not mid-swipe pad sequence.
    if (
      hit &&
      hit.kind === "special" &&
      (hit.id === "backspace" || hit.id === "space" || hit.id === "enter") &&
      this.s.phase !== "pad_entered" &&
      this.s.phase !== "pad_visible"
    ) {
      if (
        this.s.phase !== "special_dwell" ||
        this.s.specialKeyId !== hit.id
      ) {
        this.hidePad();
        this.s.phase = "special_dwell";
        this.s.specialKeyId = hit.id;
        this.s.specialStartedAtMs = sample.tMs;
      } else if (
        this.s.specialStartedAtMs != null &&
        sample.tMs - this.s.specialStartedAtMs >= INTERACTION.specialKeyDwellMs
      ) {
        const keyId = hit.id;
        this.s.phase = "idle";
        this.s.specialKeyId = null;
        this.s.specialStartedAtMs = null;
        events.push({ type: "special_fire", keyId, tMs: sample.tMs });
        events.push({
          type: "dwell_progress",
          targetId: keyId,
          progress: 1,
        });
      } else if (this.s.specialStartedAtMs != null) {
        events.push({
          type: "dwell_progress",
          targetId: hit.id,
          progress: Math.min(
            1,
            (sample.tMs - this.s.specialStartedAtMs) /
              INTERACTION.specialKeyDwellMs,
          ),
        });
      }
      return events;
    }

    // Reset special dwell when leaving.
    this.s.specialKeyId = null;
    this.s.specialStartedAtMs = null;

    // Pad-entered: must return to same key within window.
    if (this.s.phase === "pad_entered" && this.s.padKeyId && this.s.padEnteredAtMs != null) {
      if (sample.tMs - this.s.padEnteredAtMs > INTERACTION.reverseCrossingWindowMs) {
        // Timeout — hide pad, stay in current word state.
        const hadPad = this.s.pad != null;
        this.hidePad();
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        if (hadPad) events.push({ type: "pad_hidden" });
        return events;
      }
      if (hit && hit.id === this.s.padKeyId && hit.kind === "letter") {
        const keyId = this.s.padKeyId;
        if (!this.s.wordInProgress) {
          this.s.wordInProgress = true;
          this.s.swipeStartedAtMs = sample.tMs;
          this.s.swipeTrace = [sample];
          this.hidePad();
          this.s.phase = "swiping";
          events.push({ type: "pad_hidden" });
          events.push({ type: "word_start", keyId, tMs: sample.tMs });
        } else {
          // End-glance trim: last sample before end-pad entry only.
          const trace = [...this.s.swipeTrace];
          this.s.wordInProgress = false;
          this.s.swipeTrace = [];
          this.s.swipeStartedAtMs = null;
          this.hidePad();
          this.s.phase = "idle";
          events.push({ type: "pad_hidden" });
          events.push({ type: "word_end", keyId, tMs: sample.tMs, trace });
        }
        return events;
      }
      // Still on pad — wait.
      if (onPad) return events;
      // Left pad toward a different key — cancel pad, no trigger.
      if (hit && hit.id !== this.s.padKeyId) {
        this.hidePad();
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        events.push({ type: "pad_hidden" });
      }
      return events;
    }

    // Pad visible: watch for entry.
    if (this.s.phase === "pad_visible" && this.s.pad && this.s.padKeyId) {
      if (onPad) {
        this.s.phase = "pad_entered";
        this.s.padEnteredAtMs = sample.tMs;
        return events;
      }
      // Left the key without entering pad — dismiss after leaving key.
      if (!hit || hit.id !== this.s.padKeyId) {
        this.hidePad();
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        events.push({ type: "pad_hidden" });
      }
      return events;
    }

    // Letter dwell → show pad.
    if (hit && hit.kind === "letter") {
      if (this.s.dwellKeyId !== hit.id || this.s.phase === "idle" || this.s.phase === "swiping") {
        this.s.phase = "key_dwell";
        this.s.dwellKeyId = hit.id;
        this.s.dwellStartedAtMs = sample.tMs;
        events.push({
          type: "dwell_progress",
          targetId: hit.id,
          progress: 0,
        });
        return events;
      }
      if (
        this.s.dwellStartedAtMs != null &&
        sample.tMs - this.s.dwellStartedAtMs >= INTERACTION.actionPadDwellMs
      ) {
        const pad = actionPadForKey(hit);
        this.s.pad = pad;
        this.s.padKeyId = hit.id;
        this.s.phase = "pad_visible";
        events.push({ type: "pad_shown", keyId: hit.id, pad });
        events.push({
          type: "dwell_progress",
          targetId: hit.id,
          progress: 1,
        });
      } else if (this.s.dwellStartedAtMs != null) {
        events.push({
          type: "dwell_progress",
          targetId: hit.id,
          progress: Math.min(
            1,
            (sample.tMs - this.s.dwellStartedAtMs) /
              INTERACTION.actionPadDwellMs,
          ),
        });
      }
      return events;
    }

    // Nothing relevant.
    if (this.s.phase === "key_dwell") {
      this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
      this.s.dwellKeyId = null;
      this.s.dwellStartedAtMs = null;
    }
    return events;
  }
}
