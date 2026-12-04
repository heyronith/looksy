/**
 * Pure helpers + race-safe async controller for Task 03.11 fullscreen
 * prepare → enter → freeze → restore lifecycle.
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
 * Serializes fullscreen entry/teardown. Owns the pre-mutation prior snapshot so
 * cancel / generation bump / unmount after native entry always restores.
 */
export class FullscreenTransitionController {
  private gen = 0;
  private busy = false;
  private ownedPrior: WindowGeometrySnapshot | null = null;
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

  ownedPriorSnapshot(): WindowGeometrySnapshot | null {
    return this.ownedPrior ? { ...this.ownedPrior } : null;
  }

  /** Bump generation so in-flight entry aborts at the next await checkpoint. */
  requestCancel(): number {
    this.gen += 1;
    return this.gen;
  }

  /**
   * Restore owned prior (if any) and clear ownership. Safe to call repeatedly.
   * Bumps generation so any still-running entry treats itself as cancelled.
   */
  async teardown(): Promise<void> {
    this.gen += 1;
    const prior = this.ownedPrior;
    this.ownedPrior = null;
    await this.deps.restore(prior);
    this.busy = false;
  }

  private stale(myGen: number): boolean {
    return myGen !== this.gen;
  }

  private async abortOwned(): Promise<FullscreenEntryOutcome> {
    const prior = this.ownedPrior;
    this.ownedPrior = null;
    await this.deps.restore(prior);
    // This entry attempt is finished (cancelled); always clear busy so a later
    // start is not stranded. A concurrent runEntry is refused while busy was
    // true, so no newer owner relies on this flag remaining set.
    this.busy = false;
    return { status: "cancelled" };
  }

  /**
   * Enter native fullscreen, wait for stable plane, return freeze payload.
   * Checks cancellation after every await and restores owned prior on abort.
   */
  async runEntry(): Promise<FullscreenEntryOutcome> {
    if (this.busy) {
      return {
        status: "failed",
        error:
          "Fullscreen transition already in progress — wait for teardown before starting again.",
      };
    }
    // A committed session still owns its prior until teardown; refuse a second
    // entry that would orphan the first restore snapshot.
    if (this.ownedPrior) {
      return {
        status: "failed",
        error:
          "Previous fullscreen prior not torn down — cancel/restore before starting again.",
      };
    }
    const myGen = ++this.gen;
    this.busy = true;

    try {
      const entered = await this.deps.enterFullscreen();
      // Always capture prior from the entry attempt (even on failure) so partial
      // decoration/fullscreen mutations can be restored.
      if (entered.prior) {
        this.ownedPrior = { ...entered.prior };
      }

      if (this.stale(myGen)) {
        return await this.abortOwned();
      }

      if (!entered.ok || !entered.confirmed) {
        const prior = this.ownedPrior;
        this.ownedPrior = null;
        await this.deps.restore(prior);
        this.busy = false;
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
          return await this.abortOwned();
        }
        await this.deps.sleep(50);
        if (this.stale(myGen)) {
          return await this.abortOwned();
        }
        const geo = await this.deps.readGeometry();
        if (this.stale(myGen)) {
          return await this.abortOwned();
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
            return await this.abortOwned();
          }
          this.busy = false;
          return {
            status: "committed",
            frozenWindow: ready.frozenWindow,
            frozenPlane: ready.frozenPlane,
            devicePixelRatio: ready.devicePixelRatio,
          };
        }
      }

      if (this.stale(myGen)) {
        return await this.abortOwned();
      }
      const prior = this.ownedPrior;
      this.ownedPrior = null;
      await this.deps.restore(prior);
      this.busy = false;
      return {
        status: "failed",
        error:
          "Fullscreen geometry did not stabilize — not freezing a prior/partial plane. Retry.",
      };
    } catch (err) {
      const prior = this.ownedPrior;
      this.ownedPrior = null;
      await this.deps.restore(prior);
      this.busy = false;
      return {
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
