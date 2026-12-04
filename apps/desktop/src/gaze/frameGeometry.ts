/**
 * Camera frame size in pixels for isotropic eye geometry.
 * When unknown (0/missing), extractors fall back to a per-axis normalized
 * convention that never mixes x and y into a single hypot length.
 */
export type FrameSize = {
  widthPx: number;
  heightPx: number;
};

export function isUsableFrameSize(frame: FrameSize | null | undefined): boolean {
  return (
    !!frame &&
    Number.isFinite(frame.widthPx) &&
    Number.isFinite(frame.heightPx) &&
    frame.widthPx > 1 &&
    frame.heightPx > 1
  );
}

/** Convert normalized image coords [0,1]² → pixel-equivalent coords. */
export function toPixelCoords(
  p: { x: number; y: number },
  frame: FrameSize,
): { x: number; y: number } {
  return { x: p.x * frame.widthPx, y: p.y * frame.heightPx };
}
