/**
 * Map normalized video coordinates into a display element that uses
 * CSS `object-fit: cover` (with optional horizontal mirroring).
 *
 * Video space: origin top-left, x right, y down, values in [0, 1].
 * Display space: CSS pixels of the preview box.
 */

export type Size = { width: number; height: number };

export type CoverLayout = {
  /** Drawn content width after cover scale (may exceed display width). */
  contentWidth: number;
  contentHeight: number;
  /** Offset of content origin relative to display top-left (often negative). */
  offsetX: number;
  offsetY: number;
  scale: number;
};

/** Compute the cover-fit layout of a video inside a display box. */
export function coverLayout(video: Size, display: Size): CoverLayout {
  if (video.width <= 0 || video.height <= 0 || display.width <= 0 || display.height <= 0) {
    return {
      contentWidth: display.width,
      contentHeight: display.height,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
    };
  }
  const scale = Math.max(display.width / video.width, display.height / video.height);
  const contentWidth = video.width * scale;
  const contentHeight = video.height * scale;
  return {
    contentWidth,
    contentHeight,
    offsetX: (display.width - contentWidth) / 2,
    offsetY: (display.height - contentHeight) / 2,
    scale,
  };
}

/** Map a normalized video point into display pixels (pre-mirror). */
export function videoNormToDisplay(
  nx: number,
  ny: number,
  video: Size,
  display: Size,
): { x: number; y: number } {
  const layout = coverLayout(video, display);
  return {
    x: layout.offsetX + nx * layout.contentWidth,
    y: layout.offsetY + ny * layout.contentHeight,
  };
}

/** Apply horizontal mirror around the display center (matches CSS scaleX(-1)). */
export function mirrorDisplayX(x: number, displayWidth: number): number {
  return displayWidth - x;
}
