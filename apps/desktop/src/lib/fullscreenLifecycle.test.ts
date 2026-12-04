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

const priorB: WindowGeometrySnapshot = {
  ...priorWindow,
  outerX: 40,
  outerWidth: 1100,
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
  it("restores attempt-local prior when cancelled after native entry resolves", async () => {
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
    expect(restores).toHaveLength(1);
    expect(restores[0]).toEqual(priorWindow);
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
    const committed = await first;
    expect(committed.status).toBe("committed");
    expect(enterCalls).toBe(1);
    expect(controller.ownedPriorSnapshot()?.decorations).toBe(true);

    await controller.teardown();
    expect(controller.ownedPriorSnapshot()).toBeNull();
  });

  it("surfaces restore errors from failed entry cleanup", async () => {
    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => ({
        ok: false,
        prior: priorWindow,
        confirmed: null,
        error: "enter failed",
      }),
      restore: async () => {
        throw new Error("native restore blew up");
      },
      readGeometry: async () => null,
      readPlane: () => null,
      getDpr: () => 2,
      sleep: async () => undefined,
    });
    const outcome = await controller.runEntry();
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") {
      expect(outcome.error).toMatch(/native restore blew up/);
    }
    expect(controller.isBusy()).toBe(false);
  });
});

describe("deferred-promise: teardown does not release lock before entry settles", () => {
  it("refuses B while A entry is pending after teardown; restores A prior once; then allows B", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    let resolveEnterA!: (v: EnterFullscreenResult) => void;
    const enterA = new Promise<EnterFullscreenResult>((r) => {
      resolveEnterA = r;
    });
    let enterCalls = 0;

    const controller = new FullscreenTransitionController({
      enterFullscreen: () => {
        enterCalls += 1;
        if (enterCalls === 1) return enterA;
        return Promise.resolve({
          ok: true,
          prior: priorB,
          confirmed: fullscreenWindow,
        });
      },
      restore: async (prior) => {
        restores.push(prior ? { ...prior } : null);
      },
      readGeometry: async () => fullscreenWindow,
      readPlane: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
      getDpr: () => 2,
      sleep: async () => undefined,
      maxSettleAttempts: 2,
    });

    const entryA = controller.runEntry();
    expect(controller.isBusy()).toBe(true);

    // Teardown while A is still awaiting native enter — must not clear lock early.
    const teardownDone = controller.teardown();
    expect(controller.isBusy()).toBe(true);

    const entryBWhilePending = await controller.runEntry();
    expect(entryBWhilePending.status).toBe("failed");
    if (entryBWhilePending.status === "failed") {
      expect(entryBWhilePending.error).toMatch(/already in progress/i);
    }
    expect(enterCalls).toBe(1);

    resolveEnterA({
      ok: true,
      prior: priorWindow,
      confirmed: fullscreenWindow,
    });

    const outcomeA = await entryA;
    expect(outcomeA.status).toBe("cancelled");
    await teardownDone;

    // Exactly one restoration of A's prior (entry owns it; teardown does not double).
    expect(restores).toEqual([priorWindow]);
    expect(controller.isBusy()).toBe(false);

    const entryB = await controller.runEntry();
    expect(entryB.status).toBe("committed");
    expect(enterCalls).toBe(2);
    expect(controller.ownedPriorSnapshot()).toEqual(priorB);
  });

  it("refuses B while committed A's restore is still awaiting", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    let resolveRestore!: () => void;
    const restoreGate = new Promise<void>((r) => {
      resolveRestore = r;
    });
    let restoreStarted = false;

    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => ({
        ok: true,
        prior: priorWindow,
        confirmed: fullscreenWindow,
      }),
      restore: async (prior) => {
        restoreStarted = true;
        restores.push(prior ? { ...prior } : null);
        await restoreGate;
      },
      readGeometry: async () => fullscreenWindow,
      readPlane: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
      getDpr: () => 2,
      sleep: async () => undefined,
      maxSettleAttempts: 2,
    });

    const committed = await controller.runEntry();
    expect(committed.status).toBe("committed");
    expect(controller.isBusy()).toBe(false);

    const teardownDone = controller.teardown();
    // Flush until restore awaits its deferred gate (lock still held).
    for (let i = 0; i < 10 && !restoreStarted; i += 1) {
      await Promise.resolve();
    }
    expect(restoreStarted).toBe(true);
    expect(controller.isBusy()).toBe(true);

    const entryB = await controller.runEntry();
    expect(entryB.status).toBe("failed");
    if (entryB.status === "failed") {
      expect(entryB.error).toMatch(/already in progress/i);
    }

    resolveRestore();
    await teardownDone;
    expect(controller.isBusy()).toBe(false);
    expect(restores).toEqual([priorWindow]);

    const entryBAfter = await controller.runEntry();
    expect(entryBAfter.status).toBe("committed");
  });
});

describe("session invalidation / idempotent teardown", () => {
  it("controller teardown is idempotent after committed restore", async () => {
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
    expect(restore).toHaveBeenCalledTimes(1);
    expect(controller.isBusy()).toBe(false);
  });
});

describe("idle teardown does not strand a settled teardownPromise", () => {
  function makeController(
    restore: (prior: WindowGeometrySnapshot | null) => Promise<void> = async () =>
      undefined,
  ) {
    return new FullscreenTransitionController({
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
  }

  it("fresh controller: await teardown() then runEntry commits", async () => {
    const controller = makeController();
    await controller.teardown();
    expect(controller.isBusy()).toBe(false);
    const entry = await controller.runEntry();
    expect(entry.status).toBe("committed");
  });

  it("repeated idle teardown then runEntry commits", async () => {
    const controller = makeController();
    await controller.teardown();
    await controller.teardown();
    await controller.teardown();
    expect(controller.isBusy()).toBe(false);
    const entry = await controller.runEntry();
    expect(entry.status).toBe("committed");
  });

  it("committed restore then idle teardown then runEntry commits", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    const controller = makeController(async (prior) => {
      restores.push(prior ? { ...prior } : null);
    });
    expect((await controller.runEntry()).status).toBe("committed");
    await controller.teardown();
    expect(restores).toEqual([priorWindow]);
    // Idle teardown after restore must not block the next entry.
    await controller.teardown();
    expect(controller.isBusy()).toBe(false);
    const entry = await controller.runEntry();
    expect(entry.status).toBe("committed");
  });
});

describe("deferred-promise: concurrent teardown coalesces", () => {
  it("joins simultaneous teardowns during pending restore; B waits; one restore", async () => {
    const restores: Array<WindowGeometrySnapshot | null> = [];
    let resolveRestore!: () => void;
    const restoreGate = new Promise<void>((r) => {
      resolveRestore = r;
    });
    let restoreStarted = false;

    const controller = new FullscreenTransitionController({
      enterFullscreen: async () => ({
        ok: true,
        prior: priorWindow,
        confirmed: fullscreenWindow,
      }),
      restore: async (prior) => {
        restoreStarted = true;
        restores.push(prior ? { ...prior } : null);
        await restoreGate;
      },
      readGeometry: async () => fullscreenWindow,
      readPlane: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
      getDpr: () => 2,
      sleep: async () => undefined,
      maxSettleAttempts: 2,
    });

    const committed = await controller.runEntry();
    expect(committed.status).toBe("committed");

    const teardownA = controller.teardown();
    for (let i = 0; i < 10 && !restoreStarted; i += 1) {
      await Promise.resolve();
    }
    expect(restoreStarted).toBe(true);
    expect(controller.isBusy()).toBe(true);

    // Second teardown joins the shared in-flight promise — must not release lock.
    const teardownB = controller.teardown();
    expect(controller.isBusy()).toBe(true);

    const entryWhileTeardown = await controller.runEntry();
    expect(entryWhileTeardown.status).toBe("failed");
    if (entryWhileTeardown.status === "failed") {
      expect(entryWhileTeardown.error).toMatch(/already in progress/i);
    }

    resolveRestore();
    await Promise.all([teardownA, teardownB]);
    expect(controller.isBusy()).toBe(false);
    expect(restores).toEqual([priorWindow]);

    const entryAfter = await controller.runEntry();
    expect(entryAfter.status).toBe("committed");
  });
});
