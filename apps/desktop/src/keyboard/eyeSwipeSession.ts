/**
 * Eye-swipe keyboard session state (post-calibration) — Task 05.3 / 05.3a.
 *
 * Gaze samples are pushed from the video pump (not React state). `pushGazePoint`
 * enqueues; `drainQueue` processes them strictly in order, one at a time.
 * Decode runs asynchronously without blocking further sample intake.
 */

import { DecoderClient } from "../decoder/decoderClient";
import type { DecoderV2Candidate } from "../decoder/types";
import type { PlaneBounds } from "../gaze/types";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import {
  CandidateReplaceMachine,
  replaceLastInsertedWord,
  type CandidateSlot,
} from "./candidateReplace";
import {
  computeKeyboardGeometryPx,
  hitTestKey,
  type KeyRectPx,
  type KeyboardGeometryPx,
} from "./keyboardLayout";
import {
  letterKeyCentresFromGeometry,
  planeNormToDegrees,
  planeNormToPx,
  resolveAngularCtx,
} from "./pxToDegrees";
import {
  ReverseCrossingMachine,
  type GazeSampleIn,
  type ReverseCrossingEvent,
} from "./reverseCrossing";
import {
  computeWer,
  computeWpm,
  median,
  percentile,
  rankOfIntended,
  tokenizeWords,
} from "./metrics";
import {
  PRACTICE_PHRASE_COUNT,
  practicePhrases,
  scoredPhrases,
} from "./phrases_en";
import type {
  TypingTestBundle,
  TypingTestPhraseRow,
  TypingTestWordRow,
} from "./typingTestExport";
import {
  alignKeyboardGeometry,
  type GeometryAlignReport,
} from "./geometryAlign";
import {
  ACCURACY_TARGET_KEYS,
  KeyboardAccuracyCheck,
  type AccuracyCheckSnapshot,
  type AccuracyTargetKeyId,
} from "./accuracyCheck";

export type EyeSwipeMode =
  | "free"
  | "typing_test"
  | "swipe_lab"
  | "swipe_lab_v2"
  | "glance_lab";

/** Decoder init must finish within this window or surface a visible error. */
export const DECODER_INIT_TIMEOUT_MS = 15_000;

/** Minimum gaze samples before Space starts an accuracy target. */
export const MIN_ACCURACY_SPACE_SAMPLES = 5;

export type GazePointIn = {
  tMs: number;
  planeNorm: { x: number; y: number };
  facePresent: boolean;
};

export type CalibrationSource = "full" | "saved+refresh";

export type EyeSwipeDiagnostics = {
  decoderReady: boolean;
  decodeInFlight: boolean;
  samplesPerSecond: number;
  facePresent: boolean;
  planeNorm: { x: number; y: number } | null;
  keyUnderGaze: string | null;
  gesturePhase: string;
  wetRefitApplied: boolean;
  lastError: string | null;
  geometry: GeometryAlignReport;
  wetRefitValidationMedianDeg: number | null;
  /** full = 25-dot calib; saved+refresh = loaded file + 5-dot refresh. */
  calibrationSource: CalibrationSource;
  refreshMedianDeg: number | null;
  keyboardAccuracyMedianDeg: number | null;
};

export type EyeSwipeUiState = {
  text: string;
  candidates: string[];
  prompt: string | null;
  pad: KeyRectPx | null;
  dwellTargetId: string | null;
  dwellProgress: number;
  /** 5-sample median-smoothed gaze in keyboard-local CSS px. */
  gazePx: { x: number; y: number } | null;
  statusLine: string | null;
  phase: "accuracy_check" | "keyboard" | "complete";
  accuracy: AccuracyCheckSnapshot | null;
  diagnostics: EyeSwipeDiagnostics;
};

export class EyeSwipeSession {
  private text = "";
  private candidates: string[] = [];
  private reverse = new ReverseCrossingMachine();
  private candidateMachine = new CandidateReplaceMachine();
  private decoder = new DecoderClient();
  private geo: KeyboardGeometryPx;
  private angularCtx: AngularGeometryContext;
  private keysDeg: Record<
    string,
    { letter: string; x_deg: number; y_deg: number; norm_x: number; norm_y: number }
  > = {};
  private mode: EyeSwipeMode;
  private phrases: string[] = [];
  private phraseIndex = 0;
  private practiceDone = false;
  private phraseStartedAtMs: number | null = null;
  private firstStartAtMs: number | null = null;
  private phraseRows: TypingTestPhraseRow[] = [];
  private currentWordRows: TypingTestWordRow[] = [];
  private corrections = 0;
  private intendedWords: string[] = [];
  private intendedWordIndex = 0;
  private decodeLatencies: number[] = [];
  private top1Hits = 0;
  private top3Hits = 0;
  private decodeCount = 0;
  private accidentalStartOrEnd = 0;
  private gestureAttempts = 0;
  private completedStarts = 0;
  private completedEnds = 0;
  private failedGestures = 0;
  private accidentalSplits = 0;
  private statusLine: string | null = null;
  private gazePx: { x: number; y: number } | null = null;
  private lastPlaneNorm: { x: number; y: number } | null = null;
  private lastFacePresent = false;
  private phase: "accuracy_check" | "keyboard" | "complete" = "accuracy_check";
  private appGitSha: string;
  private localPlane: PlaneBounds = { left: 0, top: 0, width: 1, height: 1 };
  private geometryReport!: GeometryAlignReport;
  private wetRefitApplied = false;
  private wetRefitValidationMedianDeg: number | null = null;
  private calibrationSource: CalibrationSource = "full";
  private refreshMedianDeg: number | null = null;
  private lastError: string | null = null;
  private decoderReady = false;
  private accuracy = new KeyboardAccuracyCheck();
  private sampleTimesMs: number[] = [];
  private pendingDecodes: Array<{
    trace: { t_ms: number[]; x_deg: number[]; y_deg: number[] };
    samples: GazeSampleIn[];
  }> = [];
  private disposed = false;

  /** Points handed to the session from the GazeEngine pump. */
  private gazeEnginePointsEmitted = 0;
  /** Samples fully processed by the ordered queue. */
  private samplesProcessed = 0;

  private queue: GazePointIn[] = [];
  private draining = false;
  private decodeInFlight = false;
  private uiDirtyCallback: (() => void) | null = null;
  private sampleProcessedHook: ((tMs: number) => void) | null = null;

  /** Test / harness hooks. */
  private decodeImpl: (
    trace: { t_ms: number[]; x_deg: number[]; y_deg: number[] },
  ) => Promise<{ candidates: DecoderV2Candidate[]; latencyMs: number }> =
    (trace) => this.decoder.decode(trace);
  private initImpl: () => Promise<number> = () =>
    this.decoder.init({ keys: this.keysDeg });
  private initTimeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    /** @deprecated Keyboard root is the plane; kept for call-site compat. */
    viewportWidth?: number;
    viewportHeight?: number;
    plane: PlaneBounds;
    ctx: AngularGeometryContext;
    physical: PhysicalDisplayConfig;
    mode: EyeSwipeMode;
    appGitSha?: string;
    wetRefitApplied?: boolean;
    wetRefitValidationMedianDeg?: number | null;
    calibrationSource?: CalibrationSource;
    refreshMedianDeg?: number | null;
    skipAccuracyCheck?: boolean;
    /** Override DPR in tests. */
    devicePixelRatio?: number;
  }) {
    // Keyboard root is positioned/sized to the calibration plane → compare
    // like-for-like so mismatch is false when the root matches the plane.
    this.geometryReport = alignKeyboardGeometry({
      plane: options.plane,
      viewportWidth: options.plane.width,
      viewportHeight: options.plane.height,
      viewportOriginX: options.plane.left,
      viewportOriginY: options.plane.top,
      devicePixelRatio:
        options.devicePixelRatio ??
        (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1),
    });
    this.localPlane = this.geometryReport.localPlane;
    console.info("[eyeswipe] geometry", {
      plane: this.geometryReport.plane,
      viewport: this.geometryReport.viewport,
      devicePixelRatio: this.geometryReport.devicePixelRatio,
      mismatch: this.geometryReport.mismatch,
      delta: this.geometryReport.delta,
    });
    this.geo = computeKeyboardGeometryPx(
      this.localPlane.width,
      this.localPlane.height,
    );
    this.angularCtx = resolveAngularCtx(
      options.physical,
      this.localPlane,
      options.ctx,
    );
    this.reverse.setDisplayMetrics({
      widthMm: options.physical.widthMm,
      heightMm: options.physical.heightMm,
      viewingDistanceMm: options.physical.viewingDistanceMm,
    });
    this.mode = options.mode;
    this.appGitSha = options.appGitSha ?? "unknown";
    this.wetRefitApplied = options.wetRefitApplied ?? false;
    this.wetRefitValidationMedianDeg =
      options.wetRefitValidationMedianDeg ?? null;
    this.calibrationSource = options.calibrationSource ?? "full";
    this.refreshMedianDeg = options.refreshMedianDeg ?? null;
    this.keysDeg = letterKeyCentresFromGeometry({
      letters: this.geo.letters,
      plane: this.localPlane,
      ctx: options.ctx,
      physical: options.physical,
    });
    if (options.skipAccuracyCheck) {
      this.phase = "keyboard";
    } else {
      this.phase = "accuracy_check";
      this.armAccuracyCheck();
    }
    if (options.mode === "typing_test") {
      this.phrases = [...practicePhrases(), ...scoredPhrases()];
      this.armPhrase();
    }
  }

  private armAccuracyCheck(): void {
    const targets = ACCURACY_TARGET_KEYS.map((id) => {
      const key = this.geo.letters.find((k) => k.id === id)!;
      const deg = this.keysDeg[id]!;
      return {
        keyId: id as AccuracyTargetKeyId,
        xPx: key.cx,
        yPx: key.cy,
        xDeg: deg.x_deg,
        yDeg: deg.y_deg,
      };
    });
    this.accuracy.start(targets);
    this.statusLine = this.accuracy.getSnapshot().instruction;
  }

  /** Override decoder for tests (e.g. slow mock). */
  setDecodeImpl(
    fn: (
      trace: { t_ms: number[]; x_deg: number[]; y_deg: number[] },
    ) => Promise<{ candidates: DecoderV2Candidate[]; latencyMs: number }>,
  ): void {
    this.decodeImpl = fn;
  }

  /** Override lexicon/worker init for tests. */
  setInitImpl(fn: () => Promise<number>): void {
    this.initImpl = fn;
  }

  /** Mark decoder ready without worker (tests). */
  markDecoderReadyForTest(): void {
    this.decoderReady = true;
    this.lastError = null;
    this.flushPendingDecodes();
    this.markUiDirty();
  }

  setUiDirtyCallback(cb: (() => void) | null): void {
    this.uiDirtyCallback = cb;
  }

  /** Test hook: called once per sample after ordered processing. */
  setSampleProcessedHook(cb: ((tMs: number) => void) | null): void {
    this.sampleProcessedHook = cb;
  }

  private markUiDirty(): void {
    this.uiDirtyCallback?.();
  }

  async initDecoder(timeoutMs = DECODER_INIT_TIMEOUT_MS): Promise<void> {
    try {
      await Promise.race([
        this.initImpl(),
        new Promise<never>((_, reject) => {
          this.initTimeoutId = setTimeout(() => {
            this.initTimeoutId = null;
            reject(
              new Error(
                `decoder error: init timed out after ${timeoutMs}ms`,
              ),
            );
          }, timeoutMs);
        }),
      ]);
      if (this.initTimeoutId != null) {
        clearTimeout(this.initTimeoutId);
        this.initTimeoutId = null;
      }
      if (this.disposed) return;
      this.decoderReady = true;
      this.lastError = null;
      this.markUiDirty();
      this.flushPendingDecodes();
    } catch (err) {
      if (this.initTimeoutId != null) {
        clearTimeout(this.initTimeoutId);
        this.initTimeoutId = null;
      }
      if (this.disposed) return;
      this.decoderReady = false;
      const reason =
        err instanceof Error ? err.message : "decoder init failed";
      const msg = reason.startsWith("decoder error:")
        ? reason.slice(0, 160)
        : `decoder error: ${reason}`.slice(0, 160);
      this.lastError = msg;
      this.statusLine = msg;
      this.markUiDirty();
      // Do not rethrow — keyboard/sample intake continue; UI reads lastError.
    }
  }

  /** Space during the in-keyboard accuracy check. */
  confirmAccuracySpace(tMs = performance.now()): void {
    if (this.phase !== "accuracy_check") return;
    const n = this.reverse.getMedianSampleCount();
    if (n < MIN_ACCURACY_SPACE_SAMPLES) {
      this.statusLine = `too few samples (n=${n})`;
      this.markUiDirty();
      return;
    }
    this.accuracy.confirmSpace(tMs);
    this.statusLine = this.accuracy.getSnapshot().instruction;
    this.markUiDirty();
  }

  getGeometryAlign(): GeometryAlignReport {
    return this.geometryReport;
  }

  dispose(): void {
    this.disposed = true;
    if (this.initTimeoutId != null) {
      clearTimeout(this.initTimeoutId);
      this.initTimeoutId = null;
    }
    this.queue = [];
    this.pendingDecodes = [];
    this.decoder.dispose();
  }

  getUiState(): EyeSwipeUiState {
    const snap = this.reverse.getSnapshot();
    const sm = this.reverse.getSmoothedGazePx();
    const gazeForUi =
      this.gazePx != null && this.samplesProcessed > 0 ? { ...sm } : this.gazePx;
    const keyUnder =
      gazeForUi != null
        ? hitTestKey(this.geo, gazeForUi.x, gazeForUi.y)?.id ?? null
        : null;
    const now = this.sampleTimesMs[this.sampleTimesMs.length - 1] ?? 0;
    const cutoff = now - 1000;
    while (
      this.sampleTimesMs.length > 0 &&
      this.sampleTimesMs[0]! < cutoff
    ) {
      this.sampleTimesMs.shift();
    }
    return {
      text: this.text,
      candidates: this.candidates,
      prompt:
        this.mode === "typing_test" &&
        this.phase === "keyboard" &&
        this.phraseIndex < this.phrases.length
          ? `${this.practiceDone ? "Phrase" : "Practice"} ${this.practiceDone ? this.phraseIndex - PRACTICE_PHRASE_COUNT + 1 : this.phraseIndex + 1}: ${this.phrases[this.phraseIndex]}`
          : null,
      pad: this.phase === "keyboard" ? snap.pad : null,
      dwellTargetId: this.phase === "keyboard" ? snap.dwellTargetId : null,
      dwellProgress: this.phase === "keyboard" ? snap.dwellProgress : 0,
      gazePx: gazeForUi,
      statusLine: this.statusLine,
      phase: this.phase,
      accuracy:
        this.phase === "accuracy_check" ? this.accuracy.getSnapshot() : null,
      diagnostics: {
        decoderReady: this.decoderReady,
        decodeInFlight: this.decodeInFlight,
        samplesPerSecond: this.sampleTimesMs.length,
        facePresent: this.lastFacePresent,
        planeNorm: this.lastPlaneNorm,
        keyUnderGaze: keyUnder,
        gesturePhase: snap.phase,
        wetRefitApplied: this.wetRefitApplied,
        lastError: this.lastError,
        geometry: this.geometryReport,
        wetRefitValidationMedianDeg: this.wetRefitValidationMedianDeg,
        calibrationSource: this.calibrationSource,
        refreshMedianDeg: this.refreshMedianDeg,
        keyboardAccuracyMedianDeg: this.accuracy.getSnapshot().medianErrDeg,
      },
    };
  }

  /** Latest in-keyboard G/Q/M median (degrees), if the check finished. */
  getKeyboardAccuracyMedianDeg(): number | null {
    return this.accuracy.getSnapshot().medianErrDeg;
  }

  getGeometry(): KeyboardGeometryPx {
    return this.geo;
  }

  getGazeCounters(): {
    gazeEnginePointsEmitted: number;
    samplesProcessed: number;
  } {
    return {
      gazeEnginePointsEmitted: this.gazeEnginePointsEmitted,
      samplesProcessed: this.samplesProcessed,
    };
  }

  isDecodeInFlight(): boolean {
    return this.decodeInFlight;
  }

  /**
   * Push a GazeEngine point from the video pump. Non-blocking; samples are
   * processed strictly in order by a synchronous drain loop.
   */
  pushGazePoint(point: GazePointIn): void {
    this.gazeEnginePointsEmitted += 1;
    this.queue.push(point);
    this.drainQueue();
  }

  private drainQueue(): void {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length > 0) {
        const point = this.queue.shift()!;
        this.processSample(point);
      }
    } finally {
      this.draining = false;
    }
  }

  private processSample(options: GazePointIn): void {
    // Map plane-norm into keyboard-local CSS (origin 0,0 = plane top-left).
    const px = planeNormToPx(options.planeNorm, this.localPlane);
    this.gazePx = px;
    this.lastPlaneNorm = { ...options.planeNorm };
    this.lastFacePresent = options.facePresent;
    this.sampleTimesMs.push(options.tMs);
    const deg = planeNormToDegrees(
      options.planeNorm,
      this.localPlane,
      this.angularCtx,
    );

    const sample: GazeSampleIn = {
      tMs: options.tMs,
      xPx: px.x,
      yPx: px.y,
      xDeg: deg.x_deg,
      yDeg: deg.y_deg,
      facePresent: options.facePresent,
    };

    // Always feed the median smoother (gaze dot = hit-test point).
    const events = this.reverse.step(this.geo, sample);

    if (this.phase === "accuracy_check") {
      this.accuracy.pushSample({
        tMs: options.tMs,
        xDeg: deg.x_deg,
        yDeg: deg.y_deg,
      });
      const snap = this.accuracy.getSnapshot();
      this.statusLine = snap.instruction;
      if (snap.phase === "done") {
        this.reverse.reset();
        this.phase = "keyboard";
        const med =
          snap.medianErrDeg != null
            ? ` · median ${snap.medianErrDeg.toFixed(2)}°`
            : "";
        this.statusLine = `Keyboard accuracy check done${med}`;
      }
      this.samplesProcessed += 1;
      this.sampleProcessedHook?.(options.tMs);
      this.markUiDirty();
      return;
    }

    if (this.phase !== "keyboard") {
      this.samplesProcessed += 1;
      return;
    }

    for (const e of events) {
      this.handleEvent(e, options.tMs);
    }
    if (this.reverse.isGestureActive()) {
      this.candidateMachine.reset();
    } else {
      const sm = this.reverse.getSmoothedGazePx();
      for (const e of this.candidateMachine.step({
        tMs: options.tMs,
        xPx: sm.x,
        yPx: sm.y,
        slots: this.candidateSlots().filter((s) => s.word),
      })) {
        if (e.type === "replace") {
          this.text = replaceLastInsertedWord(this.text, e.word);
          this.corrections += 1;
          this.candidates = [
            e.word,
            ...this.candidates.filter((w) => w !== e.word),
          ].slice(0, 3);
        }
      }
    }
    this.samplesProcessed += 1;
    this.sampleProcessedHook?.(options.tMs);
    this.markUiDirty();
  }

  private armPhrase(): void {
    const phrase = this.phrases[this.phraseIndex] ?? "";
    this.intendedWords = tokenizeWords(phrase);
    this.intendedWordIndex = 0;
    this.text = "";
    this.candidates = [];
    this.currentWordRows = [];
    this.corrections = 0;
    this.phraseStartedAtMs = null;
    this.firstStartAtMs = null;
    this.reverse.reset();
    this.candidateMachine.reset();
  }

  private candidateSlots(): CandidateSlot[] {
    const bar = this.geo.candidateBar;
    const w = (this.geo.viewportWidth - 48 - 24) / 3;
    return [0, 1, 2].map((i) => ({
      index: i as 0 | 1 | 2,
      word: this.candidates[i] ?? "",
      x: 24 + i * (w + 12),
      y: bar.y,
      width: w,
      height: bar.height,
    }));
  }

  private handleEvent(e: ReverseCrossingEvent, tMs: number): void {
    if (e.type === "gesture_up") {
      this.gestureAttempts += 1;
      return;
    }
    if (e.type === "gesture_failed") {
      this.failedGestures += 1;
      return;
    }
    if (e.type === "word_start") {
      this.completedStarts += 1;
      if (this.firstStartAtMs == null) this.firstStartAtMs = tMs;
      if (this.phraseStartedAtMs == null) this.phraseStartedAtMs = tMs;
      if (
        this.mode === "typing_test" &&
        this.intendedWordIndex >= this.intendedWords.length
      ) {
        this.accidentalStartOrEnd += 1;
      }
      this.statusLine = `swipe from ${e.keyId}`;
      return;
    }
    if (e.type === "word_cancel") {
      this.statusLine = `cancelled (${e.reason})`;
      return;
    }
    if (e.type === "word_end") {
      this.completedEnds += 1;
      if (
        this.mode === "typing_test" &&
        this.intendedWordIndex >= this.intendedWords.length
      ) {
        this.accidentalStartOrEnd += 1;
        this.accidentalSplits += 1;
      }
      const trace = {
        t_ms: e.trace.map((s) => s.tMs),
        x_deg: e.trace.map((s) => s.xDeg),
        y_deg: e.trace.map((s) => s.yDeg),
      };
      // Do not await — keep draining samples while the worker decodes.
      void this.runDecode(trace, e.trace);
      return;
    }
    if (e.type === "special_fire") {
      if (e.keyId === "backspace") {
        this.deleteLastWord();
        this.corrections += 1;
      } else if (e.keyId === "space") {
        if (!this.text.endsWith(" ")) this.text += " ";
      } else if (e.keyId === "enter") {
        if (this.mode === "typing_test") this.submitPhrase(tMs);
      }
    }
  }

  private async runDecode(
    trace: { t_ms: number[]; x_deg: number[]; y_deg: number[] },
    samples: GazeSampleIn[],
  ): Promise<void> {
    if (!this.decoderReady) {
      this.pendingDecodes.push({ trace, samples });
      this.statusLine = "decode queued (decoder loading)";
      this.markUiDirty();
      return;
    }
    if (this.decodeInFlight) {
      this.pendingDecodes.push({ trace, samples });
      return;
    }
    this.decodeInFlight = true;
    this.markUiDirty();
    try {
      const { candidates, latencyMs } = await this.decodeImpl(trace);
      if (this.disposed) return;
      this.decodeLatencies.push(latencyMs);
      this.applyDecode(candidates, samples);
    } catch (err) {
      if (this.disposed) return;
      this.statusLine =
        err instanceof Error ? err.message.slice(0, 120) : "decode failed";
      this.lastError =
        err instanceof Error
          ? `decoder error: ${err.message}`.slice(0, 160)
          : "decoder error: decode failed";
    } finally {
      this.decodeInFlight = false;
      this.markUiDirty();
      this.flushPendingDecodes();
    }
  }

  private flushPendingDecodes(): void {
    if (!this.decoderReady || this.decodeInFlight || this.disposed) return;
    const next = this.pendingDecodes.shift();
    if (!next) return;
    void this.runDecode(next.trace, next.samples);
  }

  private applyDecode(
    candidates: DecoderV2Candidate[],
    trace: GazeSampleIn[],
  ): void {
    const words = candidates.map((c) => c.word);
    this.candidates = words.slice(0, 3);
    const top = words[0];
    if (!top) {
      this.statusLine = "no candidates";
      return;
    }
    this.text += `${top} `;
    this.decodeCount += 1;

    if (this.mode === "typing_test") {
      const intended = this.intendedWords[this.intendedWordIndex];
      const rank = intended ? rankOfIntended(intended, words) : null;
      if (rank === 1) this.top1Hits += 1;
      if (rank != null && rank <= 3) this.top3Hits += 1;
      this.currentWordRows.push({
        wordLength: (intended ?? top).length,
        intendedRank: rank,
        durationMs:
          trace.length > 1
            ? trace[trace.length - 1]!.tMs - trace[0]!.tMs
            : 0,
        fixationCount: Math.max(1, Math.round(trace.length / 8)),
      });
      this.intendedWordIndex += 1;
    }
    this.statusLine = `→ ${top}`;
  }

  private deleteLastWord(): void {
    const trimmed = this.text.replace(/\s+$/, "");
    const idx = trimmed.lastIndexOf(" ");
    this.text = idx >= 0 ? `${trimmed.slice(0, idx + 1)}` : "";
    this.candidates = [];
  }

  private submitPhrase(tMs: number): void {
    if (this.mode !== "typing_test") return;
    const phrase = this.phrases[this.phraseIndex] ?? "";
    const started = this.firstStartAtMs ?? this.phraseStartedAtMs ?? tMs;
    const durSec = Math.max(0.001, (tMs - started) / 1000);
    const row: TypingTestPhraseRow = {
      lengthChars: this.text.length,
      wpm: computeWpm({ finalText: this.text.trimEnd(), durationSec: durSec }),
      wer: computeWer({ phrase, finalText: this.text.trimEnd() }),
      corrections: this.corrections,
      words: this.currentWordRows,
    };
    if (this.phraseIndex >= PRACTICE_PHRASE_COUNT) {
      this.phraseRows.push(row);
    }
    this.phraseIndex += 1;
    if (this.phraseIndex === PRACTICE_PHRASE_COUNT) this.practiceDone = true;
    if (this.phraseIndex >= this.phrases.length) {
      this.phase = "complete";
      this.statusLine = "typing test complete — export available";
      return;
    }
    this.armPhrase();
  }

  buildTypingTestBundle(): TypingTestBundle | null {
    if (this.mode !== "typing_test") return null;
    const wers = this.phraseRows
      .map((p) => p.wer)
      .filter((x): x is number => x != null);
    const wpms = this.phraseRows
      .map((p) => p.wpm)
      .filter((x): x is number => x != null);
    const sortedLat = [...this.decodeLatencies].sort((a, b) => a - b);
    return {
      schemaVersion: 1,
      task: "05.3",
      createdAtMs: Date.now(),
      appGitSha: this.appGitSha,
      engineConfigId: "C4",
      practicePhraseCount: PRACTICE_PHRASE_COUNT,
      scoredPhraseCount: this.phraseRows.length,
      phrases: this.phraseRows,
      session: {
        totalWpm: median(wpms),
        meanWer: wers.length
          ? wers.reduce((a, b) => a + b, 0) / wers.length
          : null,
        top1HitRate: this.decodeCount ? this.top1Hits / this.decodeCount : null,
        top3HitRate: this.decodeCount ? this.top3Hits / this.decodeCount : null,
        correctionsTotal: this.phraseRows.reduce(
          (s, p) => s + p.corrections,
          0,
        ),
        accidentalStartOrEnd: this.accidentalStartOrEnd,
        decodeLatencyMs: {
          median: median(sortedLat),
          p95: percentile(sortedLat, 0.95),
        },
        gazeEnginePointsEmitted: this.gazeEnginePointsEmitted,
        samplesProcessed: this.samplesProcessed,
        gestureAttempts: this.gestureAttempts,
        completedStarts: this.completedStarts,
        completedEnds: this.completedEnds,
        failedGestures: this.failedGestures,
        accidentalSplits: this.accidentalSplits,
        wetRefitValidationMedianDeg: this.wetRefitValidationMedianDeg,
        keyboardAccuracyTargets: this.accuracy.getSnapshot().results.map((r) => ({
          keyId: r.keyId,
          dxDeg: r.dxDeg,
          dyDeg: r.dyDeg,
          errDeg: r.errDeg,
        })),
        keyboardAccuracyMedianDeg: this.accuracy.getSnapshot().medianErrDeg,
        geometryMismatch: this.geometryReport.mismatch,
      },
    };
  }
}
