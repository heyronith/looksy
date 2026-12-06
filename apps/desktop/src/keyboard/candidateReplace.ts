/**
 * Candidate-bar replacement: gaze a non-top1 candidate ≥ 400 ms to swap the
 * last inserted word (Task 05.3).
 */

import { INTERACTION } from "./interactionConstants";

export type CandidateSlot = {
  index: 0 | 1 | 2;
  word: string;
  /** CSS px bounds of the candidate chip. */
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

/**
 * Replace the trailing word in `text` (including optional trailing space)
 * with `word` + space.
 */
export function replaceLastInsertedWord(text: string, word: string): string {
  const trimmedEnd = text.replace(/\s+$/, "");
  const idx = trimmedEnd.lastIndexOf(" ");
  const prefix = idx >= 0 ? trimmedEnd.slice(0, idx + 1) : "";
  return `${prefix}${word} `;
}

export class CandidateReplaceMachine {
  private dwellIndex: number | null = null;
  private dwellStartedAtMs: number | null = null;

  reset(): void {
    this.dwellIndex = null;
    this.dwellStartedAtMs = null;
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
    // Only non-top1 candidates replace.
    if (!hitSlot || hitSlot.index === 0) {
      this.dwellIndex = null;
      this.dwellStartedAtMs = null;
      return events;
    }
    if (this.dwellIndex !== hitSlot.index) {
      this.dwellIndex = hitSlot.index;
      this.dwellStartedAtMs = tMs;
      events.push({ type: "progress", index: hitSlot.index, progress: 0 });
      return events;
    }
    if (this.dwellStartedAtMs == null) return events;
    const progress = Math.min(
      1,
      (tMs - this.dwellStartedAtMs) / INTERACTION.candidateReplaceDwellMs,
    );
    events.push({ type: "progress", index: hitSlot.index, progress });
    if (progress >= 1) {
      events.push({
        type: "replace",
        index: hitSlot.index,
        word: hitSlot.word,
      });
      this.dwellIndex = null;
      this.dwellStartedAtMs = null;
    }
    return events;
  }
}
