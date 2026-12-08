import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  calibrateFromCardWidthPx,
  CARD_HEIGHT_MM,
  CARD_WIDTH_MM,
} from "../../geometry/cardMeasure";

export const PX_PER_MM_MIN = 2;
export const PX_PER_MM_MAX = 10;

const ASPECT = CARD_HEIGHT_MM / CARD_WIDTH_MM;
const MIN_W = 120;

type HandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const HANDLES: HandleId[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

function maxWidth(): number {
  return Math.max(
    MIN_W,
    Math.min(window.innerWidth * 0.9, (window.innerHeight * 0.55) / ASPECT),
  );
}

export function CardScreen(props: { onContinue: (pxPerMm: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [hint, setHint] = useState<string | null>(null);
  const drag = useRef<{
    handle: HandleId;
    startX: number;
    startY: number;
    startW: number;
  } | null>(null);

  const onPointerDown = (handle: HandleId) => (e: ReactPointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startW: width,
    };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    // Card stays centred and aspect-locked; each handle maps its pull to width.
    const sx = d.handle.includes("e") ? 1 : d.handle.includes("w") ? -1 : 0;
    const sy = d.handle.includes("s") ? 1 : d.handle.includes("n") ? -1 : 0;
    let dw = 0;
    if (sx !== 0 && sy !== 0) dw = Math.max(sx * dx * 2, (sy * dy * 2) / ASPECT);
    else if (sx !== 0) dw = sx * dx * 2;
    else dw = (sy * dy * 2) / ASPECT;
    const next = Math.min(maxWidth(), Math.max(MIN_W, d.startW + dw));
    setWidth(next);
    setHint(null);
  };

  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div className="screen">
      <h1 className="brand">Looksy</h1>
      <p>
        Hold a credit card flat against the screen and drag the handles until
        this rectangle matches it.
      </p>
      <div
        className="card-measure"
        data-testid="card-measure"
        ref={ref}
        style={{ width, height: width * ASPECT }}
      >
        {HANDLES.map((h) => (
          <div
            key={h}
            className={`card-handle card-handle-${h}`}
            data-handle={h}
            role="slider"
            aria-label={`Resize card (${h})`}
            aria-valuenow={Math.round(width)}
            onPointerDown={onPointerDown(h)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        ))}
      </div>
      {hint ? (
        <p className="card-hint" role="alert" data-testid="card-hint">
          {hint}
        </p>
      ) : null}
      <button
        className="btn"
        data-primary
        type="button"
        onClick={() => {
          const el = ref.current;
          if (!el) return;
          const { pxPerMm } = calibrateFromCardWidthPx(
            el.getBoundingClientRect().width,
          );
          if (!(pxPerMm >= PX_PER_MM_MIN && pxPerMm <= PX_PER_MM_MAX)) {
            setHint(
              `That doesn't look like a credit card (${pxPerMm.toFixed(1)} px/mm). Drag the handles until the box matches a real card, then continue.`,
            );
            return;
          }
          setHint(null);
          props.onContinue(pxPerMm);
        }}
      >
        Continue
      </button>
    </div>
  );
}
