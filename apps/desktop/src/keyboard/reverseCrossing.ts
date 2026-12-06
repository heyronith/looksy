/**
 * Reverse-crossing state machine (Task 05.3b / 05.3c).
 *
 * Interaction hit-tests use a 5-sample moving median; the swipe trace keeps
 * raw samples. Dwells tolerate ≤150 ms off-target; pads tolerate transit over
 * other keys until a >200 ms rest or a 1.5 s timeout.
 */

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
  | { type: "word_start"; keyId: KeyId; tMs: number }
  | { type: "word_end"; keyId: KeyId; tMs: number; trace: GazeSampleIn[] }
  | { type: "word_cancel"; reason: "face_lost" | "timeout" | "manual" }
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
  dwellOffSinceMs: number | null;
  padKeyId: KeyId | null;
  pad: KeyRectPx | null;
  padAppearedAtMs: number | null;
  padEnteredAtMs: number | null;
  padForeignKeyId: KeyId | null;
  padForeignSinceMs: number | null;
  specialKeyId: "backspace" | "space" | "enter" | null;
  specialStartedAtMs: number | null;
  specialOffSinceMs: number | null;
  swipeStartedAtMs: number | null;
  swipeTrace: GazeSampleIn[];
  endKeyLastHitIndex: number | null;
  faceLostSinceMs: number | null;
};

function hitPad(pad: KeyRectPx, x: number, y: number): boolean {
  return (
    x >= pad.x &&
    x <= pad.x + pad.width &&
    y >= pad.y &&
    y <= pad.y + pad.height
  );
}

export class ReverseCrossingMachine {
  private s: Internal = this.freshState();
  private median = new MovingMedian2D();
  private lastTMs: number | null = null;
  private lastSmoothed: { x: number; y: number } = { x: 0, y: 0 };

  private freshState(): Internal {
    return {
      wordInProgress: false,
      phase: "idle",
      dwellKeyId: null,
      dwellStartedAtMs: null,
      dwellOffSinceMs: null,
      padKeyId: null,
      pad: null,
      padAppearedAtMs: null,
      padEnteredAtMs: null,
      padForeignKeyId: null,
      padForeignSinceMs: null,
      specialKeyId: null,
      specialStartedAtMs: null,
      specialOffSinceMs: null,
      swipeStartedAtMs: null,
      swipeTrace: [],
      endKeyLastHitIndex: null,
      faceLostSinceMs: null,
    };
  }

  getSnapshot(): ReverseCrossingSnapshot {
    let dwellProgress = 0;
    let dwellTargetId: string | null = null;
    if (
      (this.s.phase === "key_dwell" || this.s.phase === "pad_visible") &&
      this.s.dwellStartedAtMs != null &&
      this.s.dwellKeyId
    ) {
      dwellTargetId = this.s.dwellKeyId;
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

  /** Latest moving-median gaze (for candidate hit-testing). */
  getSmoothedGazePx(): { x: number; y: number } {
    return { ...this.lastSmoothed };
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
    this.s.endKeyLastHitIndex = null;
    this.hidePad();
    this.s.phase = "idle";
  }

  getSwipeTraceLength(): number {
    return this.s.swipeTrace.length;
  }

  private hidePad(): void {
    this.s.pad = null;
    this.s.padKeyId = null;
    this.s.padAppearedAtMs = null;
    this.s.padEnteredAtMs = null;
    this.s.padForeignKeyId = null;
    this.s.padForeignSinceMs = null;
    this.s.dwellKeyId = null;
    this.s.dwellStartedAtMs = null;
    this.s.dwellOffSinceMs = null;
  }

  private clearPadForeign(): void {
    this.s.padForeignKeyId = null;
    this.s.padForeignSinceMs = null;
  }

  /** Returns true if the pad should be dismissed for foreign-key rest. */
  private updatePadForeignRest(
    hit: KeyRectPx | null,
    tMs: number,
  ): boolean {
    if (
      hit &&
      hit.kind === "letter" &&
      this.s.padKeyId != null &&
      hit.id !== this.s.padKeyId
    ) {
      if (this.s.padForeignKeyId !== hit.id) {
        this.s.padForeignKeyId = hit.id;
        this.s.padForeignSinceMs = tMs;
        return false;
      }
      if (
        this.s.padForeignSinceMs != null &&
        tMs - this.s.padForeignSinceMs > INTERACTION.padForeignKeyRestMs
      ) {
        return true;
      }
      return false;
    }
    // Not resting on a foreign letter key — clear foreign rest timer.
    if (!hit || hit.id === this.s.padKeyId || hit.kind !== "letter") {
      this.clearPadForeign();
    }
    return false;
  }

  step(
    geo: KeyboardGeometryPx,
    sample: GazeSampleIn,
  ): ReverseCrossingEvent[] {
    this.lastTMs = sample.tMs;
    const events: ReverseCrossingEvent[] = [];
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

    // Interaction hits use the smoothed point; raw samples feed the trace.
    const hit = hitTestKey(geo, sm.x, sm.y);
    const rawHit = hitTestKey(geo, sample.xPx, sample.yPx);
    const onPad =
      this.s.pad != null ? hitPad(this.s.pad, sm.x, sm.y) : false;

    if (this.s.wordInProgress) {
      this.s.swipeTrace.push(sample);
      if (
        this.s.phase !== "pad_entered" &&
        rawHit &&
        rawHit.kind === "letter" &&
        ((this.s.padKeyId != null && rawHit.id === this.s.padKeyId) ||
          (this.s.phase === "key_dwell" &&
            this.s.dwellKeyId === rawHit.id))
      ) {
        this.s.endKeyLastHitIndex = this.s.swipeTrace.length - 1;
      }
    }

    // --- Pad entered ---
    if (
      this.s.phase === "pad_entered" &&
      this.s.padKeyId &&
      this.s.padEnteredAtMs != null
    ) {
      if (
        sample.tMs - this.s.padEnteredAtMs >
        INTERACTION.reverseCrossingWindowMs
      ) {
        const hadPad = this.s.pad != null;
        this.hidePad();
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        if (hadPad) events.push({ type: "pad_hidden" });
        return events;
      }
      // Return: smoothed gaze on the original key.
      if (hit && hit.id === this.s.padKeyId && hit.kind === "letter") {
        const keyId = this.s.padKeyId;
        if (!this.s.wordInProgress) {
          this.s.wordInProgress = true;
          this.s.swipeStartedAtMs = sample.tMs;
          this.s.swipeTrace = [sample];
          this.s.endKeyLastHitIndex = null;
          this.hidePad();
          this.s.phase = "swiping";
          events.push({ type: "pad_hidden" });
          events.push({ type: "word_start", keyId, tMs: sample.tMs });
        } else {
          const cut = this.s.endKeyLastHitIndex;
          const trace =
            cut != null
              ? this.s.swipeTrace.slice(0, cut + 1)
              : [...this.s.swipeTrace];
          this.s.wordInProgress = false;
          this.s.swipeTrace = [];
          this.s.swipeStartedAtMs = null;
          this.s.endKeyLastHitIndex = null;
          this.hidePad();
          this.s.phase = "idle";
          events.push({ type: "pad_hidden" });
          events.push({ type: "word_end", keyId, tMs: sample.tMs, trace });
        }
        return events;
      }
      if (onPad) {
        this.clearPadForeign();
        return events;
      }
      if (this.updatePadForeignRest(hit, sample.tMs)) {
        this.hidePad();
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        events.push({ type: "pad_hidden" });
      }
      return events;
    }

    // --- Pad visible ---
    if (this.s.phase === "pad_visible" && this.s.pad && this.s.padKeyId) {
      if (
        this.s.padAppearedAtMs != null &&
        sample.tMs - this.s.padAppearedAtMs >
          INTERACTION.reverseCrossingWindowMs
      ) {
        this.hidePad();
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        events.push({ type: "pad_hidden" });
        return events;
      }
      if (onPad) {
        this.s.phase = "pad_entered";
        this.s.padEnteredAtMs = sample.tMs;
        this.clearPadForeign();
        return events;
      }
      if (hit && hit.id === this.s.padKeyId && hit.kind === "letter") {
        this.clearPadForeign();
        return events;
      }
      if (this.updatePadForeignRest(hit, sample.tMs)) {
        this.hidePad();
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        events.push({ type: "pad_hidden" });
      }
      return events;
    }

    // --- Special keys (smoothed), with dwell grace ---
    if (
      hit &&
      hit.kind === "special" &&
      (hit.id === "backspace" || hit.id === "space" || hit.id === "enter")
    ) {
      if (
        this.s.phase !== "special_dwell" ||
        this.s.specialKeyId !== hit.id
      ) {
        this.hidePad();
        this.s.phase = "special_dwell";
        this.s.specialKeyId = hit.id;
        this.s.specialStartedAtMs = sample.tMs;
        this.s.specialOffSinceMs = null;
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
      }
      return events;
    }

    // Special dwell off-target grace.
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

    // --- Letter dwell with grace ---
    if (hit && hit.kind === "letter") {
      const onSame =
        this.s.dwellKeyId === hit.id &&
        (this.s.phase === "key_dwell" || this.s.phase === "pad_visible");

      if (
        this.s.phase === "key_dwell" &&
        this.s.dwellKeyId != null &&
        this.s.dwellKeyId !== hit.id
      ) {
        // Excursion to another letter — grace before reset.
        if (this.s.dwellOffSinceMs == null) {
          this.s.dwellOffSinceMs = sample.tMs;
        }
        if (
          sample.tMs - this.s.dwellOffSinceMs <=
          INTERACTION.dwellOffTargetGraceMs
        ) {
          // Still counting original dwell; ignore foreign key briefly.
          if (this.s.dwellStartedAtMs != null && this.s.dwellKeyId) {
            events.push({
              type: "dwell_progress",
              targetId: this.s.dwellKeyId,
              progress: Math.min(
                1,
                (sample.tMs - this.s.dwellStartedAtMs) /
                  INTERACTION.actionPadDwellMs,
              ),
            });
          }
          return events;
        }
        // Grace expired — start dwell on the new key.
        this.s.phase = "key_dwell";
        this.s.dwellKeyId = hit.id;
        this.s.dwellStartedAtMs = sample.tMs;
        this.s.dwellOffSinceMs = null;
        if (this.s.wordInProgress) {
          this.s.endKeyLastHitIndex = this.s.swipeTrace.length - 1;
        }
        events.push({
          type: "dwell_progress",
          targetId: hit.id,
          progress: 0,
        });
        return events;
      }

      if (
        !onSame ||
        this.s.phase === "idle" ||
        this.s.phase === "swiping"
      ) {
        this.s.phase = "key_dwell";
        this.s.dwellKeyId = hit.id;
        this.s.dwellStartedAtMs = sample.tMs;
        this.s.dwellOffSinceMs = null;
        if (this.s.wordInProgress) {
          this.s.endKeyLastHitIndex = this.s.swipeTrace.length - 1;
        }
        events.push({
          type: "dwell_progress",
          targetId: hit.id,
          progress: 0,
        });
        return events;
      }

      // On-target dwell continuation.
      this.s.dwellOffSinceMs = null;
      if (
        this.s.dwellStartedAtMs != null &&
        sample.tMs - this.s.dwellStartedAtMs >= INTERACTION.actionPadDwellMs
      ) {
        const pad = actionPadInStrip(hit, geo);
        this.s.pad = pad;
        this.s.padKeyId = hit.id;
        this.s.padAppearedAtMs = sample.tMs;
        this.s.phase = "pad_visible";
        this.clearPadForeign();
        if (this.s.wordInProgress) {
          this.s.endKeyLastHitIndex = this.s.swipeTrace.length - 1;
        }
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

    // Off all keys during letter dwell — grace then cancel.
    if (this.s.phase === "key_dwell" && this.s.dwellKeyId) {
      if (this.s.dwellOffSinceMs == null) {
        this.s.dwellOffSinceMs = sample.tMs;
      } else if (
        sample.tMs - this.s.dwellOffSinceMs >
        INTERACTION.dwellOffTargetGraceMs
      ) {
        this.s.phase = this.s.wordInProgress ? "swiping" : "idle";
        this.s.dwellKeyId = null;
        this.s.dwellStartedAtMs = null;
        this.s.dwellOffSinceMs = null;
      }
      return events;
    }

    return events;
  }
}
