import { useEffect, useState } from "react";
import { VisualKeyboard } from "../components/VisualKeyboard";
import { buildClientQwerty } from "../lib/keyboardLayout";
import { getDefaultLayout, hideKeyboardWindow } from "../lib/tauri";
import type { KeyboardLayout } from "../lib/types";

export function KeyboardWindow() {
  const [layout, setLayout] = useState<KeyboardLayout>(buildClientQwerty());
  const [buffer, setBuffer] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const defaultLayout = await getDefaultLayout();
        if (!cancelled && defaultLayout.keys.length > 0) {
          setLayout(defaultLayout);
        }
      } catch {
        // Keep client fallback layout.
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

      <VisualKeyboard
        layout={layout}
        compact
        onKey={(value) => setBuffer((prev) => prev + value)}
      />
    </div>
  );
}
