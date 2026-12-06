/**
 * Candidate-bar replacement: gaze a non-top1 candidate ≥ 400 ms to swap the
 * last inserted word (Task 05.3 / 05.3c dwell grace).
 */

import { INTERACTION } from "./interactionConstants";

export type CandidateSlot = {
  index: 0 | 1 | 2;
  word: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CandidateReplaceEvent =
  | { type: "progress"; index: number; progress: number }
  | { type: "replace"; index: number; word: string };

function hit(slot: CandidateSlot, x: number, y: number): boolean {
  return (
    x >= slot.x &&
    x <= slot.x + slot.width &&
    y >= slot.y &&
    y <= slot.y + slot.height
  );
}

export function replaceLastInsertedWord(text: string, word: string): string {
  const trimmedEnd = text.replace(/\s+$/, "");
  const idx = trimmedEnd.lastIndexOf(" ");
  const prefix = idx >= 0 ? trimmedEnd.slice(0, idx + 1) : "";
  return `${prefix}${word} `;
}

export class CandidateReplaceMachine {
  private dwellIndex: number | null = null;
  private dwellStartedAtMs: number | null = null;
  private offSinceMs: number | null = null;

  reset(): void {
    this.dwellIndex = null;
    this.dwellStartedAtMs = null;
    this.offSinceMs = null;
  }

  step(options: {
    tMs: number;
    xPx: number;
    yPx: number;
    slots: CandidateSlot[];
  }): CandidateReplaceEvent[] {
    const { tMs, xPx, yPx, slots } = options;
    const events: CandidateReplaceEvent[] = [];
    const hitSlot = slots.find((s) => hit(s, xPx, yPx)) ?? null;
    const eligible = hitSlot && hitSlot.index !== 0 ? hitSlot : null;

    if (!eligible) {
      if (this.dwellIndex != null) {
        if (this.offSinceMs == null) this.offSinceMs = tMs;
        if (
          tMs - this.offSinceMs <=
          INTERACTION.dwellOffTargetGraceMs
        ) {
          return events;
        }
      }
      this.dwellIndex = null;
      this.dwellStartedAtMs = null;
      this.offSinceMs = null;
      return events;
    }

    this.offSinceMs = null;
    if (this.dwellIndex !== eligible.index) {
      this.dwellIndex = eligible.index;
      this.dwellStartedAtMs = tMs;
      events.push({ type: "progress", index: eligible.index, progress: 0 });
      return events;
    }
    if (this.dwellStartedAtMs == null) return events;
    const progress = Math.min(
      1,
      (tMs - this.dwellStartedAtMs) / INTERACTION.candidateReplaceDwellMs,
    );
    events.push({ type: "progress", index: eligible.index, progress });
    if (progress >= 1) {
      events.push({
        type: "replace",
        index: eligible.index,
        word: eligible.word,
      });
      this.dwellIndex = null;
      this.dwellStartedAtMs = null;
    }
    return events;
  }
}
