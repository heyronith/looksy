/**
 * Fullscreen eye-swipe QWERTY geometry (Task 05.3 / 05.3f).
 *
 * Top → bottom: prompt/text, action strip (1 h), candidate bar (1 h),
 * 3 letter rows, bottom row. Key height h chosen so 6 h ≤ 85% of screen.
 * Letter key width = viewportWidth / 10.
 */

export const KEYBOARD_LAYOUT = {
  letterColumns: 10,
  /**
   * Max fraction of viewport height for strip + candidates + 4 key rows
   * (= 6 × h).
   */
  maxBandHeightFraction: 0.85,
  /** Number of equal-height bands of size h (strip, candidates, 4 rows). */
  bandCount: 6,
  actionStripHeightFractionOfKey: 1.0,
  candidateBarHeightFractionOfKey: 1.0,
  rowStaggerFractions: [0, 0.5, 1.0] as const,
  letterRows: [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["z", "x", "c", "v", "b", "n", "m"],
  ] as const,
  bottomKeys: ["backspace", "space", "enter"] as const,
  keyGapFraction: 0.04,
} as const;

export type LetterKeyId = string;
export type SpecialKeyId = "backspace" | "space" | "enter";
export type KeyId = LetterKeyId | SpecialKeyId;

export type KeyRectPx = {
  id: KeyId;
  label: string;
  kind: "letter" | "special";
  x: number;
  y: number;
  width: number;
  height: number;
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
  candidateBar: ActionStripPx;
  keys: KeyRectPx[];
  letters: KeyRectPx[];
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * Compute absolute CSS-px geometry.
 * 6 × h ≤ 85% of viewport height; strip then candidates then letter rows.
 */
export function computeKeyboardGeometryPx(
  viewportWidth: number,
  viewportHeight: number,
): KeyboardGeometryPx {
  const cfg = KEYBOARD_LAYOUT;
  const keyPitch = viewportWidth / cfg.letterColumns;
  const gapX = keyPitch * cfg.keyGapFraction;
  const keyWidth = keyPitch - gapX;

  const h = Math.max(
    28,
    (viewportHeight * cfg.maxBandHeightFraction) / cfg.bandCount,
  );
  const keyHeight = h;
  const stripHeight = h * cfg.actionStripHeightFractionOfKey;
  const candidateHeight = h * cfg.candidateBarHeightFractionOfKey;
  const letterRowCount = cfg.letterRows.length;
  const bottomRowCount = 1;
  const keyboardHeight =
    stripHeight + candidateHeight + (letterRowCount + bottomRowCount) * h;
  const keyboardTop = viewportHeight - keyboardHeight;

  const actionStrip: ActionStripPx = {
    x: 0,
    y: keyboardTop,
    width: viewportWidth,
    height: stripHeight,
  };
  const candidateBar: ActionStripPx = {
    x: 0,
    y: keyboardTop + stripHeight,
    width: viewportWidth,
    height: candidateHeight,
  };

  const keys: KeyRectPx[] = [];
  const lettersTop = keyboardTop + stripHeight + candidateHeight;

  cfg.letterRows.forEach((row, rowIndex) => {
    const stagger = cfg.rowStaggerFractions[rowIndex] ?? 0;
    const offsetX = stagger * keyPitch * 0.5;
    const rowSpan = row.length * keyPitch;
    const rowStart =
      offsetX + Math.max(0, (viewportWidth - offsetX - rowSpan) / 2);
    const y = lettersTop + rowIndex * h;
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

  const bottomY = lettersTop + letterRowCount * h;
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
    keyboardHeight: clamp(keyboardHeight, 0, viewportHeight),
    actionStrip,
    candidateBar,
    keys,
    letters: keys.filter((k) => k.kind === "letter"),
  };
}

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

/** Visual action pad inside the strip (centred on the key's x). */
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

/** Candidate bar bounds from geometry (05.3f: below strip, above letters). */
export function candidateBarBoundsPx(geo: KeyboardGeometryPx): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const bar = geo.candidateBar;
  return {
    x: 24,
    y: bar.y,
    width: Math.max(0, geo.viewportWidth - 48),
    height: bar.height,
  };
}

export function pointInRect(
  x: number,
  y: number,
  r: { x: number; y: number; width: number; height: number },
): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}
