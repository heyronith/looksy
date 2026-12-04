/**
 * Main-window geometry helpers for Task 03.11 fullscreen feasibility.
 * Restores prior layout after the experiment. Real experiments require Tauri.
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

export function isTauriRuntime(): boolean {
  return isTauri();
}

async function currentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

/** Read outer/inner size, position, DPR, fullscreen, and decorations. */
export async function readWindowGeometry(): Promise<WindowGeometrySnapshot | null> {
  if (!isTauri()) {
    // Browser / vitest: geometry reads are unsupported for real experiments.
    return null;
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

/** Enter borderless fullscreen for the feasibility plane. Fails closed off-Tauri. */
export async function enterFeasibilityFullscreen(): Promise<{
  ok: boolean;
  prior: WindowGeometrySnapshot | null;
  confirmed: WindowGeometrySnapshot | null;
  error?: string;
}> {
  if (!isTauri()) {
    return {
      ok: false,
      prior: null,
      confirmed: null,
      error:
        "Fullscreen feasibility requires the native Tauri desktop shell — browser/fake fullscreen is not accepted.",
    };
  }
  const prior = await readWindowGeometry();
  if (!prior) {
    return {
      ok: false,
      prior: null,
      confirmed: null,
      error:
        "Native window geometry read failed before fullscreen mutation — aborting.",
    };
  }
  try {
    const win = await currentWindow();
    await win.setDecorations(false);
    await win.setFullscreen(true);
    // Confirm native state after the transition.
    const confirmed = await readWindowGeometry();
    if (!confirmed?.fullscreen || confirmed.decorations) {
      return {
        ok: false,
        prior,
        confirmed,
        error:
          "Native fullscreen not confirmed after setFullscreen (decorations/fullscreen mismatch).",
      };
    }
    return { ok: true, prior, confirmed };
  } catch (err) {
    return {
      ok: false,
      prior,
      confirmed: null,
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

/** Plane fills the confirmed fullscreen inner viewport (CSS px). */
export function planeMatchesFullscreenViewport(
  plane: { left: number; top: number; width: number; height: number },
  windowGeo: WindowGeometrySnapshot,
  options?: { posTolPx?: number; sizeTolPx?: number },
): boolean {
  const posTol = options?.posTolPx ?? 3;
  const sizeTol = options?.sizeTolPx ?? 4;
  // Plane is in CSS/layout px; Tauri inner size may be physical — compare via
  // logical inner when scaleFactor known.
  const sf = windowGeo.scaleFactor > 0 ? windowGeo.scaleFactor : 1;
  const innerW = windowGeo.innerWidth / sf;
  const innerH = windowGeo.innerHeight / sf;
  return (
    Math.abs(plane.left) <= posTol &&
    Math.abs(plane.top) <= posTol &&
    Math.abs(plane.width - innerW) <= sizeTol &&
    Math.abs(plane.height - innerH) <= sizeTol
  );
}
