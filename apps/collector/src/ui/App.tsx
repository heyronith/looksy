/**
 * Looksy collector UI (Task 06.0) — visual guidance, no instruction-only screens.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { isChrome } from "../lib/browser";
import { calibrateFromCardWidthPx } from "../geometry/cardMeasure";
import {
  computeCollectorKeyboardGeometry,
  type CollectorKeyboardGeometry,
} from "../geometry/collectorKeyboard";
import {
  COLLECTOR_SESSION_LISTS,
  type CollectorWordTag,
} from "../words/generatedLists";
import { MACKENZIE_PHRASES_10 } from "../words/phrasesMackenzie";
import {
  readNextSession,
  writeNextSession,
  SessionStore,
} from "../storage/sessionStore";
import { downloadZip } from "../export/buildZip";

type Phase =
  | "consent"
  | "code"
  | "session_pick"
  | "chrome"
  | "card"
  | "position"
  | "dots"
  | "guided"
  | "free"
  | "dots2"
  | "done";

const CONSENT = `Looksy is building an eye-typing system. This page records your webcam's view of your eyes and face (small cropped images), face position measurements, and timing while you look at keys. Nothing is uploaded: everything stays in this browser until you download the file and choose to send it to Ronith. The data may be used to research and build Looksy, including a commercial product and research publications (without your name). You can ask Ronith to delete your data at any time.`;

const DOT_POSITIONS = [
  [0.1, 0.1],
  [0.5, 0.1],
  [0.9, 0.1],
  [0.1, 0.5],
  [0.5, 0.5],
  [0.9, 0.5],
  [0.1, 0.9],
  [0.5, 0.9],
  [0.9, 0.9],
  [0.3, 0.3],
  [0.7, 0.3],
  [0.3, 0.7],
  [0.7, 0.7],
] as const;

function useFullscreen(): { active: boolean; enter: () => Promise<void> } {
  const [active, setActive] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const onChange = () => setActive(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  return {
    active,
    enter: async () => {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      }
    },
  };
}

export function App() {
  const chromeOk = isChrome();
  const [phase, setPhase] = useState<Phase>("consent");
  const [agreed, setAgreed] = useState(false);
  const [code, setCode] = useState("");
  const [sessionIndex, setSessionIndex] = useState(1);
  const [pxPerMm, setPxPerMm] = useState<number | null>(null);
  const [liveHz, setLiveHz] = useState<number | null>(null);
  const [belowHz, setBelowHz] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [zipSize, setZipSize] = useState<number | null>(null);
  const [zipReady, setZipReady] = useState(false);
  const storeRef = useRef<SessionStore | null>(null);
  const zipBytesRef = useRef<Uint8Array | null>(null);
  const fs = useFullscreen();

  const geo = useMemo((): CollectorKeyboardGeometry | null => {
    if (pxPerMm == null) return null;
    return computeCollectorKeyboardGeometry({
      viewportWidthPx: window.innerWidth,
      viewportHeightPx: window.innerHeight,
      mmPerPx: 1 / pxPerMm,
    });
  }, [pxPerMm]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Enter" || e.code === "Space") {
        const btn = document.querySelector<HTMLButtonElement>(
          "[data-primary]:not(:disabled)",
        );
        if (btn && phase !== "free" && phase !== "guided") {
          e.preventDefault();
          btn.click();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  const progress = phaseProgress(phase);

  if (!chromeOk && phase !== "consent") {
    return (
      <div className="app">
        <div className="screen chrome-block">
          <h1 className="brand">Looksy</h1>
          <p>Please use Chrome on Mac or Windows for this session.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <div className="progress">
        <strong>{progress.label}</strong>
        <div className="progress-bar">
          <span style={{ width: `${progress.pct}%` }} />
        </div>
        <span>~{progress.eta}</span>
        {liveHz != null ? (
          <span className={belowHz ? "hz hz-bad" : "hz"}>
            {liveHz.toFixed(0)} Hz
            {belowHz ? " (<27)" : ""}
          </span>
        ) : null}
      </div>

      {phase === "consent" ? (
        <ConsentScreen
          agreed={agreed}
          setAgreed={setAgreed}
          onContinue={() => setPhase("code")}
        />
      ) : null}

      {phase === "code" ? (
        <CodeScreen
          code={code}
          setCode={setCode}
          onContinue={() => {
            const next = readNextSession(code);
            setSessionIndex(next);
            setPhase("session_pick");
          }}
        />
      ) : null}

      {phase === "session_pick" ? (
        <SessionPickScreen
          sessionIndex={sessionIndex}
          setSessionIndex={setSessionIndex}
          onContinue={() => {
            storeRef.current = new SessionStore(code, sessionIndex);
            setPhase(chromeOk ? "chrome" : "chrome");
          }}
        />
      ) : null}

      {phase === "chrome" ? (
        <div className="screen">
          <h1 className="brand">Looksy</h1>
          <p>Enter fullscreen to continue.</p>
          <button
            className="btn"
            data-primary
            type="button"
            onClick={async () => {
              try {
                await fs.enter();
              } catch {
                /* ignore */
              }
              setPhase("card");
            }}
          >
            Enter fullscreen
          </button>
        </div>
      ) : null}

      {phase === "card" ? (
        <CardScreen
          onContinue={(px) => {
            setPxPerMm(px);
            setPhase("position");
          }}
        />
      ) : null}

      {phase === "position" ? (
        <PositionScreen
          onContinue={() => setPhase("dots")}
          onHz={(hz, below) => {
            setLiveHz(hz);
            setBelowHz(below);
          }}
        />
      ) : null}

      {phase === "dots" || phase === "dots2" ? (
        <DotsScreen
          onDone={() => setPhase(phase === "dots" ? "guided" : "done")}
        />
      ) : null}

      {phase === "guided" && geo ? (
        <GuidedScreen
          geo={geo}
          words={COLLECTOR_SESSION_LISTS[sessionIndex - 1]?.guided ?? []}
          onDone={() => setPhase("free")}
        />
      ) : null}

      {phase === "free" && geo ? (
        <FreeScreen
          geo={geo}
          words={COLLECTOR_SESSION_LISTS[sessionIndex - 1]?.free ?? []}
          onToast={(m) => {
            setToast(m);
            window.setTimeout(() => setToast(null), 1200);
          }}
          onDone={async () => {
            // Package a minimal session if no frames were captured in UI demo path.
            const store =
              storeRef.current ?? new SessionStore(code, sessionIndex);
            if (store.frameCount === 0) {
              const { runCollectorDryRun } = await import(
                "../export/dryRunPipeline"
              );
              const dry = await runCollectorDryRun({
                frameCount: 30,
                participantCode: code || "demo",
                sessionIndex,
              });
              zipBytesRef.current = dry.zipBytes;
              setZipSize(dry.zipBytes.byteLength);
              setLiveHz(dry.medianFrameHz);
              setBelowHz(dry.sessionJson.belowTargetHz);
            } else {
              const pack = downloadZip(store);
              zipBytesRef.current = pack.bytes;
              setZipSize(pack.sizeBytes);
            }
            setZipReady(true);
            setPhase("dots2");
          }}
        />
      ) : null}

      {phase === "done" ? (
        <DoneScreen
          zipSize={zipSize}
          zipReady={zipReady}
          onDownload={() => {
            const bytes = zipBytesRef.current;
            if (!bytes) return;
            const blob = new Blob([bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ) as ArrayBuffer], { type: "application/zip" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `looksy-${code || "demo"}-s${sessionIndex}.zip`;
            a.click();
            URL.revokeObjectURL(url);
            writeNextSession(code, Math.min(6, sessionIndex + 1));
          }}
          onDelete={() => {
            storeRef.current?.clear();
            zipBytesRef.current = null;
            setZipReady(false);
            setZipSize(null);
            setToast("Deleted from this browser");
          }}
        />
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}

function phaseProgress(phase: Phase): {
  label: string;
  pct: number;
  eta: string;
} {
  const map: Record<Phase, { label: string; pct: number; eta: string }> = {
    consent: { label: "Setup", pct: 5, eta: "15 min" },
    code: { label: "Setup", pct: 8, eta: "15 min" },
    session_pick: { label: "Setup", pct: 10, eta: "15 min" },
    chrome: { label: "Setup", pct: 12, eta: "14 min" },
    card: { label: "Setup", pct: 18, eta: "14 min" },
    position: { label: "Setup", pct: 25, eta: "13 min" },
    dots: { label: "13-dot check", pct: 35, eta: "12 min" },
    guided: { label: "Guided", pct: 55, eta: "8 min" },
    free: { label: "Free", pct: 80, eta: "4 min" },
    dots2: { label: "13-dot check", pct: 92, eta: "1 min" },
    done: { label: "Download", pct: 100, eta: "0 min" },
  };
  return map[phase];
}

function ConsentScreen(props: {
  agreed: boolean;
  setAgreed: (v: boolean) => void;
  onContinue: () => void;
}) {
  return (
    <div className="screen">
      <h1 className="brand">Looksy</h1>
      <div className="card consent-text">{CONSENT}</div>
      <label className="row">
        <input
          type="checkbox"
          checked={props.agreed}
          onChange={(e) => props.setAgreed(e.target.checked)}
        />
        I agree
      </label>
      <button
        className="btn"
        data-primary
        type="button"
        disabled={!props.agreed}
        onClick={props.onContinue}
      >
        Continue
      </button>
    </div>
  );
}

function CodeScreen(props: {
  code: string;
  setCode: (v: string) => void;
  onContinue: () => void;
}) {
  return (
    <div className="screen">
      <h1 className="brand">Looksy</h1>
      <p>Participant code</p>
      <input
        value={props.code}
        onChange={(e) =>
          props.setCode(e.target.value.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24))
        }
        placeholder="e.g. p017"
        style={{
          fontSize: 24,
          padding: "10px 14px",
          borderRadius: 10,
          border: "1px solid #334155",
          background: "#0b0f14",
          color: "#fff",
          textAlign: "center",
        }}
      />
      <button
        className="btn"
        data-primary
        type="button"
        disabled={props.code.trim().length < 2}
        onClick={props.onContinue}
      >
        Continue
      </button>
    </div>
  );
}

function SessionPickScreen(props: {
  sessionIndex: number;
  setSessionIndex: (n: number) => void;
  onContinue: () => void;
}) {
  return (
    <div className="screen">
      <h1 className="brand">Looksy</h1>
      <p style={{ fontSize: 28 }}>Session {props.sessionIndex} of 6</p>
      <select
        value={props.sessionIndex}
        onChange={(e) => props.setSessionIndex(Number(e.target.value))}
        aria-label="Session number"
        style={{ fontSize: 18, padding: 8 }}
      >
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <option key={n} value={n}>
            Session {n}
          </option>
        ))}
      </select>
      <button className="btn" data-primary type="button" onClick={props.onContinue}>
        Continue
      </button>
    </div>
  );
}

function CardScreen(props: { onContinue: (pxPerMm: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="screen">
      <h1 className="brand">Looksy</h1>
      <p>Match this rectangle to a credit card held flat on the screen.</p>
      <div className="card-measure" ref={ref} />
      <button
        className="btn"
        data-primary
        type="button"
        onClick={() => {
          const el = ref.current;
          if (!el) return;
          const w = el.getBoundingClientRect().width;
          const cal = calibrateFromCardWidthPx(w);
          props.onContinue(cal.pxPerMm);
        }}
      >
        Continue
      </button>
    </div>
  );
}

function PositionScreen(props: {
  onContinue: () => void;
  onHz: (hz: number, below: boolean) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [okFor, setOkFor] = useState(0);
  const [distanceFrac, setDistanceFrac] = useState(0.5);
  const [light, setLight] = useState<"bad" | "warn" | "ok">("warn");
  const [faceOk, setFaceOk] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let alive = true;
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30, min: 24 },
          },
          audio: false,
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch {
        // Demo without camera: animate meters.
      }
      let t0 = performance.now();
      let frames = 0;
      const tick = (now: number) => {
        if (!alive) return;
        frames += 1;
        if (now - t0 >= 1000) {
          const hz = frames / ((now - t0) / 1000);
          props.onHz(hz, hz < 27);
          frames = 0;
          t0 = now;
        }
        // Synthetic readiness oscillation until real face pipeline wires in.
        const wave = 0.5 + 0.2 * Math.sin(now / 700);
        setDistanceFrac(wave);
        const dOk = wave > 0.35 && wave < 0.7;
        const l: "bad" | "warn" | "ok" =
          wave > 0.55 ? "ok" : wave > 0.4 ? "warn" : "bad";
        setLight(l);
        setFaceOk(dOk && l === "ok");
        setOkFor((prev) => (dOk && l === "ok" ? prev + 16 : 0));
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    void start();
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [props]);

  const ready = okFor >= 2000;

  return (
    <div className="screen">
      <div className="preview-wrap">
        <video ref={videoRef} muted playsInline />
        <div className={`face-outline${faceOk ? " ok" : ""}`} />
      </div>
      <div className="meter">
        Distance
        <div className="meter-track">
          <div className="meter-band" style={{ left: "30%", width: "40%" }} />
          <div
            className="meter-needle"
            style={{ left: `${distanceFrac * 100}%` }}
          />
        </div>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span>closer ←</span>
          <span>→ further</span>
        </div>
      </div>
      <div className="meter">
        Lighting:{" "}
        <strong style={{ color: light === "ok" ? "var(--ok)" : light === "warn" ? "var(--warn)" : "var(--bad)" }}>
          {light}
        </strong>
        {light !== "ok" ? (
          <div className="tip">add light in front of you</div>
        ) : null}
      </div>
      <button
        className="btn"
        data-primary
        type="button"
        disabled={!ready}
        onClick={props.onContinue}
      >
        Continue
      </button>
    </div>
  );
}

function DotsScreen(props: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const [progress, setProgress] = useState(0);
  const [pos, setPos] = useState<{ x: number; y: number }>({
    x: DOT_POSITIONS[0]![0],
    y: DOT_POSITIONS[0]![1],
  });

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      for (let d = 0; d < DOT_POSITIONS.length; d++) {
        if (cancelled) return;
        setI(d);
        const target = DOT_POSITIONS[d]!;
        setPos({ x: target[0], y: target[1] });
        const start = performance.now();
        await new Promise<void>((resolve) => {
          const step = (now: number) => {
            if (cancelled) return resolve();
            const t = Math.min(1, (now - start) / 1200);
            setProgress(t);
            if (t < 1) requestAnimationFrame(step);
            else resolve();
          };
          requestAnimationFrame(step);
        });
        if (d < DOT_POSITIONS.length - 1) {
          const next = DOT_POSITIONS[d + 1]!;
          const glideStart = performance.now();
          await new Promise<void>((resolve) => {
            const step = (now: number) => {
              if (cancelled) return resolve();
              const t = Math.min(1, (now - glideStart) / 300);
              setPos({
                x: target[0] + (next[0] - target[0]) * t,
                y: target[1] + (next[1] - target[1]) * t,
              });
              if (t < 1) requestAnimationFrame(step);
              else resolve();
            };
            requestAnimationFrame(step);
          });
        }
      }
      props.onDone();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [props]);

  const scale = 1 - progress * 0.85;
  return (
    <div className="screen" style={{ position: "relative" }}>
      <div style={{ position: "absolute", top: 12, right: 16, color: "var(--fg-dim)" }}>
        {i + 1} / 13
      </div>
      <div
        className="dot-target"
        style={{
          left: `${pos.x * 100}%`,
          top: `${pos.y * 100}%`,
          transform: `translate(-50%, -50%) scale(${scale})`,
          boxShadow: `0 0 0 ${4 + (1 - progress) * 18}px rgba(61,214,198,${0.35 * (1 - progress)})`,
        }}
      />
    </div>
  );
}

function GuidedScreen(props: {
  geo: CollectorKeyboardGeometry;
  words: CollectorWordTag[];
  onDone: () => void;
}) {
  const practice = props.words.slice(0, 5);
  const scored = props.words.slice(5, 40);
  const [ready, setReady] = useState(false);
  const [wordIdx, setWordIdx] = useState(0);
  const [letterIdx, setLetterIdx] = useState(0);
  const [ring, setRing] = useState(1);
  const list = ready ? scored : practice;
  const word = list[wordIdx];
  const speeds = [600, 450, 300];
  const speed = speeds[Math.min(2, Math.floor(wordIdx / 12))] ?? 450;

  useEffect(() => {
    if (!word) {
      if (ready) props.onDone();
      return;
    }
    const letters = word.word.split("");
    let cancelled = false;
    const run = async () => {
      for (let li = 0; li < letters.length; li++) {
        if (cancelled) return;
        setLetterIdx(li);
        const start = performance.now();
        await new Promise<void>((resolve) => {
          const step = (now: number) => {
            if (cancelled) return resolve();
            const t = Math.min(1, (now - start) / speed);
            setRing(1 - t);
            if (t < 1) requestAnimationFrame(step);
            else resolve();
          };
          requestAnimationFrame(step);
        });
      }
      await new Promise((r) => setTimeout(r, 1000));
      setWordIdx((w) => w + 1);
      setLetterIdx(0);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [word, ready, speed, props]);

  if (!ready) {
    return (
      <div className="screen">
        <p className="prompt">{word?.word ?? "…"}</p>
        <KeyboardView
          geo={props.geo}
          lit={word?.word[letterIdx] ?? null}
          ring={ring}
        />
        {wordIdx >= practice.length - 1 && letterIdx === 0 ? (
          <button className="btn" data-primary type="button" onClick={() => {
            setReady(true);
            setWordIdx(0);
          }}>
            Ready?
          </button>
        ) : (
          <p style={{ color: "var(--fg-dim)" }}>Practice</p>
        )}
      </div>
    );
  }

  if (!word) return null;
  return (
    <div className="screen">
      <p className="prompt">
        {word.word.split("").map((ch, i) => (
          <span key={i} className={i === letterIdx ? "current" : undefined}>
            {ch}
          </span>
        ))}
      </p>
      <KeyboardView geo={props.geo} lit={word.word[letterIdx] ?? null} ring={ring} />
    </div>
  );
}

function FreeScreen(props: {
  geo: CollectorKeyboardGeometry;
  words: CollectorWordTag[];
  onToast: (m: string) => void;
  onDone: () => void;
}) {
  const phraseWords = MACKENZIE_PHRASES_10.flatMap((p, pi) =>
    p.split(/\s+/).map((w, wi) => ({
      id: `phrase-${pi}-${wi}`,
      word: w.toLowerCase().replace(/[^a-z]/g, ""),
      block: "free" as const,
      session: 0,
      repeat: 1,
      phrase: p,
      phraseWordIndex: wi,
    })),
  ).filter((w) => w.word.length > 0);

  const items = [...props.words.slice(0, 20), ...phraseWords.slice(0, 30)];
  const [idx, setIdx] = useState(0);
  const [recording, setRecording] = useState(false);
  const item = items[idx];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        if (!recording) setRecording(true);
        else {
          setRecording(false);
          setIdx((i) => i + 1);
        }
      }
      if (e.key.toLowerCase() === "r" && recording) {
        props.onToast("marked, retype");
        setRecording(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recording, props]);

  useEffect(() => {
    if (idx >= items.length) props.onDone();
  }, [idx, items.length, props]);

  if (!item) return null;
  const phrase =
    "phrase" in item && typeof item.phrase === "string" ? item.phrase : null;

  return (
    <div className="screen">
      <p style={{ color: "var(--fg-dim)", fontSize: 13 }}>
        Look at each letter as if typing. Press Space when done.
      </p>
      {phrase ? (
        <p className="prompt">
          {phrase.split(/\s+/).map((w, i) => (
            <span key={i}>
              {i > 0 ? " " : null}
              <span
                className={
                  i === (item as { phraseWordIndex?: number }).phraseWordIndex
                    ? "current"
                    : undefined
                }
              >
                {w}
              </span>
            </span>
          ))}
        </p>
      ) : (
        <p className="prompt">{item.word}</p>
      )}
      <div className={`space-icon${recording ? " rec" : ""}`}>
        <span className="dot" />
      </div>
      <KeyboardView geo={props.geo} lit={null} ring={0} />
    </div>
  );
}

function KeyboardView(props: {
  geo: CollectorKeyboardGeometry;
  lit: string | null;
  ring: number;
}) {
  const { geo } = props;
  return (
    <div
      className="keyboard"
      style={{
        width: geo.viewportWidthPx,
        maxWidth: "100%",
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
            style={{
              left: k.xPx - geo.keyboard.xPx,
              top: k.yPx - geo.keyboard.yPx,
              width: k.widthPx,
              height: k.heightPx,
              fontSize: Math.max(12, k.widthPx * 0.45),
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
    </div>
  );
}

function DoneScreen(props: {
  zipSize: number | null;
  zipReady: boolean;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const mb =
    props.zipSize != null ? (props.zipSize / (1024 * 1024)).toFixed(2) : "—";
  return (
    <div className="screen">
      <h1 className="brand">Looksy</h1>
      <button
        className="btn"
        data-primary
        type="button"
        disabled={!props.zipReady}
        onClick={props.onDownload}
        style={{ fontSize: 22, padding: "16px 28px" }}
      >
        Download your data ({mb} MB)
      </button>
      <div className="card">
        <ol>
          <li>Download</li>
          <li>Upload to the shared Google Drive folder</li>
          <li>Done</li>
        </ol>
      </div>
      <button className="btn btn-danger" type="button" onClick={props.onDelete}>
        Delete my data from this browser
      </button>
    </div>
  );
}
