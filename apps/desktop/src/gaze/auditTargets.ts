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
 * - Interleave revisits of distinct locations through the session,
 *   including after validation — avoids confounding location with order.
 * - Validation targets stay held-out; revisits never enter fit/norm.
 */
export function signalAuditPlan(options?: {
  seed?: number;
}): CalibrationTarget[] {
  const seed = options?.seed ?? 307;
  const rand = mulberry32(seed);
  const fit = shuffleInPlace([...ninePointTargets()], rand);
  const vals = [...validationTargets()];

  // Three geometrically distinct revisit sources from the shuffled fit list.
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
  const r4 = revisitTarget(cornerA, 4); // same location as r1, late in session

  // Blocks: early fit → revisit → mid fit → revisit → late fit →
  // partial val → revisit → remaining val → late revisit.
  const a = fit.slice(0, 3);
  const b = fit.slice(3, 6);
  const c = fit.slice(6);
  return [
    ...a,
    r1,
    ...b,
    r2,
    ...c,
    vals[0]!,
    vals[1]!,
    r3,
    vals[2]!,
    vals[3]!,
    r4,
  ];
}

export function isRevisitTargetId(id: string): boolean {
  return id.startsWith("revisit-");
}

export function isValidationTargetId(id: string): boolean {
  return id.startsWith("val-");
}
