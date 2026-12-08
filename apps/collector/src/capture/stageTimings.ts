/**
 * Rolling per-stage frame timings (Task 06.0b).
 */

export type StageName =
  | "draw"
  | "detect"
  | "crop"
  | "encode"
  | "store";

export type StageSample = Record<StageName, number>;

export type StageStats = {
  medianMs: number | null;
  p90Ms: number | null;
  n: number;
};

export type StageTimingReport = Record<StageName, StageStats>;

const CAP = 300;

export class StageTimingTracker {
  private samples: StageSample[] = [];

  push(sample: StageSample): void {
    this.samples.push(sample);
    if (this.samples.length > CAP) this.samples.shift();
  }

  get size(): number {
    return this.samples.length;
  }

  report(): StageTimingReport {
    return {
      draw: stats(this.samples.map((s) => s.draw)),
      detect: stats(this.samples.map((s) => s.detect)),
      crop: stats(this.samples.map((s) => s.crop)),
      encode: stats(this.samples.map((s) => s.encode)),
      store: stats(this.samples.map((s) => s.store)),
    };
  }
}

function stats(values: number[]): StageStats {
  if (!values.length) return { medianMs: null, p90Ms: null, n: 0 };
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  const median =
    s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  const p90 = s[Math.min(s.length - 1, Math.floor(0.9 * s.length))]!;
  return { medianMs: median, p90Ms: p90, n: s.length };
}
