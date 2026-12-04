/**
 * Pure helpers + race-safe async controller for Task 03.11 fullscreen
 * prepare → enter → freeze → restore lifecycle.
 *
 * Concurrency rules:
 * - One transition lock covers native entry AND any restoration it owns.
 * - Cancellation bumps generation; the in-flight entry keeps the lock and
 *   performs attempt-local restoration (teardown does not steal/clear it).
 * - New runEntry is refused until entry and restoration promises have settled.
 */

import type { PlaneBounds } from "../gaze/types";
import {
  geometrySnapshotsDiffer,
  planeMatchesFullscreenViewport,
  type WindowGeometrySnapshot,
} from "./windowGeometry";

export type FullscreenPrepareResult =
  | {
      ok: true;
      frozenWindow: WindowGeometrySnapshot;
      frozenPlane: PlaneBounds;
      devicePixelRatio: number;
    }
  | { ok: false; error: string };

/**
 * Decide whether preparing geometry is stable enough to freeze.
 * Requires confirmed native fullscreen, matching consecutive window snapshots,
 * and a plane that fills the logical inner viewport.
 */
export function evaluateFullscreenFreezeReady(options: {
  confirmedWindow: WindowGeometrySnapshot | null;
  previousWindow: WindowGeometrySnapshot | null;
  plane: PlaneBounds | null;
  devicePixelRatio: number;
}): FullscreenPrepareResult {
  const { confirmedWindow, previousWindow, plane, devicePixelRatio } = options;
  if (!confirmedWindow) {
    return { ok: false, error: "Window geometry unavailable during prepare." };
  }
  if (!confirmedWindow.fullscreen || confirmedWindow.decorations) {
    return {
      ok: false,
      error: "Native borderless fullscreen not confirmed.",
    };
  }
  if (!(devicePixelRatio > 0) || !Number.isFinite(devicePixelRatio)) {
    return { ok: false, error: "Invalid devicePixelRatio during prepare." };
  }
  if (
    previousWindow &&
    geometrySnapshotsDiffer(previousWindow, confirmedWindow)
  ) {
    return { ok: false, error: "Fullscreen window geometry still settling." };
  }
  if (!plane || !(plane.width > 100) || !(plane.height > 100)) {
    return { ok: false, error: "Fullscreen plane rect not ready." };
  }
  if (!planeMatchesFullscreenViewport(plane, confirmedWindow)) {
    return {
      ok: false,
      error:
        "Calibration plane does not yet fill the fullscreen viewport — not freezing prior/partial rect.",
    };
  }
  return {
    ok: true,
    frozenWindow: { ...confirmedWindow },
    frozenPlane: { ...plane },
    devicePixelRatio,
  };
}

export type EnterFullscreenResult = {
  ok: boolean;
  prior: WindowGeometrySnapshot | null;
  confirmed: WindowGeometrySnapshot | null;
  error?: string;
};

export type FullscreenTransitionDeps = {
  enterFullscreen: () => Promise<EnterFullscreenResult>;
  /** May throw — restore errors surface to callers. */
  restore: (prior: WindowGeometrySnapshot | null) => Promise<void>;
  readGeometry: () => Promise<WindowGeometrySnapshot | null>;
  readPlane: () => PlaneBounds | null;
  getDpr: () => number;
  sleep: (ms: number) => Promise<void>;
  maxSettleAttempts?: number;
};

export type FullscreenEntryOutcome =
  | {
      status: "committed";
      frozenWindow: WindowGeometrySnapshot;
      frozenPlane: PlaneBounds;
      devicePixelRatio: number;
    }
  | { status: "cancelled" }
  | { status: "failed"; error: string };

/**
 * Serializes fullscreen entry/teardown. Attempt-local priors; lock held until
 * entry and any owned restoration both settle.
 */
export class FullscreenTransitionController {
  private gen = 0;
  /** True while entry or restore is in flight. */
  private busy = false;
  /** Committed session prior — only set after successful commit. */
  private sessionPrior: WindowGeometrySnapshot | null = null;
  /** In-flight runEntry promise. */
  private entryPromise: Promise<FullscreenEntryOutcome> | null = null;
  /**
   * Shared in-flight teardown. Concurrent teardown() callers join this promise;
   * only its owner clears the lock in finally.
   */
  private teardownPromise: Promise<void> | null = null;
  /**
   * Teardown is waiting on in-flight entry and/or performing committed restore.
   * While set, entry's finally must not release the lock.
   */
  private teardownHoldingLock = false;
  private readonly deps: FullscreenTransitionDeps;

  constructor(deps: FullscreenTransitionDeps) {
    this.deps = deps;
  }

  isBusy(): boolean {
    return this.busy;
  }

  generation(): number {
    return this.gen;
  }

  /** Committed-session prior only (not in-flight attempt-local prior). */
  ownedPriorSnapshot(): WindowGeometrySnapshot | null {
    return this.sessionPrior ? { ...this.sessionPrior } : null;
  }

  /** Bump generation so in-flight entry aborts at the next await checkpoint. */
  requestCancel(): number {
    this.gen += 1;
    return this.gen;
  }

  private stale(myGen: number): boolean {
    return myGen !== this.gen;
  }

  private async restorePrior(
    prior: WindowGeometrySnapshot | null,
  ): Promise<void> {
    await this.deps.restore(prior);
  }

  /**
   * Cancel in-flight entry (if any) and restore committed session prior.
   * Concurrent callers share one in-flight promise; only that owner releases
   * the lock. While an entry is awaiting native enter, only bumps generation
   * and waits for that entry to own restoration — does not steal its prior.
   */
  async teardown(): Promise<void> {
    if (this.teardownPromise) {
      return this.teardownPromise;
    }

    this.gen += 1;
    this.teardownHoldingLock = true;
    this.busy = true;

    // Defer body so owner finally cannot run before teardownPromise is published.
    // An idle sync IIFE would clear teardownPromise in finally, then the
    // assignment below would stick a settled promise forever and block runEntry.
    const op = Promise.resolve()
      .then(async () => {
        if (this.entryPromise) {
          // In-flight entry keeps attempt-local prior and performs its restore.
          await this.entryPromise;
        }

        if (this.sessionPrior) {
          const prior = this.sessionPrior;
          this.sessionPrior = null;
          await this.restorePrior(prior);
        }
      })
      .finally(() => {
        // Only the coalesced-owner clears the lock / shared promise.
        this.teardownHoldingLock = false;
        this.busy = false;
        this.teardownPromise = null;
      });

    this.teardownPromise = op;
    return op;
  }

  /**
   * Enter native fullscreen, wait for stable plane, return freeze payload.
   * Holds busy through enter + any cancel/fail restoration.
   */
  async runEntry(): Promise<FullscreenEntryOutcome> {
    if (
      this.busy ||
      this.entryPromise ||
      this.teardownPromise ||
      this.teardownHoldingLock
    ) {
      return {
        status: "failed",
        error:
          "Fullscreen transition already in progress — wait for entry/teardown to finish.",
      };
    }
    if (this.sessionPrior) {
      return {
        status: "failed",
        error:
          "Previous fullscreen prior not torn down — cancel/restore before starting again.",
      };
    }

    const myGen = ++this.gen;
    this.busy = true;
    let attemptPrior: WindowGeometrySnapshot | null = null;

    const op = (async (): Promise<FullscreenEntryOutcome> => {
      try {
        const entered = await this.deps.enterFullscreen();
        // Attempt-local prior — never published to sessionPrior until commit.
        attemptPrior = entered.prior ? { ...entered.prior } : null;

        if (this.stale(myGen)) {
          await this.restorePrior(attemptPrior);
          attemptPrior = null;
          return { status: "cancelled" };
        }

        if (!entered.ok || !entered.confirmed) {
          await this.restorePrior(attemptPrior);
          attemptPrior = null;
          return {
            status: "failed",
            error:
              entered.error ??
              "Could not enter borderless fullscreen for feasibility.",
          };
        }

        let lastGeo = entered.confirmed;
        const attempts = this.deps.maxSettleAttempts ?? 40;
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          if (this.stale(myGen)) {
            await this.restorePrior(attemptPrior);
            attemptPrior = null;
            return { status: "cancelled" };
          }
          await this.deps.sleep(50);
          if (this.stale(myGen)) {
            await this.restorePrior(attemptPrior);
            attemptPrior = null;
            return { status: "cancelled" };
          }
          const geo = await this.deps.readGeometry();
          if (this.stale(myGen)) {
            await this.restorePrior(attemptPrior);
            attemptPrior = null;
            return { status: "cancelled" };
          }
          const plane = this.deps.readPlane();
          const ready = evaluateFullscreenFreezeReady({
            confirmedWindow: geo,
            previousWindow: lastGeo,
            plane,
            devicePixelRatio: this.deps.getDpr(),
          });
          if (geo) lastGeo = geo;
          if (ready.ok) {
            if (this.stale(myGen)) {
              await this.restorePrior(attemptPrior);
              attemptPrior = null;
              return { status: "cancelled" };
            }
            // Commit: publish session prior; release transition busy unless
            // teardown is already holding the lock.
            this.sessionPrior = attemptPrior;
            attemptPrior = null;
            return {
              status: "committed",
              frozenWindow: ready.frozenWindow,
              frozenPlane: ready.frozenPlane,
              devicePixelRatio: ready.devicePixelRatio,
            };
          }
        }

        if (this.stale(myGen)) {
          await this.restorePrior(attemptPrior);
          attemptPrior = null;
          return { status: "cancelled" };
        }
        await this.restorePrior(attemptPrior);
        attemptPrior = null;
        return {
          status: "failed",
          error:
            "Fullscreen geometry did not stabilize — not freezing a prior/partial plane. Retry.",
        };
      } catch (err) {
        const entryError = err instanceof Error ? err.message : String(err);
        try {
          await this.restorePrior(attemptPrior);
        } catch (restoreErr) {
          const restoreMsg =
            restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
          return {
            status: "failed",
            error: `${entryError} (restore also failed: ${restoreMsg})`,
          };
        }
        attemptPrior = null;
        return { status: "failed", error: entryError };
      } finally {
        this.entryPromise = null;
        // Teardown owns lock release when it is waiting on this entry.
        if (!this.teardownHoldingLock) {
          this.busy = false;
        }
      }
    })();

    this.entryPromise = op;
    return op;
  }
}
