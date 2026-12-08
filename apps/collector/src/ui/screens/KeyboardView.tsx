import type { CollectorKeyboardGeometry } from "../../geometry/collectorKeyboard";

/**
 * Collector keyboard. `lit` is the highlighted key; `ghost` (free demo) is a
 * moving dot that sits on the real key centre of that letter.
 */
export function KeyboardView(props: {
  geo: CollectorKeyboardGeometry;
  lit: string | null;
  ring: number;
  ghost?: string | null;
}) {
  const { geo } = props;
  const scale = Math.min(1, (geo.viewportWidthPx - 24) / geo.viewportWidthPx);
  const ghostKey =
    props.ghost != null ? geo.keys.find((k) => k.id === props.ghost) : null;
  return (
    <div
      className="keyboard"
      style={{
        width: geo.viewportWidthPx - 24,
        height: geo.keyboard.heightPx + 24,
        position: "relative",
      }}
    >
      {geo.keys.map((k) => {
        const lit = props.lit === k.id;
        return (
          <div
            key={k.id}
            className={`key${lit ? " lit" : ""}`}
            data-key={k.id}
            style={{
              left: (k.xPx - geo.keyboard.xPx) * scale,
              top: (k.yPx - geo.keyboard.yPx) * scale,
              width: k.widthPx * scale,
              height: k.heightPx * scale,
              fontSize: Math.max(12, k.widthPx * scale * 0.45),
            }}
          >
            {k.label}
            {lit ? (
              <svg className="key-ring" viewBox="0 0 36 36">
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  stroke="rgba(255,255,255,0.85)"
                  strokeWidth="3"
                  strokeDasharray={`${props.ring * 94} 94`}
                  transform="rotate(-90 18 18)"
                />
              </svg>
            ) : null}
          </div>
        );
      })}
      {ghostKey ? (
        <div
          className="ghost-dot"
          data-testid="ghost-dot"
          data-ghost-key={ghostKey.id}
          style={{
            left: (ghostKey.cxPx - geo.keyboard.xPx) * scale,
            top: (ghostKey.cyPx - geo.keyboard.yPx) * scale,
          }}
        />
      ) : null}
    </div>
  );
}
