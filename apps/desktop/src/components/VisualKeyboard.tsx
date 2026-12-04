import type { CSSProperties, KeyboardEvent } from "react";
import { keyCssBox } from "../lib/geometry";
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

function keyStyle(key: KeyDef): CSSProperties {
  const box = keyCssBox(key.x, key.y, key.width, key.height);
  return {
    left: `${box.left}%`,
    top: `${box.top}%`,
    width: `${box.width}%`,
    height: `${box.height}%`,
  };
}

/**
 * Renders keys from KeyboardLayoutV1 geometry on a normalized keyboard plane.
 * Positions use key centers; sizes use normalized width/height; CSS % keeps
 * the mapping stable under container resize (see docs/COORDINATES.md).
 */
export function VisualKeyboard({ layout, onKey, compact = false }: Props) {
  const planeMin = layout.coordinate_system.min;
  const planeMax = layout.coordinate_system.max;
  const span = planeMax - planeMin;

  return (
    <div
      className={`visual-keyboard${compact ? " visual-keyboard--compact" : ""}`}
      role="group"
      aria-label="On-screen QWERTY keyboard (manual demo input)"
      data-layout-id={layout.layout_id}
      data-layout-version={layout.layout_version}
      data-schema-version={layout.schema_version}
      style={
        {
          // Aspect hint keeps the plane readable; keys use % of this box.
          ["--keyboard-plane-span" as string]: String(span),
        } as CSSProperties
      }
    >
      <div className="keyboard-plane" data-testid="keyboard-plane">
        {layout.keys.map((key) => (
          <button
            key={key.id}
            type="button"
            className={`key-btn${key.id === "key_space" ? " key-btn--space" : ""}`}
            style={keyStyle(key)}
            data-key-id={key.id}
            data-key-x={key.x}
            data-key-y={key.y}
            data-key-width={key.width}
            data-key-height={key.height}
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
    </div>
  );
}
