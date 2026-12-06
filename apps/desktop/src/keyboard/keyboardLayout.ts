/**
 * Fullscreen eye-swipe QWERTY geometry (Task 05.3 / 05.3b).
 *
 * Letter keys span the full screen width (each letter key = width / 10).
 * Rows are staggered like a physical keyboard. An action strip sits between
 * the candidate bar and the top letter row. Keyboard block (strip + letter
 * rows + bottom row) is at most 60% of screen height.
 */

export const KEYBOARD_LAYOUT = {
  /** Letter columns across the full width. */
  letterColumns: 10,
  /** Max fraction of viewport height for the keyboard block (strip + letters + bottom). */
  maxKeyboardHeightFraction: 0.6,
  /**
   * Action-strip height as a fraction of letter-key height.
   * Pad targets are drawn inside this strip.
   */
  actionStripHeightFractionOfKey: 0.6,
  /** Relative row stagger as a fraction of key width (row 0 = 0). */
  rowStaggerFractions: [0, 0.5, 1.0] as const,
  letterRows: [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["z", "x", "c", "v", "b", "n", "m"],
  ] as const,
  bottomKeys: ["backspace", "space", "enter"] as const,
  /** Vertical gap between strip/rows as a fraction of key height. */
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

export type ActionStripPx = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type KeyboardGeometryPx = {
  viewportWidth: number;
  viewportHeight: number;
  keyWidth: number;
  keyHeight: number;
  keyboardTop: number;
  keyboardHeight: number;
  actionStrip: ActionStripPx;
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
  const keyRowCount = letterRowCount + bottomRowCount;
  // Bands: action strip + key rows; gaps between every consecutive band.
  const bandCount = 1 + keyRowCount;
  const gapCount = bandCount - 1;
  const maxKbH = viewportHeight * cfg.maxKeyboardHeightFraction;
  const gapYFactor = cfg.rowGapFraction;
  const stripFrac = cfg.actionStripHeightFractionOfKey;

  // total = stripFrac*h + keyRowCount*h + gapCount*h*gapYFactor
  const h =
    maxKbH / (stripFrac + keyRowCount + gapCount * gapYFactor);
  const keyHeight = Math.max(28, h);
  const gapY = keyHeight * gapYFactor;
  const stripHeight = keyHeight * stripFrac;
  const keyboardHeight =
    stripHeight +
    keyRowCount * keyHeight +
    gapCount * gapY;
  const keyboardTop = viewportHeight - keyboardHeight;

  const actionStrip: ActionStripPx = {
    x: 0,
    y: keyboardTop,
    width: viewportWidth,
    height: stripHeight,
  };

  const keys: KeyRectPx[] = [];
  const lettersTop = keyboardTop + stripHeight + gapY;

  cfg.letterRows.forEach((row, rowIndex) => {
    const stagger = cfg.rowStaggerFractions[rowIndex] ?? 0;
    const offsetX = stagger * keyPitch * 0.5;
    const rowSpan = row.length * keyPitch;
    const rowStart =
      offsetX + Math.max(0, (viewportWidth - offsetX - rowSpan) / 2);
    const y = lettersTop + rowIndex * (keyHeight + gapY);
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

  const bottomY = lettersTop + letterRowCount * (keyHeight + gapY);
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
    actionStrip,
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

/** True if two axis-aligned rects overlap with positive area. */
export function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/**
 * Action pad inside the strip, horizontally centred on the key, width = key
 * width clamped to the screen.
 */
export function actionPadInStrip(
  key: KeyRectPx,
  geo: KeyboardGeometryPx,
): KeyRectPx {
  const strip = geo.actionStrip;
  const w = Math.min(key.width, geo.viewportWidth);
  const x = clamp(key.cx - w / 2, 0, geo.viewportWidth - w);
  return {
    id: `pad:${key.id}`,
    label: "pad",
    kind: "special",
    x,
    y: strip.y,
    width: w,
    height: strip.height,
    cx: x + w / 2,
    cy: strip.y + strip.height / 2,
  };
}
