/**
 * Moving-median filter for interaction hit-testing (Task 05.3c).
 * Decoder traces keep raw samples; only dwell/pad/special/candidate hits use this.
 */

import { INTERACTION } from "./interactionConstants";

function medianOf(values: number[]): number {
  const a = [...values].sort((x, y) => x - y);
  const m = a.length >> 1;
  if (a.length % 2 === 1) return a[m]!;
  return (a[m - 1]! + a[m]!) / 2;
}

export class MovingMedian2D {
  private readonly window: number;
  private readonly xs: number[] = [];
  private readonly ys: number[] = [];

  constructor(window = INTERACTION.hitTestMedianWindow) {
    this.window = Math.max(1, window | 0);
  }

  reset(): void {
    this.xs.length = 0;
    this.ys.length = 0;
  }

  push(x: number, y: number): { x: number; y: number } {
    this.xs.push(x);
    this.ys.push(y);
    while (this.xs.length > this.window) {
      this.xs.shift();
      this.ys.shift();
    }
    return this.value();
  }

  value(): { x: number; y: number } {
    if (!this.xs.length) return { x: 0, y: 0 };
    return { x: medianOf(this.xs), y: medianOf(this.ys) };
  }

  get size(): number {
    return this.xs.length;
  }
}
