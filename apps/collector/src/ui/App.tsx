/**
 * Looksy collector UI (Task 06.0 / 06.0e) — live capture pipeline.
 *
 * Render-loop rules (06.0e):
 *  - sequences (dots / guided letters / free recording) never depend on a
 *    props object or inline callback; callbacks live in `useLatest` refs;
 *  - meters flow capture → `metersRef` at frame rate and reach the UI only via
 *    the 5 Hz `useMetersUi` hook inside MeterHud / PositionOverlay;
 *  - `paused` is its own immediate state (freeze must not wait for the tick);
 *  - rest is an overlay, never a phase; block progress lives here.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { isChrome } from "../lib/browser";
import { readTestFlags, scaledMs } from "../lib/testFlags";
import {
  computeCollectorKeyboardGeometry,
  type CollectorKeyboardGeometry,
} from "../geometry/collectorKeyboard";
import { COLLECTOR_SESSION_LISTS } from "../words/generatedLists";
import { MACKENZIE_PHRASE_LICENSE } from "../words/phrasesMackenzie";
import {
  readNextSession,
  writeNextSession,
  SessionStore,
  loadResumePointer,
  clearResumePointer,
  type SessionJson,
  type SessionEvent,
} from "../storage/sessionStore";
import { downloadZip, triggerFileDownload } from "../export/buildZip";
import { CaptureController } from "../capture/captureController";
import { lw } from "./acceptance";
import { useLatest, useMountEffect } from "./hooks";
import {
  FULLSCREEN_PHASES,
  INITIAL_FREE,
  INITIAL_GUIDED,
  REST_PHASES,
  SPEEDS,
  type FreeProgress,
  type GuidedProgress,
  type Phase,
} from "./types";
import { CardScreen } from "./screens/CardScreen";
import { DoneScreen } from "./screens/DoneScreen";
import { DotsScreen } from "./screens/DotsScreen";
import { FreeDemoScreen, FreeScreen } from "./screens/FreeScreens";
import { GuidedDemoScreen, GuidedScreen } from "./screens/GuidedScreens";
import {
  FinishingOverlay,
  FullscreenOverlay,
  MeterHud,
  PauseOverlay,
  RestOverlay,
} from "./screens/Overlays";
import { PositionScreen } from "./screens/PositionScreen";
import type { MeterSnapshot } from "../capture/captureController";

const CONSENT = `Looksy is building an eye-typing system. This page records your webcam's view of your eyes and face (small cropped images), face position measurements, and timing while you look at keys. Nothing is uploaded: everything stays in this browser until you download the file and choose to send it to Ronith. The data may be used to research and build Looksy, including a commercial product and research publications (without your name). You can ask Ronith to delete your data at any time.`;

const REST_SECONDS = 20;
const REST_EVERY_MS = 4 * 60 * 1000;

export function App() {
  const chromeOk = isChrome();
  const [flags] = useState(() => readTestFlags());
  const { verifyShort, longVerify } = flags;

  const [phase, setPhase] = useState<Phase>("consent");
  const [resumeOffer, setResumeOffer] = useState(loadResumePointer());
  const [agreed, setAgreed] = useState(false);
  const [code, setCode] = useState("");
  const [sessionIndex, setSessionIndex] = useState(1);
  const [pxPerMm, setPxPerMm] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [zipSize, setZipSize] = useState<number | null>(null);
  const [zipReady, setZipReady] = useState(false);
  const [zipProgress, setZipProgress] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [sessionStats, setSessionStats] = useState<SessionJson | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [redoWord, setRedoWord] = useState(false);
  const [capture, setCapture] = useState<CaptureController | null>(null);

  // Block progress (lifted so rest / pause / fullscreen never lose place).
  const [guidedProg, setGuidedProg] = useState<GuidedProgress>(INITIAL_GUIDED);
  const [freeProg, setFreeProg] = useState<FreeProgress>(INITIAL_FREE);

  // Freeze sources.
  const [paused, setPaused] = useState(false);
  const [restActive, setRestActive] = useState(false);
  const [restLeft, setRestLeft] = useState(REST_SECONDS);
  const [fullscreenOk, setFullscreenOk] = useState(
    () => typeof document !== "undefined" && document.fullscreenElement != null,
  );
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));

  const videoRef = useRef<HTMLVideoElement>(null);
  const captureRef = useRef<CaptureController | null>(null);
  const metersRef = useRef<MeterSnapshot | null>(null);
  const zipFileRef = useRef<File | null>(null);
  const lastRestAt = useRef<number>(0);
  const pausedRef = useRef(false);
  const finishingRef = useRef(false);
  const captureStartedRef = useRef(false);
  const toastTimer = useRef<number | null>(null);

  const geo = useMemo((): CollectorKeyboardGeometry | null => {
    if (pxPerMm == null) return null;
    return computeCollectorKeyboardGeometry({
      viewportWidthPx: viewport.w,
      viewportHeightPx: viewport.h,
      mmPerPx: 1 / pxPerMm,
    });
  }, [pxPerMm, viewport.w, viewport.h]);

  const session = COLLECTOR_SESSION_LISTS[sessionIndex - 1];

  const needsFullscreen = FULLSCREEN_PHASES.includes(phase);
  const fullscreenBlocked = needsFullscreen && !fullscreenOk && !finishing;
  const frozen = paused || restActive || fullscreenBlocked;

  // Entering a freeze mid-recording aborts the current free word (adjust state
  // during render so there is no stale frame with recording still on).
  const [prevFrozen, setPrevFrozen] = useState(false);
  if (frozen !== prevFrozen) {
    setPrevFrozen(frozen);
    if (frozen) {
      setFreeProg((p) => (p.recording ? { ...p, recording: false } : p));
    }
  }

  const phaseRef = useLatest(phase);

  const showToast = (msg: string, ms = 1500) => {
    setToast(msg);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  };
  const showToastRef = useLatest(showToast);

  const pushEvent = (type: SessionEvent["type"], detail?: Record<string, unknown>) => {
    captureRef.current?.getStore().pushEvent({
      tPerfMs: performance.now(),
      type,
      detail,
    });
  };
  const pushEventRef = useLatest(pushEvent);

  // ---- viewport (keyboard geometry follows window resize) -----------------
  useEffect(() => {
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() =>
        setViewport({ w: window.innerWidth, h: window.innerHeight }),
      );
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // ---- fullscreen tracking -------------------------------------------------
  useEffect(() => {
    const onChange = () => {
      const on = document.fullscreenElement != null;
      setFullscreenOk(on);
      pushEventRef.current(on ? "fullscreen_enter" : "fullscreen_exit", {
        phase: phaseRef.current,
      });
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [pushEventRef, phaseRef]);

  useEffect(() => {
    if (!fullscreenBlocked) return;
    pushEventRef.current("fullscreen_blocked", { phase: phaseRef.current });
  }, [fullscreenBlocked, pushEventRef, phaseRef]);

  // ---- pause (immediate) ---------------------------------------------------
  const applyPaused = (on: boolean) => {
    if (pausedRef.current === on) return;
    pausedRef.current = on;
    setPaused(on);
  };
  const applyPausedRef = useLatest(applyPaused);

  // ---- rest overlay --------------------------------------------------------
  const startRest = () => {
    if (restActive || finishingRef.current) return;
    if (!FULLSCREEN_PHASES.includes(phaseRef.current)) return;
    lastRestAt.current = performance.now();
    setRestLeft(REST_SECONDS);
    setRestActive(true);
    pushEvent("rest", { action: "start", phase: phaseRef.current });
  };
  const startRestRef = useLatest(startRest);

  const finishRest = () => {
    setRestActive(false);
    lastRestAt.current = performance.now();
    pushEvent("rest", { action: "end", phase: phaseRef.current });
  };
  const finishRestRef = useLatest(finishRest);

  // Rest every ~4 min (unscaled — acceptance forces rest via hooks).
  useEffect(() => {
    if (!REST_PHASES.includes(phase) || restActive) return;
    const everyMs = REST_EVERY_MS;
    const pollMs = 5000;
    const id = window.setInterval(() => {
      if (pausedRef.current) return;
      if (performance.now() - lastRestAt.current > everyMs) {
        startRestRef.current();
      }
    }, pollMs);
    return () => window.clearInterval(id);
  }, [phase, restActive, flags, startRestRef]);

  // Rest countdown.
  useEffect(() => {
    if (!restActive) return;
    const t = window.setTimeout(() => {
      const next = restLeft - 1;
      setRestLeft(next);
      if (next <= 0) finishRestRef.current();
    }, scaledMs(1000, flags));
    return () => window.clearTimeout(t);
  }, [restActive, restLeft, flags, finishRestRef]);

  // ---- keyboard: Enter / Space activate the primary button -----------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Enter" && e.code !== "Space") return;
      const overlay = paused || restActive || fullscreenBlocked || finishing;
      if (phase === "free" && !overlay) return;
      // When an overlay is showing, never click stale buttons behind it.
      const btn = overlay
        ? document.querySelector<HTMLButtonElement>(
            ".overlay [data-primary]:not(:disabled)",
          )
        : document.querySelector<HTMLButtonElement>(
            "[data-primary]:not(:disabled)",
          );
      if (btn) {
        e.preventDefault();
        btn.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, paused, restActive, fullscreenBlocked, finishing]);

  // ---- capture tag follows phase ------------------------------------------
  useEffect(() => {
    if (phase === "guided" || phase === "free") {
      capture?.setTag({ phase });
    } else {
      capture?.setTag({
        phase,
        wordId: null,
        highlightKey: null,
        practice: false,
      });
    }
  }, [phase, capture]);

  // ---- capture start -------------------------------------------------------
  const startCapture = async () => {
    if (!videoRef.current) {
      setCaptureError("Camera video element not ready — tap Retry");
      return;
    }
    setCaptureError(null);
    try {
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
          metersRef.current = m;
          lw().__LOOKSY_METERS = m;
          if (m.paused !== pausedRef.current) applyPausedRef.current(m.paused);
        },
        onPause: (reason) => {
          applyPausedRef.current(true);
          showToastRef.current(`Paused: ${reason}`, 2500);
        },
        onResume: () => {
          applyPausedRef.current(false);
          // Redo the current word from its first letter.
          setRedoWord(true);
          setGuidedProg((p) => ({ ...p, letterIdx: 0 }));
          setFreeProg((p) => ({ ...p, recording: false }));
          showToastRef.current("Resumed — redo current word");
          window.setTimeout(() => setRedoWord(false), 1500);
        },
      });
      await cap.start(videoRef.current);
      captureRef.current = cap;
      setCapture(cap);
      lastRestAt.current = performance.now();
      captureStartedRef.current = true;
      lw().__LOOKSY_CAPTURE_STARTED = true;
    } catch (err) {
      setCaptureError(formatCaptureError(err));
      captureStartedRef.current = false;
      lw().__LOOKSY_CAPTURE_STARTED = false;
      console.error("[capture start]", err);
    }
  };

  // ---- finish / ZIP --------------------------------------------------------
  const finishSession = async () => {
    const cap = captureRef.current;
    if (!cap || !geo || pxPerMm == null || finishingRef.current) return;
    finishingRef.current = true;
    setFinishing(true);
    setZipProgress(0);
    try {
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
      const pack = await downloadZip(cap.getStore(), (done, total) =>
        setZipProgress(total > 0 ? Math.min(1, done / total) : 0),
      );
      const zipBuildMs = performance.now() - zipT0;
      meta = await cap.finalizeSessionStats(meta, {
        zipBuildMs,
        zipBytes: pack.sizeBytes,
      });
      zipFileRef.current = pack.file;
      setZipProgress(1);
      setZipSize(pack.sizeBytes);
      setZipReady(true);
      setSessionStats(meta);
      const store = cap.getStore();
      lw().__LOOKSY_REPORT = {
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
        zipFromOpfs: pack.fromOpfs,
      };
      await cap.stop();
      setPhase("done");
    } catch (err) {
      console.error("[finish session]", err);
      showToast(`Couldn't build the file: ${formatCaptureError(err)}`, 6000);
    } finally {
      finishingRef.current = false;
      setFinishing(false);
    }
  };

  // ---- resume pointer actions ---------------------------------------------
  /**
   * "Start this session again": prefill code + index and clear the partial
   * OPFS directory so the new capture cannot be mixed with the old one.
   */
  const startSessionAgain = async () => {
    const ptr = resumeOffer;
    if (!ptr) return;
    setCode(ptr.participantCode);
    setSessionIndex(ptr.sessionIndex);
    try {
      const store = new SessionStore(ptr.participantCode, ptr.sessionIndex);
      await store.init();
      await store.clear();
    } catch (err) {
      console.warn("[start again] could not clear partial session", err);
    }
    clearResumePointer();
    setResumeOffer(null);
    setAgreed(true);
    setPhase("session_pick");
  };

  const downloadPartialResume = async () => {
    const ptr = resumeOffer;
    if (!ptr) return;
    const store = new SessionStore(ptr.participantCode, ptr.sessionIndex);
    const ok = await store.openExisting();
    if (!ok) {
      showToast("No partial session found");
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
    triggerFileDownload(pack.file, store.zipFilename());
    clearResumePointer();
    setResumeOffer(null);
  };

  // ---- acceptance hooks ----------------------------------------------------
  const stateRef = useLatest({
    phase,
    guidedProg,
    freeProg,
    restActive,
    restLeft,
    fullscreenOk,
    fullscreenBlocked,
    paused,
    frozen,
    sessionIndex,
    code,
    zipProgress,
    zipReady,
    finishing,
  });
  const forceRestRef = useLatest(() => startRestRef.current());
  useMountEffect(() => {
    if (!flags.acceptance) return;
    const w = lw();
    w.__LOOKSY_SCREEN_ENTRY_COUNTS ??= {};
    w.__LOOKSY_FORCE_REST = () => forceRestRef.current();
    w.__LOOKSY_FORCE_PAUSE = (on: boolean) => {
      const cap = captureRef.current;
      if (cap) cap.setForcePause(on);
      else applyPausedRef.current(on);
    };
    w.__LOOKSY_SET_SYNTHETIC = (patch) => {
      captureRef.current?.setSyntheticState(patch);
    };
    w.__LOOKSY_GET_STATE = () => {
      const tag = captureRef.current?.getTag();
      const m = metersRef.current;
      return {
        ...stateRef.current,
        captureStarted: captureStartedRef.current,
        wordId: tag?.wordId ?? null,
        highlightKey: tag?.highlightKey ?? null,
        tagPhase: tag?.phase ?? null,
        tagPractice: tag?.practice ?? null,
        dotIndex: tag?.dotIndex ?? null,
        dotPhase: tag?.dotPhase ?? null,
        faceOk: m?.faceOk ?? null,
        lighting: m?.lighting ?? null,
        distanceMm: m?.distanceMm ?? null,
        distanceBaselineMm:
          captureRef.current?.getDistanceBaselineMm() ??
          m?.distanceBaselineMm ??
          null,
        pauseReason: m?.pauseReason ?? null,
        pauseResumeProgress: m?.pauseResumeProgress ?? 0,
        canRebaseline: m?.canRebaseline ?? false,
      };
    };
    return () => {
      delete w.__LOOKSY_FORCE_REST;
      delete w.__LOOKSY_FORCE_PAUSE;
      delete w.__LOOKSY_SET_SYNTHETIC;
      delete w.__LOOKSY_GET_STATE;
    };
  });

  const progress = phaseProgress(phase);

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

  const returnToFullscreen = () => {
    void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  return (
    <div className="app">
      <div className="progress">
        <strong>{progress.label}</strong>
        <div className="progress-bar">
          <span style={{ width: `${progress.pct}%` }} />
        </div>
        <span>~{progress.eta}</span>
        <MeterHud metersRef={metersRef} debug={flags.debug} />
      </div>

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
          <p className="tip" data-testid="resume-honesty">
            The recording cannot be continued. “Start this session again”
            begins a fresh capture and replaces the partial recording in this
            browser, so download it first if you want to keep it.
          </p>
          <div className="row">
            <button
              className="btn"
              type="button"
              onClick={() => void startSessionAgain()}
            >
              Start this session again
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
          metersRef={metersRef}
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

      <div
        hidden={paused}
        aria-hidden={paused || undefined}
        style={paused ? { display: "none" } : { display: "contents" }}
      >
        {phase === "dots" || phase === "dots2" ? (
          <DotsScreen
            phaseKey={phase}
            fast={verifyShort}
            timeScale={flags.timeScale}
            flags={flags}
            frozen={frozen}
            capture={capture}
            pxPerMm={pxPerMm}
            onDone={() => {
              if (phaseRef.current === "dots") {
                setGuidedProg(INITIAL_GUIDED);
                setPhase(verifyShort || longVerify ? "guided" : "guided_demo");
              } else {
                void finishSession();
              }
            }}
          />
        ) : null}

        {phase === "guided_demo" ? (
          <GuidedDemoScreen
            speedMs={SPEEDS[guidedProg.speedIdx] ?? SPEEDS[0]}
            flags={flags}
            frozen={frozen}
            onDone={() => setPhase("guided")}
          />
        ) : null}

        {phase === "guided" && geo ? (
          <GuidedScreen
            geo={geo}
            session={session}
            prog={guidedProg}
            setProg={setGuidedProg}
            capture={capture}
            flags={flags}
            frozen={frozen}
            redoWord={redoWord}
            shortVerify={verifyShort}
            longVerify={longVerify}
            onSpeedComplete={() => {
              if (verifyShort || longVerify) {
                setFreeProg(INITIAL_FREE);
                setPhase("free");
                return;
              }
              if (guidedProg.speedIdx < SPEEDS.length - 1) {
                setGuidedProg((p) => ({
                  speedIdx: p.speedIdx + 1,
                  wordIdx: 0,
                  letterIdx: 0,
                  practiceDone: true,
                }));
                setPhase("guided_demo");
              } else {
                setPhase("free_demo");
              }
            }}
          />
        ) : null}

        {phase === "free_demo" && geo ? (
          <FreeDemoScreen
            geo={geo}
            flags={flags}
            frozen={frozen}
            onDone={() => {
              setFreeProg(INITIAL_FREE);
              setPhase("free");
            }}
          />
        ) : null}

        {phase === "free" && geo ? (
          <FreeScreen
            geo={geo}
            session={session}
            prog={freeProg}
            setProg={setFreeProg}
            capture={capture}
            flags={flags}
            frozen={frozen}
            redoWord={redoWord}
            shortVerify={verifyShort}
            longVerify={longVerify}
            onToast={(m) => showToast(m, 1200)}
            onDone={() => {
              captureRef.current?.setTag({ phase: "dots2" });
              setPhase("dots2");
            }}
          />
        ) : null}
      </div>

      {phase === "done" ? (
        <DoneScreen
          zipSize={zipSize}
          zipReady={zipReady}
          zipProgress={zipProgress}
          stats={sessionStats}
          onDownload={() => {
            const file = zipFileRef.current;
            if (!file) return;
            triggerFileDownload(
              file,
              `looksy-${code || "demo"}-s${sessionIndex}.zip`,
            );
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
            zipFileRef.current = null;
            setZipReady(false);
            setZipSize(null);
            setZipProgress(0);
            setSessionStats(null);
            showToast("Deleted from this browser");
          }}
        />
      ) : null}

      {paused ? (
        <PauseOverlay
          metersRef={metersRef}
          videoRef={videoRef}
          onContinueFromHere={() => captureRef.current?.rebaselineAndResume()}
        />
      ) : null}

      {restActive ? (
        <RestOverlay
          left={restLeft}
          canSkip={restLeft <= 10}
          onContinue={() => finishRestRef.current()}
        />
      ) : null}

      {fullscreenBlocked ? (
        <FullscreenOverlay onReturn={returnToFullscreen} />
      ) : null}

      {finishing ? <FinishingOverlay progress={zipProgress} /> : null}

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
    done: { label: "Download", pct: 100, eta: "0 min" },
  };
  return map[phase];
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
