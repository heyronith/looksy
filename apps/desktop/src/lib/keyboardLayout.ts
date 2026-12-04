import type { KeyDef, KeyboardLayout } from "./types";

const ROWS: string[][] = [
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L", ";"],
  ["Z", "X", "C", "V", "B", "N", "M", ",", ".", "/"],
];

function keyId(label: string): string {
  const slug =
    label === ";"
      ? "semicolon"
      : label === ","
        ? "comma"
        : label === "."
          ? "period"
          : label === "/"
            ? "slash"
            : label.toLowerCase();
  return `key_${slug}`;
}

/** Client-side QWERTY used when Rust layout is unavailable (browser preview). */
export function buildClientQwerty(): KeyboardLayout {
  const keyW = 0.07;
  const keyH = 0.14;
  const keys: KeyDef[] = [];

  ROWS.forEach((row, rowIdx) => {
    const y = 0.16 + rowIdx * 0.22;
    const xOffset = rowIdx === 1 ? 0.035 : rowIdx === 2 ? 0.07 : 0;
    row.forEach((label, colIdx) => {
      const x = 0.085 + xOffset + colIdx * 0.086;
      keys.push({
        id: keyId(label),
        label,
        x,
        y,
        width: keyW,
        height: keyH,
      });
    });
  });

  keys.push({
    id: "key_space",
    label: "␣",
    x: 0.5,
    y: 0.88,
    width: 0.4,
    height: 0.12,
  });

  return {
    schema_version: 1,
    layout_id: "qwerty_us",
    layout_version: 1,
    keys,
  };
}
