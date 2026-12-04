import type { KeyboardEvent } from "react";
import type { KeyDef, KeyboardLayout } from "../lib/types";

type Props = {
  layout: KeyboardLayout;
  onKey: (label: string) => void;
  compact?: boolean;
};

function displayLabel(key: KeyDef): string {
  if (key.id === "key_space") return "space";
  return key.label;
}

export function VisualKeyboard({ layout, onKey, compact = false }: Props) {
  const rows = groupRows(layout.keys);

  return (
    <div
      className={`visual-keyboard${compact ? " visual-keyboard--compact" : ""}`}
      role="group"
      aria-label="On-screen QWERTY keyboard (manual demo input)"
    >
      {rows.map((row, idx) => (
        <div className="keyboard-row" key={`row-${idx}`}>
          {row.map((key) => (
            <button
              key={key.id}
              type="button"
              className={`key-btn${key.id === "key_space" ? " key-btn--space" : ""}`}
              onClick={() => onKey(key.id === "key_space" ? " " : key.label)}
              onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onKey(key.id === "key_space" ? " " : key.label);
                }
              }}
            >
              {displayLabel(key)}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function groupRows(keys: KeyDef[]): KeyDef[][] {
  const letterKeys = keys.filter((k) => k.id !== "key_space");
  const space = keys.find((k) => k.id === "key_space");
  const sorted = [...letterKeys].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: KeyDef[][] = [];
  let current: KeyDef[] = [];
  let currentY = Number.NaN;

  for (const key of sorted) {
    if (Number.isNaN(currentY) || Math.abs(key.y - currentY) < 0.05) {
      current.push(key);
      currentY = Number.isNaN(currentY) ? key.y : currentY;
    } else {
      rows.push(current);
      current = [key];
      currentY = key.y;
    }
  }
  if (current.length) rows.push(current);
  if (space) rows.push([space]);
  return rows;
}
