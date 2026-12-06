/**
 * Fullscreen eye-swipe QWERTY geometry (Task 05.3).
 *
 * Letter keys span the full screen width (each letter key = width / 10).
 * Rows are staggered like a physical keyboard. Keyboard block (letter rows +
 * bottom row) is at most 60% of screen height.
 */

export const KEYBOARD_LAYOUT = {
  /** Letter columns across the full width. */
  letterColumns: 10,
  /** Max fraction of viewport height for the keyboard block (letters + bottom). */
  maxKeyboardHeightFraction: 0.6,
  /** Relative row stagger as a fraction of key width (row 0 = 0). */
  rowStaggerFractions: [0, 0.5, 1.0] as const,
  letterRows: [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["z", "x", "c", "v", "b", "n", "m"],
  ] as const,
  bottomKeys: ["backspace", "space", "enter"] as const,
  /** Vertical gap between rows as a fraction of key height. */
  rowGapFraction: 0.08,
  /** Horizontal gap between keys as a fraction of key width. */
  keyGapFraction: 0.04,
  /** Text box + candidate bar occupy the remaining top region. */
  textRegionMinFraction: 0.12,
  candidateBarHeightFraction: 0.08,
} as const;

export type LetterKeyId = string;
export type SpecialKeyId = "backspace" | "space" | "enter";
export type KeyId = LetterKeyId | SpecialKeyId;

export type KeyRectPx = {
  id: KeyId;
  label: string;
  kind: "letter" | "special";
  /** CSS px relative to the keyboard plane origin (top-left of viewport). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Centre in CSS px. */
  cx: number;
  cy: number;
};

export type KeyboardGeometryPx = {
  viewportWidth: number;
  viewportHeight: number;
  keyWidth: number;
  keyHeight: number;
  keyboardTop: number;
  keyboardHeight: number;
  keys: KeyRectPx[];
  letters: KeyRectPx[];
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * Compute absolute CSS-px key rectangles for a fullscreen viewport.
 * Letter key width = viewportWidth / 10. Keyboard height ≤ 60% of viewport.
 */
export function computeKeyboardGeometryPx(
  viewportWidth: number,
  viewportHeight: number,
): KeyboardGeometryPx {
  const cfg = KEYBOARD_LAYOUT;
  // Pitch = full width ÷ 10; visual gap is inset inside each pitch cell.
  const keyPitch = viewportWidth / cfg.letterColumns;
  const gapX = keyPitch * cfg.keyGapFraction;
  const keyWidth = keyPitch - gapX;

  const letterRowCount = cfg.letterRows.length;
  const bottomRowCount = 1;
  const rowCount = letterRowCount + bottomRowCount;
  const maxKbH = viewportHeight * cfg.maxKeyboardHeightFraction;

  // Solve keyHeight so (rows * h + gaps) ≤ maxKbH.
  const gapYFactor = cfg.rowGapFraction;
  // total = rowCount * h + (rowCount - 1) * h * gapYFactor
  const h =
    maxKbH / (rowCount + (rowCount - 1) * gapYFactor);
  const keyHeight = Math.max(28, h);
  const gapY = keyHeight * gapYFactor;
  const keyboardHeight = rowCount * keyHeight + (rowCount - 1) * gapY;
  const keyboardTop = viewportHeight - keyboardHeight;

  const keys: KeyRectPx[] = [];

  cfg.letterRows.forEach((row, rowIndex) => {
    const stagger = cfg.rowStaggerFractions[rowIndex] ?? 0;
    const offsetX = stagger * keyPitch * 0.5;
    // Centre shorter rows on the staggered origin within the full width.
    const rowSpan = row.length * keyPitch;
    const rowStart =
      offsetX + Math.max(0, (viewportWidth - offsetX - rowSpan) / 2);
    const y = keyboardTop + rowIndex * (keyHeight + gapY);
    row.forEach((letter, i) => {
      const x = rowStart + i * keyPitch + gapX / 2;
      keys.push({
        id: letter,
        label: letter.toUpperCase(),
        kind: "letter",
        x,
        y,
        width: keyWidth,
        height: keyHeight,
        cx: x + keyWidth / 2,
        cy: y + keyHeight / 2,
      });
    });
  });

  // Bottom row: ⌫ · space · ↵ spanning full width.
  const bottomY =
    keyboardTop + letterRowCount * (keyHeight + gapY);
  const backW = keyWidth * 1.5;
  const enterW = keyWidth * 1.5;
  const spaceW = Math.max(
    keyWidth * 4,
    viewportWidth - backW - enterW - 2 * gapX,
  );
  const bottomUsed = backW + spaceW + enterW + 2 * gapX;
  let bx = Math.max(0, (viewportWidth - bottomUsed) / 2);
  const specials: Array<{ id: SpecialKeyId; label: string; w: number }> = [
    { id: "backspace", label: "⌫", w: backW },
    { id: "space", label: "space", w: spaceW },
    { id: "enter", label: "↵", w: enterW },
  ];
  for (const s of specials) {
    keys.push({
      id: s.id,
      label: s.label,
      kind: "special",
      x: bx,
      y: bottomY,
      width: s.w,
      height: keyHeight,
      cx: bx + s.w / 2,
      cy: bottomY + keyHeight / 2,
    });
    bx += s.w + gapX;
  }

  return {
    viewportWidth,
    viewportHeight,
    keyWidth: keyPitch,
    keyHeight,
    keyboardTop,
    keyboardHeight: clamp(keyboardHeight, 0, maxKbH + 1),
    keys,
    letters: keys.filter((k) => k.kind === "letter"),
  };
}

/** Hit-test gaze CSS px against key rectangles (inclusive bounds). */
export function hitTestKey(
  geo: KeyboardGeometryPx,
  xPx: number,
  yPx: number,
): KeyRectPx | null {
  for (const k of geo.keys) {
    if (
      xPx >= k.x &&
      xPx <= k.x + k.width &&
      yPx >= k.y &&
      yPx <= k.y + k.height
    ) {
      return k;
    }
  }
  return null;
}
