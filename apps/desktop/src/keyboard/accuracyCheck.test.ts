import { describe, expect, it } from "vitest";
import {
  computeAccuracyOffset,
  KeyboardAccuracyCheck,
} from "./accuracyCheck";
import {
  SPIKE_VALIDATION_RECORD_MS,
  SPIKE_VALIDATION_SETTLE_MS,
} from "../gaze/webEyeTrackSpikeTargets";

function runTarget(
  check: KeyboardAccuracyCheck,
  t0: number,
  sample: { xDeg: number; yDeg: number },
): number {
  let t = t0;
  check.confirmSpace(t);
  t += SPIKE_VALIDATION_SETTLE_MS + 1;
  check.pushSample({ tMs: t, ...sample }); // settle → record
  t += SPIKE_VALIDATION_RECORD_MS;
  check.pushSample({ tMs: t, ...sample }); // finish target
  return t + 1;
}

describe("keyboard accuracy check (05.3g)", () => {
  it("computes dx/dy offsets from mean gaze vs target", () => {
    const r = computeAccuracyOffset({
      targetDeg: { xDeg: 1, yDeg: -2 },
      samplesDeg: [
        { xDeg: 1.5, yDeg: -1.5 },
        { xDeg: 1.7, yDeg: -1.7 },
      ],
    });
    expect(r.dxDeg).toBeCloseTo(0.6, 5);
    expect(r.dyDeg).toBeCloseTo(0.4, 5);
    expect(r.errDeg).toBeCloseTo(Math.hypot(0.6, 0.4), 5);
  });

  it("records G→Q→M with settle then record windows", () => {
    const check = new KeyboardAccuracyCheck();
    check.start([
      { keyId: "g", xPx: 100, yPx: 200, xDeg: 0, yDeg: 0 },
      { keyId: "q", xPx: 50, yPx: 100, xDeg: -5, yDeg: -3 },
      { keyId: "m", xPx: 300, yPx: 400, xDeg: 4, yDeg: 2 },
    ]);
    expect(check.getSnapshot().targetKeyId).toBe("g");

    let t = 0;
    t = runTarget(check, t, { xDeg: 0.4, yDeg: 0.1 });
    expect(check.getSnapshot().results).toHaveLength(1);
    expect(check.getSnapshot().results[0]!.keyId).toBe("g");
    expect(check.getSnapshot().results[0]!.dxDeg).toBeCloseTo(0.4, 5);

    t = runTarget(check, t, { xDeg: -4.5, yDeg: -2.5 });
    expect(check.getSnapshot().results).toHaveLength(2);

    runTarget(check, t, { xDeg: 4.2, yDeg: 2.1 });
    const snap = check.getSnapshot();
    expect(snap.phase).toBe("done");
    expect(snap.results).toHaveLength(3);
    expect(snap.medianErrDeg).not.toBeNull();
  });
});
