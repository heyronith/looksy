/**
 * Looksy collector UI (Task 06.0 / 06.0a) — live capture pipeline.
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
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
import { MACKENZIE_PHRASES_10, MACKENZIE_PHRASE_LICENSE } from "../words/phrasesMackenzie";
import {
  readNextSession,
  writeNextSession,
  SessionStore,
  loadResumePointer,
  clearResumePointer,
  type SessionJson,
} from "../storage/sessionStore";
import { downloadZip } from "../export/buildZip";
import {
  CaptureController,
  type MeterSnapshot,
} from "../capture/captureController";

type Phase =
  | "consent"
  | "code"
  | "session_pick"
  | "chrome"
  | "card"
  | "position"
  | "dots"
  | "guided_demo"
  | "guided"
  | "free_demo"
  | "free"
  | "dots2"
  | "rest"
  | "done";

const CONSENT = `Looksy is building an eye-typing system. This page records your webcam's view of your eyes and face (small cropped images), face position measurements, and timing while you look at keys. Nothing is uploaded: everything stays in this browser until you download the file and choose to send it to Ronith. The data may be used to research and build Looksy, including a commercial product and research publications (without your name). You can ask Ronith to delete your data at any time.`;

const DOT_POSITIONS: Array<[number, number]> = [
  [0.1, 0.1], [0.5, 0.1], [0.9, 0.1],
  [0.1, 0.5], [0.5, 0.5], [0.9, 0.5],
  [0.1, 0.9], [0.5, 0.9], [0.9, 0.9],
  [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7],
];

const SPEEDS = [600, 450, 300] as const;

/** `?verify=1` — short live path: dots → 5 guided → 5 free → dots. */
function isVerifyShort(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("verify") === "1";
  } catch {
    return false;
  }
}

/** `?long=1` — ~10 min live session for 06.0c verification. */
function isLongVerify(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("long") === "1";
  } catch {
    return false;
  }
}

export function App() {
  const chromeOk = isChrome();
  const verifyShort = isVerifyShort() && !isLongVerify();
  const longVerify = isLongVerify();
  const [phase, setPhase] = useState<Phase>(() =>
    loadResumePointer() ? "consent" : "consent",
  );
  const [resumeOffer, setResumeOffer] = useState(loadResumePointer());
  const [agreed, setAgreed] = useState(false);
  const [code, setCode] = useState("");
  const [sessionIndex, setSessionIndex] = useState(1);
  const [pxPerMm, setPxPerMm] = useState<number | null>(null);
  const [meters, setMeters] = useState<MeterSnapshot | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [zipSize, setZipSize] = useState<number | null>(null);
  const [zipReady, setZipReady] = useState(false);
  const [sessionStats, setSessionStats] = useState<SessionJson | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [redoWord, setRedoWord] = useState(false);
  const [restLeft, setRestLeft] = useState(20);
  const [guidedSpeedIdx, setGuidedSpeedIdx] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const captureRef = useRef<CaptureController | null>(null);
  const [capture, setCapture] = useState<CaptureController | null>(null);
  const zipBytesRef = useRef<Uint8Array | null>(null);
  const sessionStartedAt = useRef<number>(0);
  const lastRestAt = useRef<number>(0);
  const pendingAfterRest = useRef<Phase | null>(null);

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
        if (phase === "free" || phase === "guided") return;
        const btn = document.querySelector<HTMLButtonElement>(
          "[data-primary]:not(:disabled)",
        );
        if (btn) {
          e.preventDefault();
          btn.click();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  // Keep capture tag in sync with phase
  useEffect(() => {
    captureRef.current?.setTag({
      phase,
      practice: phase === "guided" || phase === "free" ? undefined : false,
    } as never);
    captureRef.current?.setTag({ phase });
  }, [phase]);

  // Rest every ~4 minutes
  useEffect(() => {
    if (
      phase !== "guided" &&
      phase !== "free" &&
      phase !== "dots" &&
      phase !== "dots2"
    ) {
      return;
    }
    const id = window.setInterval(() => {
      if (performance.now() - lastRestAt.current > 4 * 60 * 1000) {
        pendingAfterRest.current = phase;
        setPhase("rest");
        setRestLeft(20);
        lastRestAt.current = performance.now();
      }
    }, 5000);
    return () => clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase !== "rest") return;
    if (restLeft <= 0) {
      setPhase(pendingAfterRest.current ?? "guided");
      return;
    }
    const t = window.setTimeout(() => setRestLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, restLeft]);

  const startCapture = async () => {
    if (!videoRef.current) {
      setCaptureError("Camera video element not ready — tap Retry");
      return;
    }
    setCaptureError(null);
    try {
      // Tear down any prior failed attempt.
      if (captureRef.current) {
        try {
          await captureRef.current.stop();
        } catch {
          /* ignore */
        }
        captureRef.current = null;
        setCapture(null);
      }
      const store = new SessionStore(code || "anon", sessionIndex);
      const cap = new CaptureController(store);
      cap.setListeners({
        onMeters: (m) => {
          setMeters(m);
          (
            window as unknown as { __LOOKSY_METERS?: MeterSnapshot }
          ).__LOOKSY_METERS = m;
          if (m.paused && m.allGreen) {
            if (cap.tryResumeFromMeters()) {
              setRedoWord(true);
              setToast("Resumed — redo current word");
              window.setTimeout(() => setToast(null), 1500);
            }
          }
        },
        onPause: (reason) => {
          setToast(`Paused: ${reason}`);
        },
      });
      await cap.start(videoRef.current);
      captureRef.current = cap;
      setCapture(cap);
      sessionStartedAt.current = performance.now();
      lastRestAt.current = performance.now();
      (
        window as unknown as { __LOOKSY_CAPTURE_STARTED?: boolean }
      ).__LOOKSY_CAPTURE_STARTED = true;
    } catch (err) {
      const msg = formatCaptureError(err);
      setCaptureError(msg);
      (
        window as unknown as { __LOOKSY_CAPTURE_STARTED?: boolean }
      ).__LOOKSY_CAPTURE_STARTED = false;
      console.error("[capture start]", err);
    }
  };

  const finishSession = async () => {
    const cap = captureRef.current;
    if (!cap || !geo || pxPerMm == null) return;
    await cap.flushPipeline();
    let meta = cap.buildSessionMeta({
      pxPerMm,
      keyboard: geo,
      wordsMeta: { sessionIndex, verifyShort, longVerify },
      phrasesLicense: MACKENZIE_PHRASE_LICENSE,
    });
    meta.packBytes = await cap.getStore().packByteLength();
    cap.getStore().setSession(meta);
    const zipT0 = performance.now();
    const pack = await downloadZip(cap.getStore());
    const zipBuildMs = performance.now() - zipT0;
    meta = await cap.finalizeSessionStats(meta, {
      zipBuildMs,
      zipBytes: pack.sizeBytes,
    });
    zipBytesRef.current = pack.bytes;
    setZipSize(pack.sizeBytes);
    setZipReady(true);
    setSessionStats(meta);
    const store = cap.getStore();
    const report = {
      medianFrameHz: meta.medianFrameHz,
      p10FrameHz: meta.p10FrameHz,
      frameCount: meta.frameCount,
      cropCount: meta.cropCount ?? meta.frameCount * 3,
      framesWithCropsMissing: meta.framesWithCropsMissing ?? 0,
      landmarksBytes: store.landmarksByteLength(),
      zipBytes: meta.zipBytes ?? pack.sizeBytes,
      packBytes: meta.packBytes ?? null,
      peakJsHeapBytes: meta.peakJsHeapBytes,
      stageTimings: meta.stageTimings ?? null,
      storeMedianMs: meta.storeMedianMs ?? null,
      storeP90Ms: meta.storeP90Ms ?? null,
      maxQueueDepth: meta.maxQueueDepth ?? 0,
      backpressureEvents: meta.backpressureEvents ?? 0,
      mediapipeDelegate: meta.mediapipeDelegate ?? null,
      zipBuildMs: meta.zipBuildMs ?? zipBuildMs,
    };
    (
      window as unknown as { __LOOKSY_REPORT?: typeof report }
    ).__LOOKSY_REPORT = report;
    await cap.stop();
    setPhase("done");
  };

  const downloadPartialResume = async () => {
    const ptr = resumeOffer;
    if (!ptr) return;
    const store = new SessionStore(ptr.participantCode, ptr.sessionIndex);
    const ok = await store.openExisting();
    if (!ok) {
      setToast("No partial session found");
      clearResumePointer();
      setResumeOffer(null);
      return;
    }
    if (!store.getSession()) {
      store.setSession({
        schemaVersion: 1,
        task: "06.0",
        consentVersion: "06.0",
        participantCode: ptr.participantCode,
        sessionIndex: ptr.sessionIndex,
        appGitSha: import.meta.env.VITE_GIT_SHA ?? "unknown",
        userAgent: navigator.userAgent,
        startedAtIso: new Date().toISOString(),
        endedAtIso: new Date().toISOString(),
        pxPerMm: 0,
        mmPerPx: 0,
        devicePixelRatio: window.devicePixelRatio || 1,
        window: { width: window.innerWidth, height: window.innerHeight },
        camera: { settings: {}, capabilities: {} },
        cameraControlsSamples: [],
        medianFrameIntervalMs: null,
        medianFrameHz: null,
        p10FrameHz: null,
        belowTargetHz: false,
        targetHz: 27,
        frameCount: store.frameCount,
        peakJsHeapBytes: null,
        distanceBaselineMm: null,
        events: [...store.getEvents()],
        keyboard: null,
        wordsMeta: { partial: true },
        phrasesLicense: null,
      });
    }
    const pack = await downloadZip(store);
    const blob = new Blob([
      pack.bytes.buffer.slice(
        pack.bytes.byteOffset,
        pack.bytes.byteOffset + pack.bytes.byteLength,
      ) as ArrayBuffer,
    ], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = store.zipFilename();
    a.click();
    URL.revokeObjectURL(url);
    clearResumePointer();
    setResumeOffer(null);
  };

  const progress = phaseProgress(phase);
  const liveHz = meters?.liveHz ?? null;
  const belowHz = meters?.belowTargetHz ?? false;

  if (!chromeOk) {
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
            {liveHz.toFixed(0)} Hz{belowHz ? " (<27)" : ""}
          </span>
        ) : null}
        {meters?.mediapipeDelegate ? (
          <span className="hz" data-testid="mp-delegate">
            {meters.mediapipeDelegate}
          </span>
        ) : null}
      </div>

      {meters?.stageTimings ? (
        <div
          className="timing-overlay"
          data-testid="stage-timings"
          style={{
            position: "fixed",
            left: 8,
            bottom: 8,
            zIndex: 30,
            fontFamily: "var(--mono)",
            fontSize: 11,
            background: "rgba(0,0,0,0.72)",
            color: "var(--fg-dim)",
            padding: "8px 10px",
            borderRadius: 8,
            lineHeight: 1.45,
            pointerEvents: "none",
          }}
        >
          <div>
            q {meters.queueDepth}/{meters.maxQueueDepth}
            {meters.backpressureEvents > 0
              ? ` · bp ${meters.backpressureEvents}`
              : ""}
          </div>
          {(
            ["draw", "detect", "crop", "encode", "store"] as const
          ).map((k) => {
            const s = meters.stageTimings?.[k];
            return (
              <div key={k}>
                {k} {s?.medianMs?.toFixed(1) ?? "—"}/{s?.p90Ms?.toFixed(1) ?? "—"} ms
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Hidden persistent video for continuous capture */}
      <video
        ref={videoRef}
        muted
        playsInline
        style={{
          position: "fixed",
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: "none",
        }}
      />

      {resumeOffer && phase === "consent" ? (
        <div className="screen">
          <h1 className="brand">Looksy</h1>
          <p>A previous session was interrupted.</p>
          <div className="row">
            <button
              className="btn"
              type="button"
              onClick={() => {
                setCode(resumeOffer.participantCode);
                setSessionIndex(resumeOffer.sessionIndex);
                setResumeOffer(null);
                setAgreed(true);
                setPhase("session_pick");
              }}
            >
              Resume session
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => void downloadPartialResume()}
            >
              Download what was recorded
            </button>
          </div>
        </div>
      ) : null}

      {phase === "consent" && !resumeOffer ? (
        <div className="screen">
          <h1 className="brand">Looksy</h1>
          <div className="card consent-text">{CONSENT}</div>
          <label className="row">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            I agree
          </label>
          <button
            className="btn"
            data-primary
            type="button"
            disabled={!agreed}
            onClick={() => setPhase("code")}
          >
            Continue
          </button>
        </div>
      ) : null}

      {phase === "code" ? (
        <div className="screen">
          <h1 className="brand">Looksy</h1>
          <p>Participant code</p>
          <input
            value={code}
            onChange={(e) =>
              setCode(
                e.target.value.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24),
              )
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
            disabled={code.trim().length < 2}
            onClick={() => {
              setSessionIndex(readNextSession(code));
              setPhase("session_pick");
            }}
          >
            Continue
          </button>
        </div>
      ) : null}

      {phase === "session_pick" ? (
        <div className="screen">
          <h1 className="brand">Looksy</h1>
          <p style={{ fontSize: 28 }}>Session {sessionIndex} of 6</p>
          <select
            value={sessionIndex}
            onChange={(e) => setSessionIndex(Number(e.target.value))}
            aria-label="Session number"
            style={{ fontSize: 18, padding: 8 }}
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                Session {n}
              </option>
            ))}
          </select>
          <button
            className="btn"
            data-primary
            type="button"
            onClick={() => setPhase("chrome")}
          >
            Continue
          </button>
        </div>
      ) : null}

      {phase === "chrome" ? (
        <div className="screen">
          <h1 className="brand">Looksy</h1>
          <p>Enter fullscreen to continue.</p>
          <button
            className="btn"
            data-primary
            type="button"
            onClick={() => {
              void document.documentElement.requestFullscreen?.().catch(() => {});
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
          videoRef={videoRef}
          meters={meters}
          verifyShort={verifyShort}
          captureError={captureError}
          onStartCapture={() => void startCapture()}
          onRetry={() => void startCapture()}
          onContinue={() => {
            captureRef.current?.lockDistanceBaseline();
            captureRef.current?.setTag({ phase: "dots" });
            setPhase("dots");
          }}
        />
      ) : null}

      {phase === "dots" || phase === "dots2" ? (
        <DotsScreen
          fast={verifyShort}
          onDone={() => {
            if (phase === "dots") {
              setGuidedSpeedIdx(0);
              setPhase(verifyShort || longVerify ? "guided" : "guided_demo");
            } else {
              void finishSession();
            }
          }}
        />
      ) : null}

      {phase === "guided_demo" ? (
        <GuidedDemoScreen
          speedMs={SPEEDS[guidedSpeedIdx]!}
          countdown={countdown}
          setCountdown={setCountdown}
          onDone={() => setPhase("guided")}
        />
      ) : null}

      {phase === "guided" && geo ? (
        <GuidedScreen
          geo={geo}
          words={COLLECTOR_SESSION_LISTS[sessionIndex - 1]?.guided ?? []}
          speedIdx={guidedSpeedIdx}
          capture={capture}
          redoWord={redoWord}
          clearRedo={() => setRedoWord(false)}
          shortVerify={verifyShort}
          longVerify={longVerify}
          onSpeedComplete={() => {
            if (verifyShort || longVerify) {
              setPhase("free");
              return;
            }
            if (guidedSpeedIdx < SPEEDS.length - 1) {
              setGuidedSpeedIdx((i) => i + 1);
              setPhase("guided_demo");
            } else {
              setPhase("free_demo");
            }
          }}
        />
      ) : null}

      {phase === "free_demo" ? (
        <FreeDemoScreen onDone={() => setPhase("free")} />
      ) : null}

      {phase === "free" && geo ? (
        <FreeScreen
          geo={geo}
          words={COLLECTOR_SESSION_LISTS[sessionIndex - 1]?.free ?? []}
          capture={capture}
          redoWord={redoWord}
          clearRedo={() => setRedoWord(false)}
          shortVerify={verifyShort}
          longVerify={longVerify}
          onToast={(m) => {
            setToast(m);
            window.setTimeout(() => setToast(null), 1200);
          }}
          onDone={() => {
            captureRef.current?.setTag({ phase: "dots2" });
            setPhase("dots2");
          }}
        />
      ) : null}

      {phase === "rest" ? (
        <div className="screen">
          <h1 className="brand">Looksy</h1>
          <p>Look away and blink</p>
          <p style={{ fontSize: 48 }}>{restLeft}</p>
          {restLeft <= 10 ? (
            <button
              className="btn"
              data-primary
              type="button"
              onClick={() => setPhase(pendingAfterRest.current ?? "guided")}
            >
              Continue
            </button>
          ) : null}
        </div>
      ) : null}

      {phase === "done" ? (
        <DoneScreen
          zipSize={zipSize}
          zipReady={zipReady}
          stats={sessionStats}
          onDownload={() => {
            const bytes = zipBytesRef.current;
            if (!bytes) return;
            const blob = new Blob([
              bytes.buffer.slice(
                bytes.byteOffset,
                bytes.byteOffset + bytes.byteLength,
              ) as ArrayBuffer,
            ], { type: "application/zip" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `looksy-${code || "demo"}-s${sessionIndex}.zip`;
            a.click();
            URL.revokeObjectURL(url);
            writeNextSession(code, Math.min(6, sessionIndex + 1));
            clearResumePointer();
          }}
          onDownloadSessionJson={() => {
            const s = sessionStats;
            if (!s) return;
            const blob = new Blob([`${JSON.stringify(s, null, 2)}\n`], {
              type: "application/json",
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `looksy-${code || "demo"}-s${sessionIndex}-session.json`;
            a.click();
            URL.revokeObjectURL(url);
          }}
          onDelete={() => {
            void captureRef.current?.getStore().clear();
            zipBytesRef.current = null;
            setZipReady(false);
            setZipSize(null);
            setSessionStats(null);
            setToast("Deleted from this browser");
          }}
        />
      ) : null}

      {meters?.paused ? (
        <div className="screen" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 20 }}>
          <PositionOverlay meters={meters} videoRef={videoRef} />
          <p>Reposition — resume when meters are green</p>
        </div>
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}

function phaseProgress(phase: Phase): { label: string; pct: number; eta: string } {
  const map: Record<Phase, { label: string; pct: number; eta: string }> = {
    consent: { label: "Setup", pct: 5, eta: "15 min" },
    code: { label: "Setup", pct: 8, eta: "15 min" },
    session_pick: { label: "Setup", pct: 10, eta: "15 min" },
    chrome: { label: "Setup", pct: 12, eta: "14 min" },
    card: { label: "Setup", pct: 18, eta: "14 min" },
    position: { label: "Setup", pct: 25, eta: "13 min" },
    dots: { label: "13-dot check", pct: 35, eta: "12 min" },
    guided_demo: { label: "Guided", pct: 40, eta: "10 min" },
    guided: { label: "Guided", pct: 55, eta: "8 min" },
    free_demo: { label: "Free", pct: 60, eta: "7 min" },
    free: { label: "Free", pct: 80, eta: "4 min" },
    dots2: { label: "13-dot check", pct: 92, eta: "1 min" },
    rest: { label: "Rest", pct: 70, eta: "—" },
    done: { label: "Download", pct: 100, eta: "0 min" },
  };
  return map[phase];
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
          props.onContinue(calibrateFromCardWidthPx(el.getBoundingClientRect().width).pxPerMm);
        }}
      >
        Continue
      </button>
    </div>
  );
}

function PositionOverlay(props: {
  meters: MeterSnapshot | null;
  videoRef: RefObject<HTMLVideoElement | null>;
}) {
  const m = props.meters;
  const outlineStyle: CSSProperties = {
    left: `${((m?.faceCentreNormX ?? 0.5) - (m?.faceSizeNorm ?? 0.3) / 2) * 100}%`,
    top: `${((m?.faceCentreNormY ?? 0.42) - (m?.faceSizeNorm ?? 0.3) / 1.4) * 100}%`,
    width: `${(m?.faceSizeNorm ?? 0.3) * 100}%`,
    height: `${(m?.faceSizeNorm ?? 0.3) * 120}%`,
  };
  return (
    <>
      <div className="preview-wrap">
        {/* Mirror of live video via CSS — same element is offscreen; clone stream display */}
        <video
          muted
          playsInline
          autoPlay
          ref={(el) => {
            if (el && props.videoRef.current?.srcObject) {
              el.srcObject = props.videoRef.current.srcObject;
              void el.play();
            }
          }}
        />
        <div
          className={`face-outline${m?.faceOk ? " ok" : ""}`}
          style={outlineStyle}
        />
      </div>
      <div className="meter">
        Distance {m?.distanceMm != null ? `${(m.distanceMm / 10).toFixed(0)} cm` : "—"}
        <div className="meter-track">
          <div className="meter-band" style={{ left: "25%", width: "50%" }} />
          <div className="meter-needle" style={{ left: `${(m?.distanceFrac ?? 0.5) * 100}%` }} />
        </div>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span>closer ←</span>
          <span>→ further</span>
        </div>
      </div>
      <div className="meter">
        Lighting:{" "}
        <strong
          style={{
            color:
              m?.lighting === "ok"
                ? "var(--ok)"
                : m?.lighting === "warn"
                  ? "var(--warn)"
                  : "var(--bad)",
          }}
        >
          {m?.lighting ?? "—"}
        </strong>
        {m && m.lighting !== "ok" ? (
          <div className="tip">add light in front of you</div>
        ) : null}
      </div>
    </>
  );
}

function formatCaptureError(err: unknown): string {
  if (!(err instanceof Error)) {
    const s = String(err);
    return s && s !== "undefined" ? s : "Capture failed to start";
  }
  const msg = (err.message || "").trim();
  const name = err.name || "";
  if (
    name === "permission_denied" ||
    /permission denied/i.test(msg) ||
    /NotAllowedError/i.test(msg)
  ) {
    return "Camera permission denied";
  }
  if (name === "model_error" || /model failed/i.test(msg)) {
    return msg.includes("model failed")
      ? msg
      : `Model failed to load: ${msg || name}`;
  }
  if (msg) return msg;
  if (name && name !== "Error") return name;
  return "Capture failed to start";
}

function PositionScreen(props: {
  videoRef: RefObject<HTMLVideoElement | null>;
  meters: MeterSnapshot | null;
  onStartCapture: () => void;
  onRetry: () => void;
  onContinue: () => void;
  captureError: string | null;
  verifyShort?: boolean;
}) {
  const [okFor, setOkFor] = useState(0);
  const started = useRef(false);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      props.onStartCapture();
    }
  }, [props]);

  const positionReady =
    !props.captureError &&
    (props.meters?.allGreen ||
      (Boolean(props.verifyShort) &&
        props.meters?.faceCentreNormX != null &&
        (props.meters.liveHz ?? 0) >= 20));

  useEffect(() => {
    if (!positionReady) {
      const t = window.setTimeout(() => setOkFor(0), 0);
      return () => clearTimeout(t);
    }
    const id = window.setInterval(() => setOkFor((n) => n + 100), 100);
    return () => clearInterval(id);
  }, [positionReady]);

  const ready = okFor >= (props.verifyShort ? 600 : 2000);

  return (
    <div className="screen" data-testid="position-screen">
      {props.captureError ? (
        <div className="capture-error" role="alert" data-testid="capture-error">
          <h1 className="brand">Looksy</h1>
          <p className="capture-error-title">Couldn’t start capture</p>
          <p className="capture-error-reason">{props.captureError}</p>
          <button
            className="btn"
            data-primary
            type="button"
            data-testid="capture-retry"
            onClick={props.onRetry}
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          <PositionOverlay meters={props.meters} videoRef={props.videoRef} />
          <div
            data-testid="meter-values"
            style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--fg-dim)" }}
          >
            face {props.meters?.faceOk ? "ok" : "—"} · dist{" "}
            {props.meters?.distanceMm?.toFixed(0) ?? "—"}mm · bright{" "}
            {props.meters?.eyeBrightness?.toFixed(0) ?? "—"} · contrast{" "}
            {props.meters?.eyeContrast?.toFixed(0) ?? "—"}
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
        </>
      )}
    </div>
  );
}

function DotsScreen(props: { onDone: () => void; fast?: boolean }) {
  const [i, setI] = useState(0);
  const [progress, setProgress] = useState(0);
  const [pos, setPos] = useState<{ x: number; y: number }>({
    x: DOT_POSITIONS[0]![0],
    y: DOT_POSITIONS[0]![1],
  });
  const dwellMs = props.fast ? 350 : 1200;
  const glideMs = props.fast ? 80 : 300;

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
            const t = Math.min(1, (now - start) / dwellMs);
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
              const t = Math.min(1, (now - glideStart) / glideMs);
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
  }, [props, dwellMs, glideMs]);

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

function GuidedDemoScreen(props: {
  speedMs: number;
  countdown: number | null;
  setCountdown: (n: number | null) => void;
  onDone: () => void;
}) {
  const [demoLetter, setDemoLetter] = useState(0);
  const word = "cat";

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      // 3s demo of one word at this speed
      for (let li = 0; li < word.length; li++) {
        if (cancelled) return;
        setDemoLetter(li);
        await new Promise((r) => setTimeout(r, props.speedMs));
      }
      for (const n of [3, 2, 1]) {
        if (cancelled) return;
        props.setCountdown(n);
        await new Promise((r) => setTimeout(r, 1000));
      }
      props.setCountdown(null);
      props.onDone();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [props]);

  return (
    <div className="screen">
      <p className="prompt">
        {word.split("").map((ch, i) => (
          <span key={i} className={i === demoLetter ? "current" : undefined}>
            {ch}
          </span>
        ))}
      </p>
      {props.countdown != null ? (
        <p style={{ fontSize: 72 }}>{props.countdown}</p>
      ) : (
        <p style={{ color: "var(--fg-dim)" }}>Demo · {props.speedMs} ms/letter</p>
      )}
    </div>
  );
}

function FreeDemoScreen(props: { onDone: () => void }) {
  const [t, setT] = useState(0);
  const word = "home";
  useEffect(() => {
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const u = Math.min(1, (now - start) / 10000);
      setT(u);
      if (u < 1) raf = requestAnimationFrame(step);
      else props.onDone();
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [props]);

  const letter = Math.min(word.length - 1, Math.floor(t * word.length));
  return (
    <div className="screen">
      <p className="prompt">{word}</p>
      <p style={{ color: "var(--fg-dim)" }}>
        press Space, look at each letter in turn, press Space
      </p>
      <div
        className="dot-target"
        style={{
          left: `${20 + letter * 15}%`,
          top: "60%",
          opacity: 0.7,
        }}
      />
    </div>
  );
}

function GuidedScreen(props: {
  geo: CollectorKeyboardGeometry;
  words: CollectorWordTag[];
  speedIdx: number;
  capture: CaptureController | null;
  redoWord: boolean;
  clearRedo: () => void;
  onSpeedComplete: () => void;
  shortVerify?: boolean;
  longVerify?: boolean;
}) {
  const practice = props.words.slice(0, 5);
  const perSpeed = Math.floor((props.words.length - 5) / 3);
  const scoredStart = 5 + props.speedIdx * perSpeed;
  const scored = props.words.slice(scoredStart, scoredStart + perSpeed);
  // ~4 min guided: ~120 words at 450ms/letter
  const longList = props.words.slice(0, Math.min(120, props.words.length));
  const [ready, setReady] = useState(
    props.shortVerify || props.longVerify ? false : props.speedIdx > 0,
  );
  const [wordIdx, setWordIdx] = useState(0);
  const [letterIdx, setLetterIdx] = useState(0);
  const [ring, setRing] = useState(1);
  const list = props.shortVerify
    ? practice
    : props.longVerify
      ? longList
      : ready
        ? scored
        : practice;
  const word = list[wordIdx];
  const speed = props.shortVerify
    ? 300
    : props.longVerify
      ? 450
      : (SPEEDS[props.speedIdx] ?? 450);

  useEffect(() => {
    if (!props.redoWord) return;
    const t = window.setTimeout(() => {
      setLetterIdx(0);
      props.clearRedo();
    }, 0);
    return () => clearTimeout(t);
  }, [props.redoWord, props]);

  useEffect(() => {
    if (!word) {
      if (props.shortVerify || props.longVerify || ready) props.onSpeedComplete();
      return;
    }
    const isPractice = props.shortVerify || props.longVerify ? true : !ready;
    props.capture?.setTag({
      phase: "guided",
      wordId: word.id,
      practice: isPractice,
      highlightKey: word.word[0] ?? null,
    });
    const letters = word.word.split("");
    let cancelled = false;
    const run = async () => {
      for (let li = 0; li < letters.length; li++) {
        if (cancelled) return;
        setLetterIdx(li);
        const paintStart = performance.now();
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        const paintMs = performance.now();
        props.capture?.setTag({
          highlightKey: letters[li]!,
          highlightPaintPerfMs: paintMs,
          wordId: word.id,
          practice: isPractice,
          phase: "guided",
        });
        void paintStart;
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
      await new Promise((r) =>
        setTimeout(r, props.shortVerify ? 200 : props.longVerify ? 400 : 1000),
      );
      setWordIdx((w) => w + 1);
      setLetterIdx(0);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [word, ready, speed, props]);

  if (!ready && !props.shortVerify && !props.longVerify) {
    return (
      <div className="screen">
        <p className="prompt">{word?.word ?? "…"}</p>
        <KeyboardView geo={props.geo} lit={word?.word[letterIdx] ?? null} ring={ring} />
        {wordIdx >= practice.length ? (
          <button
            className="btn"
            data-primary
            type="button"
            onClick={() => {
              setReady(true);
              setWordIdx(0);
            }}
          >
            Ready?
          </button>
        ) : (
          <p style={{ color: "var(--fg-dim)" }}>Practice (not scored)</p>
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
  capture: CaptureController | null;
  redoWord: boolean;
  clearRedo: () => void;
  onToast: (m: string) => void;
  onDone: () => void;
  shortVerify?: boolean;
  longVerify?: boolean;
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

  const practice = props.words.slice(0, 5);
  const scored = [...props.words.slice(5, 25), ...phraseWords.slice(0, 20)];
  // ~5 min free: ~40 words × ~7.5 s
  const longItems = [...props.words.slice(0, 30), ...phraseWords.slice(0, 15)];
  const [ready, setReady] = useState(false);
  const [idx, setIdx] = useState(0);
  const [recording, setRecording] = useState(false);
  const items = props.shortVerify
    ? practice
    : props.longVerify
      ? longItems
      : ready
        ? scored
        : practice;
  const item = items[idx];
  const autoFree = Boolean(props.shortVerify || props.longVerify);
  const freeDwellMs = props.longVerify ? 7500 : 700;

  useEffect(() => {
    if (!props.redoWord) return;
    const t = window.setTimeout(() => {
      setRecording(false);
      props.clearRedo();
    }, 0);
    return () => clearTimeout(t);
  }, [props.redoWord, props]);

  useEffect(() => {
    if (!item) return;
    props.capture?.setTag({
      phase: "free",
      wordId: item.id,
      practice: autoFree ? true : !ready,
      highlightKey: null,
    });
  }, [item, ready, props.capture, autoFree]);

  // Short/long verify: auto Space cadence.
  useEffect(() => {
    if (!autoFree || !item) return;
    let cancelled = false;
    const run = async () => {
      props.capture?.pulseEvent("space");
      setRecording(true);
      await new Promise((r) => setTimeout(r, freeDwellMs));
      if (cancelled) return;
      props.capture?.pulseEvent("space");
      setRecording(false);
      setIdx((i) => i + 1);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [item, autoFree, freeDwellMs, props.capture]);

  useEffect(() => {
    if (autoFree) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        props.capture?.pulseEvent("space");
        if (!recording) setRecording(true);
        else {
          setRecording(false);
          setIdx((i) => i + 1);
        }
      }
      if (e.key.toLowerCase() === "r" && recording) {
        props.capture?.pulseEvent("r");
        props.onToast("marked, retype");
        setRecording(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recording, props, autoFree]);

  useEffect(() => {
    if (autoFree) {
      if (idx >= items.length) props.onDone();
      return;
    }
    if (!ready && idx >= practice.length) {
      /* wait for Ready */
      return;
    }
    if (ready && idx >= items.length) props.onDone();
  }, [idx, ready, items.length, practice.length, props, autoFree]);

  if (!autoFree && !ready && idx >= practice.length) {
    return (
      <div className="screen">
        <button className="btn" data-primary type="button" onClick={() => { setReady(true); setIdx(0); }}>
          Ready?
        </button>
      </div>
    );
  }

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
      {!ready ? <p style={{ color: "var(--fg-dim)" }}>Practice</p> : null}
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
        width: Math.min(geo.viewportWidthPx, window.innerWidth - 24),
        height: geo.keyboard.heightPx + 24,
        position: "relative",
      }}
    >
      {geo.keys.map((k) => {
        const lit = props.lit === k.id;
        const scale = Math.min(1, (window.innerWidth - 24) / geo.viewportWidthPx);
        return (
          <div
            key={k.id}
            className={`key${lit ? " lit" : ""}`}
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
    </div>
  );
}

function DoneScreen(props: {
  zipSize: number | null;
  zipReady: boolean;
  stats: SessionJson | null;
  onDownload: () => void;
  onDownloadSessionJson: () => void;
  onDelete: () => void;
}) {
  const mb =
    props.zipSize != null ? (props.zipSize / (1024 * 1024)).toFixed(2) : "—";
  const s = props.stats;
  const fmt = (n: number | null | undefined, digits = 1) =>
    n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits);
  const fmtBytes = (n: number | null | undefined) => {
    if (n == null || !Number.isFinite(n)) return "—";
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)} MB`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)} KB`;
    return `${n} B`;
  };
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
      <button
        className="btn btn-ghost"
        type="button"
        disabled={!s}
        onClick={props.onDownloadSessionJson}
        data-testid="download-session-json"
      >
        Download session.json only
      </button>
      {s ? (
        <div
          className="card"
          data-testid="session-stats"
          style={{
            fontFamily: "var(--mono)",
            fontSize: 12,
            lineHeight: 1.55,
            textAlign: "left",
          }}
        >
          <strong style={{ fontFamily: "var(--sans)", fontSize: 14 }}>
            Session stats
          </strong>
          <div>median Hz {fmt(s.medianFrameHz, 2)} · p10 {fmt(s.p10FrameHz, 2)}</div>
          <div>
            store {fmt(s.storeMedianMs)}/{fmt(s.storeP90Ms)} ms (med/p90)
          </div>
          <div>
            queue max {s.maxQueueDepth ?? "—"} · backpressure{" "}
            {s.backpressureEvents ?? 0}
          </div>
          <div>
            frames {s.frameCount} · crops {s.cropCount ?? s.frameCount * 3} ·
            missing {s.framesWithCropsMissing ?? 0}
          </div>
          <div>
            pack {fmtBytes(s.packBytes)} · ZIP {fmtBytes(s.zipBytes)} · heap{" "}
            {fmtBytes(s.peakJsHeapBytes)}
          </div>
          <div>ZIP build {fmt(s.zipBuildMs, 0)} ms</div>
        </div>
      ) : null}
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
