import { describe, expect, it, vi } from "vitest";
import {
  evaluateFullscreenFreezeReady,
  FullscreenTransitionController,
  type EnterFullscreenResult,
} from "./fullscreenLifecycle";
import type { WindowGeometrySnapshot } from "./windowGeometry";

const fullscreenWindow: WindowGeometrySnapshot = {
  outerX: 0,
  outerY: 0,
  outerWidth: 2880,
  outerHeight: 1800,
  innerWidth: 2880,
  innerHeight: 1800,
  scaleFactor: 2,
  fullscreen: true,
  decorations: false,
};

const priorWindow: WindowGeometrySnapshot = {
  ...fullscreenWindow,
  fullscreen: false,
  decorations: true,
  outerWidth: 1200,
  outerHeight: 800,
  innerWidth: 1200,
  innerHeight: 760,
  scaleFactor: 1,
};

describe("fullscreenLifecycle ready helper", () => {
  it("does not freeze decorated or unsettled geometry", () => {
    expect(
      evaluateFullscreenFreezeReady({
        confirmedWindow: { ...fullscreenWindow, decorations: true },
        previousWindow: fullscreenWindow,
        plane: { left: 0, top: 0, width: 1440, height: 900 },
        devicePixelRatio: 2,
      }).ok,
    ).toBe(false);
    expect(
      evaluateFullscreenFreezeReady({
        confirmedWindow: fullscreenWindow,
        previousWindow: { ...fullscreenWindow, outerX: 20 },
        plane: { left: 0, top: 0, width: 1440, height: 900 },
        devicePixelRatio: 2,
      }).ok,
    ).toBe(false);
  });

  it("freezes only when plane fills logical fullscreen viewport", () => {
    const ready = evaluateFullscreenFreezeReady({
      confirmedWindow: fullscreenWindow,
      previousWindow: fullscreenWindow,
      plane: { left: 0, top: 0, width: 1440, height: 900 },
      devicePixelRatio: 2,
    });
    expect(ready.ok).toBe(true);
  });
});

describe("FullscreenTransitionController race safety", () => {
  it("restores owned prior when cancelled after native entry resolves", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    let resolveEnter!: (v: EnterFullscreenResult) => void;
    const enterPromise = new Promise<EnterFullscreenResult>((r) => {
      resolveEnter = r;
    });

    const controller = new FullscreenTransitionController({
      enterFullscreen: () => enterPromise,
      restore: async (prior) => {
        restores.push(prior ? { ...prior } : null);
      },
      readGeometry: async () => fullscreenWindow,
      readPlane: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
      getDpr: () => 2,
      sleep: async () => undefined,
      maxSettleAttempts: 2,
    });

    const entry = controller.runEntry();
    controller.requestCancel();
    resolveEnter({
      ok: true,
      prior: priorWindow,
      confirmed: fullscreenWindow,
    });
    const outcome = await entry;
    expect(outcome.status).toBe("cancelled");
    expect(restores.length).toBeGreaterThanOrEqual(1);
    expect(restores[0]?.decorations).toBe(true);
    expect(restores[0]?.fullscreen).toBe(false);
    expect(controller.ownedPriorSnapshot()).toBeNull();
    expect(controller.isBusy()).toBe(false);
  });

  it("restores prior from failed entry after partial mutation", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => ({
        ok: false,
        prior: priorWindow,
        confirmed: {
          ...fullscreenWindow,
          fullscreen: false,
          decorations: false,
        },
        error: "Native fullscreen not confirmed",
      }),
      restore: async (prior) => {
        restores.push(prior ? { ...prior } : null);
      },
      readGeometry: async () => null,
      readPlane: () => null,
      getDpr: () => 2,
      sleep: async () => undefined,
    });

    const outcome = await controller.runEntry();
    expect(outcome.status).toBe("failed");
    expect(restores).toHaveLength(1);
    expect(restores[0]).toEqual(priorWindow);
    expect(controller.isBusy()).toBe(false);
  });

  it("aborts before mutation when enter reports null prior", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => ({
        ok: false,
        prior: null,
        confirmed: null,
        error: "geometry read failed before mutation",
      }),
      restore: async (prior) => {
        restores.push(prior);
      },
      readGeometry: async () => null,
      readPlane: () => null,
      getDpr: () => 2,
      sleep: async () => undefined,
    });
    const outcome = await controller.runEntry();
    expect(outcome.status).toBe("failed");
    expect(restores).toEqual([null]);
  });

  it("rejects concurrent starts while busy and commits when stable", async () => {
    let enterCalls = 0;
    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => {
        enterCalls += 1;
        return {
          ok: true,
          prior: priorWindow,
          confirmed: fullscreenWindow,
        };
      },
      restore: async () => undefined,
      readGeometry: async () => fullscreenWindow,
      readPlane: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
      getDpr: () => 2,
      sleep: async () => undefined,
      maxSettleAttempts: 3,
    });

    const first = controller.runEntry();
    const second = await controller.runEntry();
    expect(second.status).toBe("failed");
    if (second.status === "failed") {
      expect(second.error).toMatch(/already in progress/i);
    }
    const committed = await first;
    expect(committed.status).toBe("committed");
    expect(enterCalls).toBe(1);
    expect(controller.ownedPriorSnapshot()?.decorations).toBe(true);

    await controller.teardown();
    expect(controller.ownedPriorSnapshot()).toBeNull();
  });

  it("teardown bumps generation so a late settle loop restores", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    let sleeps = 0;
    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => ({
        ok: true,
        prior: priorWindow,
        confirmed: fullscreenWindow,
      }),
      restore: async (prior) => {
        restores.push(prior ? { ...prior } : null);
      },
      readGeometry: async () => fullscreenWindow,
      // Unstable plane until after cancel.
      readPlane: () => ({ left: 40, top: 40, width: 800, height: 450 }),
      getDpr: () => 2,
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 1) {
          await controller.teardown();
        }
      },
      maxSettleAttempts: 5,
    });

    const outcome = await controller.runEntry();
    expect(outcome.status).toBe("cancelled");
    expect(restores.length).toBeGreaterThanOrEqual(1);
    expect(restores.some((r) => r?.decorations === true)).toBe(true);
  });
});

describe("session invalidation triggers restore ownership handoff", () => {
  it("controller teardown is idempotent after invalidate-style cancel", async () => {
    const restore = vi.fn(async () => undefined);
    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => ({
        ok: true,
        prior: priorWindow,
        confirmed: fullscreenWindow,
      }),
      restore,
      readGeometry: async () => fullscreenWindow,
      readPlane: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
      getDpr: () => 2,
      sleep: async () => undefined,
      maxSettleAttempts: 2,
    });
    await controller.runEntry();
    await controller.teardown();
    await controller.teardown();
    expect(restore).toHaveBeenCalled();
    expect(controller.isBusy()).toBe(false);
  });
});
