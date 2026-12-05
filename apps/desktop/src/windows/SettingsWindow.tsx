import { useEffect, useState } from "react";
import { CalibrationPanel } from "../components/CalibrationPanel";
import { StatusIndicators } from "../components/StatusIndicators";
import {
  TrackingPanel,
  type TrackingCaptureApi,
} from "../components/TrackingPanel";
import { VisualKeyboard } from "../components/VisualKeyboard";
import { loadCanonicalQwertyLayout } from "../lib/keyboardLayout";
import {
  getAppInfo,
  getDefaultLayout,
  hideKeyboardWindow,
  keyboardWindowVisible,
  showKeyboardWindow,
  toggleKeyboardWindow,
} from "../lib/tauri";
import type { CalibrationModelV1 } from "../gaze/types";
import {
  EMPTY_METRICS,
  type TrackingSnapshot,
  type TrackingState,
} from "../tracking/types";
import type { AppInfo, KeyboardLayout, StatusSnapshot, SubsystemState } from "../lib/types";

function cameraStatusFromTracking(state: TrackingState): SubsystemState {
  switch (state) {
    case "tracking":
    case "no_face":
      return "ready";
    case "loading":
    case "ready":
      return "idle";
    case "permission_denied":
    case "device_error":
    case "model_error":
      return "error";
    default:
      return "idle";
  }
}

function calibrationStatus(model: CalibrationModelV1 | null): SubsystemState {
  if (!model) return "idle";
  if (model.quality === "insufficient") return "error";
  return "ready";
}

export function SettingsWindow() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [layout, setLayout] = useState<KeyboardLayout | null>(null);
  const [preview, setPreview] = useState("");
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [ipcError, setIpcError] = useState<string | null>(null);
  const [trackingState, setTrackingState] = useState<TrackingState>("idle");
  const [trackingSnap, setTrackingSnap] = useState<TrackingSnapshot>({
    state: "idle",
    error: null,
    metrics: { ...EMPTY_METRICS },
    features: null,
    landmarkerResult: null,
    devices: [],
    selectedDeviceId: null,
    previewHidden: false,
  });
  const [trackingVideoEl, setTrackingVideoEl] = useState<HTMLVideoElement | null>(
    null,
  );
  const [trackingApi, setTrackingApi] = useState<TrackingCaptureApi | null>(null);
  const [calibrationModel, setCalibrationModel] = useState<CalibrationModelV1 | null>(
    null,
  );
  const [keyboardHostEl, setKeyboardHostEl] = useState<HTMLDivElement | null>(
    null,
  );

  const status: StatusSnapshot = {
    camera: cameraStatusFromTracking(trackingState),
    calibration: calibrationStatus(calibrationModel),
    decoder: "unavailable",
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [appInfo, defaultLayout, visible] = await Promise.all([
          getAppInfo(),
          getDefaultLayout(),
          keyboardWindowVisible(),
        ]);
        if (cancelled) return;
        setInfo(appInfo);
        setLayout(defaultLayout);
        setKeyboardVisible(visible);
      } catch (err) {
        if (!cancelled) {
          setIpcError(err instanceof Error ? err.message : String(err));
          setInfo({
            name: "Looksy",
            version: "0.1.0",
            core_version: "0.1.0",
            mode: "development/demo",
            offline_runtime: true,
          });
          try {
            setLayout(loadCanonicalQwertyLayout());
          } catch (layoutErr) {
            setIpcError(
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

  function appendKey(value: string) {
    setPreview((prev) => prev + value);
  }

  async function onToggleKeyboard() {
    try {
      const visible = await toggleKeyboardWindow();
      setKeyboardVisible(visible);
      setIpcError(null);
    } catch (err) {
      setIpcError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-block">
          <img src="/looksy.svg" alt="" width={40} height={40} />
          <div>
            <p className="brand-name">Looksy</p>
            <p className="brand-tag">Offline gaze-swipe keyboard</p>
          </div>
        </div>
        <span className="mode-badge" role="status">
          Development / demo
        </span>
      </header>

      <section className="hero-note" aria-live="polite">
        <h1>Looksy</h1>
        <p>
          Offline webcam landmarks plus optional per-user gaze calibration. AI swipe
          decoding and systemwide typing are not implemented. Accuracy numbers come
          from held-out validation points — not from a decorative cursor alone.
        </p>
      </section>

      <TrackingPanel
        onStateChange={setTrackingState}
        onSnapshot={setTrackingSnap}
        onVideoElement={setTrackingVideoEl}
        onTrackingApi={setTrackingApi}
      />

      <CalibrationPanel
        features={trackingSnap.features}
        landmarkerResult={trackingSnap.landmarkerResult}
        trackingVideoEl={trackingVideoEl}
        trackingApi={trackingApi}
        trackingState={trackingState}
        metrics={trackingSnap.metrics}
        keyboardHostEl={keyboardHostEl}
        layout={layout}
        onModelChange={setCalibrationModel}
      />

      <div className="content-grid">
        <section className="panel" aria-labelledby="preview-heading">
          <div className="panel-header">
            <h2 id="preview-heading">Text preview</h2>
            <button type="button" className="ghost-btn" onClick={() => setPreview("")}>
              Clear
            </button>
          </div>
          <label className="sr-only" htmlFor="preview-input">
            Editable text preview
          </label>
          <textarea
            id="preview-input"
            className="preview-input"
            value={preview}
            onChange={(e) => setPreview(e.target.value)}
            placeholder="Type with your keyboard or click the on-screen keys…"
            rows={4}
          />
          <div ref={setKeyboardHostEl} className="settings-keyboard-plane">
            {layout ? (
              <VisualKeyboard layout={layout} onKey={appendKey} />
            ) : (
              <p className="fine-print" role="status">
                Loading keyboard layout…
              </p>
            )}
          </div>
        </section>

        <aside className="side-column">
          <section className="panel" aria-labelledby="status-heading">
            <h2 id="status-heading">Status</h2>
            <StatusIndicators status={status} />
            <p className="fine-print">
              Calibration becomes ready after a successful fit. AI decoder remains
              unavailable.
            </p>
          </section>

          <section className="panel" aria-labelledby="windows-heading">
            <h2 id="windows-heading">Floating keyboard window</h2>
            <p className="panel-copy">
              Demonstration shell. Gaze mapping uses the Settings keyboard plane
              bounds when present.
            </p>
            <div className="button-row">
              <button type="button" className="primary-btn" onClick={onToggleKeyboard}>
                {keyboardVisible ? "Hide keyboard window" : "Show keyboard window"}
              </button>
              <button
                type="button"
                className="ghost-btn"
                onClick={async () => {
                  await showKeyboardWindow();
                  setKeyboardVisible(true);
                }}
              >
                Show
              </button>
              <button
                type="button"
                className="ghost-btn"
                onClick={async () => {
                  await hideKeyboardWindow();
                  setKeyboardVisible(false);
                }}
              >
                Hide
              </button>
            </div>
          </section>

          <section className="panel" aria-labelledby="settings-heading">
            <h2 id="settings-heading">Settings (prepared)</h2>
            <form className="settings-form" onSubmit={(e) => e.preventDefault()}>
              <label>
                Activation shortcut (planned)
                <input
                  type="text"
                  defaultValue="Ctrl+Shift+L"
                  disabled
                  aria-describedby="shortcut-help"
                />
              </label>
              <p id="shortcut-help" className="fine-print">
                Global shortcut registration lands with native adapters later.
              </p>
              <label>
                Key size preference
                <select defaultValue="standard" disabled>
                  <option value="standard">Standard</option>
                  <option value="large">Large (low webcam accuracy)</option>
                </select>
              </label>
              <label>
                Layout
                <select defaultValue="qwerty_us" disabled>
                  <option value="qwerty_us">QWERTY US</option>
                </select>
              </label>
            </form>
          </section>

          <section className="panel" aria-labelledby="about-heading">
            <h2 id="about-heading">Runtime</h2>
            <dl className="meta-list">
              <div>
                <dt>App</dt>
                <dd>
                  {info?.name ?? "Looksy"} v{info?.version ?? "…"}
                </dd>
              </div>
              <div>
                <dt>Core</dt>
                <dd>v{info?.core_version ?? "…"}</dd>
              </div>
              <div>
                <dt>Mode</dt>
                <dd>{info?.mode ?? "development/demo"}</dd>
              </div>
              <div>
                <dt>Offline runtime</dt>
                <dd>{info?.offline_runtime ? "Yes" : "No"}</dd>
              </div>
            </dl>
            {ipcError ? (
              <p className="error-text" role="alert">
                IPC: {ipcError}
              </p>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  );
}
