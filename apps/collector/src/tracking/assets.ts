/**
 * Local MediaPipe assets under public/mediapipe.
 * Always prefix with import.meta.env.BASE_URL so GitHub Pages (/looksy/) works.
 */

export function withBaseUrl(assetPath: string): string {
  const base = import.meta.env.BASE_URL || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const normalizedPath = assetPath.replace(/^\//, "");
  return `${normalizedBase}${normalizedPath}`;
}

export const MEDIAPIPE_WASM_BASE = withBaseUrl("mediapipe/wasm");
export const FACE_LANDMARKER_MODEL = withBaseUrl(
  "mediapipe/face_landmarker.task",
);

export async function assertLocalModelPresent(): Promise<void> {
  let res: Response;
  try {
    res = await fetch(FACE_LANDMARKER_MODEL, {
      method: "HEAD",
      cache: "no-store",
    });
  } catch (err) {
    throw Object.assign(
      new Error(
        `model failed to load at ${FACE_LANDMARKER_MODEL}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      ),
      { name: "model_error" },
    );
  }
  if (!res.ok) {
    throw Object.assign(
      new Error(
        `model failed to load at ${FACE_LANDMARKER_MODEL} (${res.status})`,
      ),
      { name: "model_error" },
    );
  }
}
