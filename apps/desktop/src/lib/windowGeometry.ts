/**
 * Main-window geometry helpers for Task 03.11 fullscreen feasibility.
 * Restores prior layout after the experiment. No-ops outside Tauri.
 */

export type WindowGeometrySnapshot = {
  outerX: number;
  outerY: number;
  outerWidth: number;
  outerHeight: number;
  innerWidth: number;
  innerHeight: number;
  scaleFactor: number;
  fullscreen: boolean;
  decorations: boolean;
};

const isTauri = () =>
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

async function currentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

/** Read outer/inner size, position, DPR, fullscreen, and decorations. */
export async function readWindowGeometry(): Promise<WindowGeometrySnapshot | null> {
  if (!isTauri()) {
    return {
      outerX: 0,
      outerY: 0,
      outerWidth: window.innerWidth,
      outerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scaleFactor: window.devicePixelRatio || 1,
      fullscreen: false,
      decorations: true,
    };
  }
  try {
    const win = await currentWindow();
    const [pos, outer, inner, scale, fullscreen, decorations] =
      await Promise.all([
        win.outerPosition(),
        win.outerSize(),
        win.innerSize(),
        win.scaleFactor(),
        win.isFullscreen(),
        win.isDecorated(),
      ]);
    return {
      outerX: pos.x,
      outerY: pos.y,
      outerWidth: outer.width,
      outerHeight: outer.height,
      innerWidth: inner.width,
      innerHeight: inner.height,
      scaleFactor: scale,
      fullscreen,
      decorations,
    };
  } catch {
    return null;
  }
}

/** Enter borderless fullscreen for the feasibility plane. */
export async function enterFeasibilityFullscreen(): Promise<{
  ok: boolean;
  prior: WindowGeometrySnapshot | null;
  error?: string;
}> {
  const prior = await readWindowGeometry();
  if (!isTauri()) {
    return { ok: true, prior };
  }
  try {
    const win = await currentWindow();
    await win.setDecorations(false);
    await win.setFullscreen(true);
    return { ok: true, prior };
  } catch (err) {
    return {
      ok: false,
      prior,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Restore decorations / size / position from a prior snapshot. */
export async function restoreWindowGeometry(
  prior: WindowGeometrySnapshot | null,
): Promise<void> {
  if (!isTauri() || !prior) return;
  try {
    const win = await currentWindow();
    const { LogicalPosition, LogicalSize } = await import(
      "@tauri-apps/api/dpi"
    );
    await win.setFullscreen(false);
    await win.setDecorations(prior.decorations);
    // Outer size/position are physical in Tauri 2 get APIs; set via logical.
    const sf = prior.scaleFactor > 0 ? prior.scaleFactor : 1;
    await win.setSize(
      new LogicalSize(prior.outerWidth / sf, prior.outerHeight / sf),
    );
    await win.setPosition(
      new LogicalPosition(prior.outerX / sf, prior.outerY / sf),
    );
  } catch {
    // Best-effort restore — do not throw into experiment teardown.
  }
}

export function geometrySnapshotsDiffer(
  a: WindowGeometrySnapshot,
  b: WindowGeometrySnapshot,
  options?: { positionTolPx?: number; sizeTolPx?: number; scaleTol?: number },
): boolean {
  const posTol = options?.positionTolPx ?? 2;
  const sizeTol = options?.sizeTolPx ?? 2;
  const scaleTol = options?.scaleTol ?? 0.01;
  return (
    Math.abs(a.outerX - b.outerX) > posTol ||
    Math.abs(a.outerY - b.outerY) > posTol ||
    Math.abs(a.outerWidth - b.outerWidth) > sizeTol ||
    Math.abs(a.outerHeight - b.outerHeight) > sizeTol ||
    Math.abs(a.innerWidth - b.innerWidth) > sizeTol ||
    Math.abs(a.innerHeight - b.innerHeight) > sizeTol ||
    Math.abs(a.scaleFactor - b.scaleFactor) > scaleTol ||
    a.fullscreen !== b.fullscreen ||
    a.decorations !== b.decorations
  );
}
