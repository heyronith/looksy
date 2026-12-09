/**
 * Swipe-lab QWERTY geometry (Task 05.4).
 * All sizes live in one config so the keyboard can be rescaled later.
 *
 * Keyboard: 60% of screen width, centred horizontally, bottom edge 5% above
 * the screen bottom. Key width = 0.6 × W ÷ 10; key height = 0.92 × key width.
 * Prompt area fills everything above the keyboard. No action strip / pads.
 */

export const SWIPE_LAB_LAYOUT = {
  /** Keyboard width as a fraction of screen width. */
  keyboardWidthFraction: 0.6,
  /** Gap between keyboard bottom and screen bottom (fraction of height). */
  bottomMarginFraction: 0.05,
  letterColumns: 10,
  /** Key height = this × key width. */
  keyHeightOverWidth: 0.92,
  keyGapFraction: 0.04,
  rowStaggerFractions: [0, 0.5, 1.0] as const,
  letterRows: [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["z", "x", "c", "v", "b", "n", "m"],
  ] as const,
} as const;

export type SwipeLabKeyRectPx = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
};

export type SwipeLabGeometryPx = {
  viewportWidth: number;
  viewportHeight: number;
  keyWidth: number;
  keyHeight: number;
  /** Outer keyboard band (letters only; no strip). */
  keyboard: { x: number; y: number; width: number; height: number };
  /** Prompt / target-word region above the keyboard. */
  prompt: { x: number; y: number; width: number; height: number };
  keys: SwipeLabKeyRectPx[];
  letters: SwipeLabKeyRectPx[];
};

/**
 * Compute swipe-lab geometry in CSS px (origin = top-left of the plane).
 */
export function computeSwipeLabGeometryPx(
  viewportWidth: number,
  viewportHeight: number,
  layout: typeof SWIPE_LAB_LAYOUT = SWIPE_LAB_LAYOUT,
): SwipeLabGeometryPx {
  const kbWidth = viewportWidth * layout.keyboardWidthFraction;
  const keyPitch = kbWidth / layout.letterColumns;
  const gapX = keyPitch * layout.keyGapFraction;
  const keyWidth = keyPitch - gapX;
  const keyHeight = keyWidth * layout.keyHeightOverWidth;

  const letterRowCount = layout.letterRows.length;
  const keyboardHeight = letterRowCount * keyHeight;
  const bottomMargin = viewportHeight * layout.bottomMarginFraction;
  const keyboardBottom = viewportHeight - bottomMargin;
  const keyboardTop = keyboardBottom - keyboardHeight;
  const keyboardLeft = (viewportWidth - kbWidth) / 2;

  const keys: SwipeLabKeyRectPx[] = [];
  layout.letterRows.forEach((row, rowIndex) => {
    const stagger = layout.rowStaggerFractions[rowIndex] ?? 0;
    const offsetX = stagger * keyPitch * 0.5;
    const rowSpan = row.length * keyPitch;
    const rowStart =
      keyboardLeft +
      offsetX +
      Math.max(0, (kbWidth - offsetX - rowSpan) / 2);
    const y = keyboardTop + rowIndex * keyHeight;
    row.forEach((letter, i) => {
      const x = rowStart + i * keyPitch + gapX / 2;
      keys.push({
        id: letter,
        label: letter.toUpperCase(),
        x,
        y,
        width: keyWidth,
        height: keyHeight,
        cx: x + keyWidth / 2,
        cy: y + keyHeight / 2,
      });
    });
  });

  return {
    viewportWidth,
    viewportHeight,
    keyWidth: keyPitch,
    keyHeight,
    keyboard: {
      x: keyboardLeft,
      y: keyboardTop,
      width: kbWidth,
      height: keyboardHeight,
    },
    prompt: {
      x: 0,
      y: 0,
      width: viewportWidth,
      height: Math.max(0, keyboardTop),
    },
    keys,
    letters: keys,
  };
}

export function pointInRect(
  x: number,
  y: number,
  r: { x: number; y: number; width: number; height: number },
): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

/** Keyboard rectangle expanded by pad × keyHeight on every side. */
export function expandedKeyboardRect(
  geo: SwipeLabGeometryPx,
  padKeyHeights: number,
): { x: number; y: number; width: number; height: number } {
  const pad = padKeyHeights * geo.keyHeight;
  return {
    x: geo.keyboard.x - pad,
    y: geo.keyboard.y - pad,
    width: geo.keyboard.width + 2 * pad,
    height: geo.keyboard.height + 2 * pad,
  };
}
