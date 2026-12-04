import { ninePointTargets, validationTargets } from "./targets";
import type { CalibrationTarget } from "./types";

/** Seeded PRNG (Mulberry32) for reproducible shuffle in tests / exports. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleInPlace<T>(items: T[], rand: () => number): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

function revisitTarget(
  source: CalibrationTarget,
  index: number,
): CalibrationTarget {
  return {
    id: `revisit-${source.id}-${index}`,
    x: source.x,
    y: source.y,
    revisitOf: source.id,
  };
}

/**
 * Task 03.7 audit plan:
 * - Shuffle 9 fit targets (seeded).
 * - Interleave revisits only **after** their source first visit (every seed).
 * - Include revisits after validation; never put revisits/val in fit/norm.
 */
export function signalAuditPlan(options?: {
  seed?: number;
}): CalibrationTarget[] {
  const seed = options?.seed ?? 307;
  const rand = mulberry32(seed);
  const fit = shuffleInPlace([...ninePointTargets()], rand);
  const vals = [...validationTargets()];

  const center =
    fit.find((t) => Math.abs(t.x - 0.5) < 1e-9 && Math.abs(t.y - 0.5) < 1e-9) ??
    fit[4]!;
  const cornerA =
    fit.find((t) => t.id !== center.id && (t.x < 0.2 || t.x > 0.8)) ?? fit[0]!;
  const cornerB =
    fit.find(
      (t) =>
        t.id !== center.id &&
        t.id !== cornerA.id &&
        (t.y < 0.2 || t.y > 0.8),
    ) ?? fit[fit.length - 1]!;

  const r1 = revisitTarget(cornerA, 1);
  const r2 = revisitTarget(center, 2);
  const r3 = revisitTarget(cornerB, 3);
  const r4 = revisitTarget(cornerA, 4);

  const plan: CalibrationTarget[] = [];
  const seen = new Set<string>();
  let fitEmitted = 0;
  let insertedR1 = false;
  let insertedR2 = false;

  const flushEarlyRevisits = () => {
    if (!insertedR1 && seen.has(cornerA.id) && fitEmitted >= 3) {
      plan.push(r1);
      insertedR1 = true;
    }
    if (!insertedR2 && seen.has(center.id) && fitEmitted >= 6) {
      plan.push(r2);
      insertedR2 = true;
    }
  };

  for (const t of fit) {
    plan.push(t);
    seen.add(t.id);
    fitEmitted += 1;
    flushEarlyRevisits();
  }
  // Sources are all emitted; ensure early revisits exist before validation.
  if (!insertedR1) {
    plan.push(r1);
    insertedR1 = true;
  }
  if (!insertedR2) {
    plan.push(r2);
    insertedR2 = true;
  }

  plan.push(vals[0]!, vals[1]!, r3, vals[2]!, vals[3]!, r4);

  // Invariant: every revisit appears after its source.
  const indexOf = (id: string) => plan.findIndex((t) => t.id === id);
  for (const t of plan) {
    if (!t.revisitOf) continue;
    const src = indexOf(t.revisitOf);
    const rev = indexOf(t.id);
    if (src < 0 || rev < 0 || src >= rev) {
      throw new Error(
        `Audit plan invariant violated: revisit ${t.id} before source ${t.revisitOf}`,
      );
    }
  }
  return plan;
}

/** Visit order metadata for export (1-based presentation index). */
export function visitOrderMap(
  targets: CalibrationTarget[],
): Record<string, number> {
  const out: Record<string, number> = {};
  targets.forEach((t, i) => {
    out[t.id] = i + 1;
  });
  return out;
}

export function isRevisitTargetId(id: string): boolean {
  return id.startsWith("revisit-");
}

export function isValidationTargetId(id: string): boolean {
  return id.startsWith("val-");
}

/** New seed per session; tests inject explicitly. */
export function freshAuditSeed(nowMs: number = Date.now()): number {
  return (Math.floor(nowMs) ^ (Math.floor(Math.random() * 0xffffffff) >>> 0)) >>> 0;
}
