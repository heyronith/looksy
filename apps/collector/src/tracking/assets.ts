/** Local asset paths — never CDN. Served from apps/collector/public/mediapipe. */
export const MEDIAPIPE_WASM_BASE = "/mediapipe/wasm";
export const FACE_LANDMARKER_MODEL = "/mediapipe/face_landmarker.task";

export async function assertLocalModelPresent(): Promise<void> {
  const res = await fetch(FACE_LANDMARKER_MODEL, { method: "HEAD", cache: "no-store" });
  if (!res.ok) {
    throw new Error(
      `Local Face Landmarker model missing at ${FACE_LANDMARKER_MODEL} (${res.status})`,
    );
  }
}
