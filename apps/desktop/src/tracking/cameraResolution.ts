/**
 * Preferred camera resolution for glance lab (Task 05.5):
 * request 1920×1080, fall back to 1280×720, log the actual size.
 */

export const GLANCE_LAB_CAMERA_PRIMARY = {
  width: 1920,
  height: 1080,
} as const;

export const GLANCE_LAB_CAMERA_FALLBACK = {
  width: 1280,
  height: 720,
} as const;

export type CameraResolution = { width: number; height: number };

/**
 * Try to apply preferred constraints on a live video track.
 * Returns the resulting settings width/height (may differ from request).
 */
export async function preferCameraResolution(
  track: MediaStreamTrack | null | undefined,
  options?: {
    primary?: CameraResolution;
    fallback?: CameraResolution;
    log?: (msg: string) => void;
  },
): Promise<CameraResolution | null> {
  if (!track || track.readyState !== "live") return null;
  const primary = options?.primary ?? GLANCE_LAB_CAMERA_PRIMARY;
  const fallback = options?.fallback ?? GLANCE_LAB_CAMERA_FALLBACK;
  const log = options?.log ?? ((msg: string) => console.info(msg));

  const tryApply = async (w: number, h: number): Promise<boolean> => {
    try {
      await track.applyConstraints({
        width: { ideal: w },
        height: { ideal: h },
      });
      return true;
    } catch {
      return false;
    }
  };

  let ok = await tryApply(primary.width, primary.height);
  if (!ok) {
    log(
      `[glance-lab] camera ${primary.width}×${primary.height} unavailable — trying ${fallback.width}×${fallback.height}`,
    );
    ok = await tryApply(fallback.width, fallback.height);
  }
  const settings = track.getSettings();
  const width = settings.width ?? 0;
  const height = settings.height ?? 0;
  log(`[glance-lab] camera resolution ${width}×${height}`);
  if (!(width > 0 && height > 0)) return null;
  return { width, height };
}
