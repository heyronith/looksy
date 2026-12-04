import { useEffect, useState } from "react";
import { VisualKeyboard } from "../components/VisualKeyboard";
import { loadCanonicalQwertyLayout } from "../lib/keyboardLayout";
import { getDefaultLayout, hideKeyboardWindow } from "../lib/tauri";
import type { KeyboardLayout } from "../lib/types";

export function KeyboardWindow() {
  const [layout, setLayout] = useState<KeyboardLayout | null>(null);
  const [buffer, setBuffer] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const defaultLayout = await getDefaultLayout();
        if (!cancelled) setLayout(defaultLayout);
      } catch (err) {
        try {
          const fallback = loadCanonicalQwertyLayout();
          if (!cancelled) {
            setLayout(fallback);
            setError(err instanceof Error ? err.message : String(err));
          }
        } catch (layoutErr) {
          if (!cancelled) {
            setError(
              layoutErr instanceof Error ? layoutErr.message : String(layoutErr),
            );
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="keyboard-shell">
      <header className="keyboard-chrome">
        <div>
          <p className="brand-name brand-name--small">Looksy</p>
          <p className="keyboard-subtitle">Floating keyboard · demo shell</p>
        </div>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => void hideKeyboardWindow()}
        >
          Hide
        </button>
      </header>

      <p className="keyboard-disclaimer" role="note">
        Gaze control is not active. Manual clicks only. Text is not injected into
        other apps yet.
      </p>

      <label className="sr-only" htmlFor="keyboard-buffer">
        Local demo buffer
      </label>
      <input
        id="keyboard-buffer"
        className="keyboard-buffer"
        value={buffer}
        onChange={(e) => setBuffer(e.target.value)}
        placeholder="Demo buffer (local only)"
      />

      {error ? (
        <p className="error-text" role="alert">
          Layout: {error}
        </p>
      ) : null}

      {layout ? (
        <VisualKeyboard
          layout={layout}
          compact
          onKey={(value) => setBuffer((prev) => prev + value)}
        />
      ) : (
        <p className="fine-print" role="status">
          Loading keyboard layout…
        </p>
      )}
    </div>
  );
}
