/**
 * Swipe-lab session (Task 05.4): region-bounded swipes, three decoders per
 * trace, fixed word list. No dwell / action strip / flick gestures.
 */

import { DecoderClient } from "../decoder/decoderClient";
import { detectFixationsFromTrace } from "../decoder/fixations";
import type { GazeTrace, KeyCentreMap } from "../decoder/types";
import { V2_30_PARAMS } from "../decoder/params";
import type { PlaneBounds } from "../gaze/types";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import { planeMatchesFullscreenViewport } from "../lib/windowGeometry";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import {
  ACCURACY_TARGET_KEYS,
  KeyboardAccuracyCheck,
  type AccuracyCheckSnapshot,
  type AccuracyTargetKeyId,
} from "./accuracyCheck";
import {
  alignKeyboardGeometry,
  type GeometryAlignReport,
} from "./geometryAlign";
import { INTERACTION } from "./interactionConstants";
import {
  letterKeyCentresFromGeometry,
  planeNormToDegrees,
  planeNormToPx,
  resolveAngularCtx,
} from "./pxToDegrees";
import { decodeSwipeLabTriple } from "./swipeLabDecode";
import {
  computeSwipeLabTotals,
  type SwipeLabAffineSnapshot,
  type SwipeLabBundle,
  type SwipeLabTracePoint,
  type SwipeLabTraceRow,
  type SwipeLabWordRow,
} from "./swipeLabExport";
import {
  computeSwipeLabGeometryPx,
  type SwipeLabGeometryPx,
} from "./swipeLabLayout";
import {
  identityOnlineAffine,
  type OnlineAffineState,
} from "./swipeLabOnlineAffine";
import {
  SwipeLabRegionMachine,
  type SwipeLabRegionSample,
} from "./swipeLabRegions";
import {
  SWIPE_LAB_PRACTICE_COUNT,
  SWIPE_LAB_SCORED_COUNT,
  swipeLabWordList,
  type SwipeLabWord,
} from "./swipeLabWords";

export type SwipeLabGazePointIn = {
  tMs: number;
  planeNorm: { x: number; y: number };
  facePresent: boolean;
};

export type SwipeLabPhase =
  | "fullscreen_blocked"
  | "accuracy_check"
  | "lab"
  | "feedback"
  | "complete";

export type SwipeLabUiState = {
  phase: SwipeLabPhase;
  promptWord: string | null;
  wordIndex: number;
  wordTotal: number;
  practice: boolean;
  feedback: { top1: string; correct: boolean } | null;
  statusLine: string | null;
  gazePx: { x: number; y: number } | null;
  showGazeDot: boolean;
  accuracy: AccuracyCheckSnapshot | null;
  geometry: SwipeLabGeometryPx;
  diagnostics: {
    decoderReady: boolean;
    decodeInFlight: boolean;
    samplesPerSecond: number;
    facePresent: boolean;
    calibrationSource: "full" | "saved+refresh";
    refreshMedianDeg: number | null;
    keyboardAccuracyMedianDeg: number | null;
    regionPhase: string;
    lastError: string | null;
    geometryAlign: GeometryAlignReport;
  };
};

export type SwipeLabFullscreenGate = {
  ok: boolean;
  reason: string | null;
};

/** Pure fullscreen check used by entry + tests. */
export function swipeLabFullscreenGate(
  plane: PlaneBounds,
  windowGeo: WindowGeometrySnapshot | null,
): SwipeLabFullscreenGate {
  if (!windowGeo) {
    return { ok: false, reason: "Swipe lab needs fullscreen" };
  }
  if (!planeMatchesFullscreenViewport(plane, windowGeo)) {
    return { ok: false, reason: "Swipe lab needs fullscreen" };
  }
  return { ok: true, reason: null };
}

export class SwipeLabSession {
  private readonly localPlane: PlaneBounds;
  private readonly angularCtx: AngularGeometryContext;
  private readonly geo: SwipeLabGeometryPx;
  private readonly keysDeg: KeyCentreMap;
  private readonly geometryAlign: GeometryAlignReport;
  private readonly words: SwipeLabWord[];
  private readonly regions = new SwipeLabRegionMachine();
  private readonly accuracy = new KeyboardAccuracyCheck();
  private readonly decoder = new DecoderClient();
  private readonly appGitSha: string;
  private readonly calibrationSource: "full" | "saved+refresh";
  private readonly refreshMedianDeg: number | null;
  private readonly fullscreenOk: boolean;

  private phase: SwipeLabPhase = "accuracy_check";
  private wordIndex = 0;
  private retryingInvalid = false;
  private feedback: { top1: string; correct: boolean } | null = null;
  private feedbackUntilMs: number | null = null;
  private showGazeDot = false;
  private statusLine: string | null = null;
  private gazePx: { x: number; y: number } | null = null;
  private lastFacePresent = false;
  private lastError: string | null = null;
  private decoderReady = false;
  private decodeInFlight = false;
  private sampleTimesMs: number[] = [];
  private keyboardAccuracyMedianDeg: number | null = null;

  private selfcalState: OnlineAffineState = identityOnlineAffine();
  private oracleState: OnlineAffineState = identityOnlineAffine();
  private wordRows: SwipeLabWordRow[] = [];
  private affineSnapshots: SwipeLabAffineSnapshot[] = [];
  private traces: SwipeLabTraceRow[] = [];

  private buffer: SwipeLabRegionSample[] = [];
  private swipeEntryIndex = 0;
  private disposed = false;
  private queue: SwipeLabGazePointIn[] = [];
  private draining = false;
  private uiDirtyCallback: (() => void) | null = null;

  private decodeImpl: (
    trace: GazeTrace,
  ) => Promise<{ candidates: import("../decoder/types").DecoderV2Candidate[]; latencyMs: number }> =
    (trace) =>
      this.decoder.decode({
        t_ms: Array.from(trace.t_ms),
        x_deg: Array.from(trace.x_deg),
        y_deg: Array.from(trace.y_deg),
      });

  constructor(options: {
    plane: PlaneBounds;
    ctx: AngularGeometryContext;
    physical: PhysicalDisplayConfig;
    appGitSha?: string;
    calibrationSource?: "full" | "saved+refresh";
    refreshMedianDeg?: number | null;
    windowGeo?: WindowGeometrySnapshot | null;
    skipAccuracyCheck?: boolean;
    skipFullscreenGate?: boolean;
    devicePixelRatio?: number;
  }) {
    this.geometryAlign = alignKeyboardGeometry({
      plane: options.plane,
      viewportWidth: options.plane.width,
      viewportHeight: options.plane.height,
      viewportOriginX: options.plane.left,
      viewportOriginY: options.plane.top,
      devicePixelRatio:
        options.devicePixelRatio ??
        (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1),
    });
    this.localPlane = this.geometryAlign.localPlane;
    this.geo = computeSwipeLabGeometryPx(
      this.localPlane.width,
      this.localPlane.height,
    );
    this.angularCtx = resolveAngularCtx(
      options.physical,
      this.localPlane,
      options.ctx,
    );
    this.keysDeg = letterKeyCentresFromGeometry({
      letters: this.geo.letters.map((k) => ({
        ...k,
        kind: "letter" as const,
      })),
      plane: this.localPlane,
      ctx: options.ctx,
      physical: options.physical,
    });
    this.appGitSha = options.appGitSha ?? "unknown";
    this.calibrationSource = options.calibrationSource ?? "full";
    this.refreshMedianDeg = options.refreshMedianDeg ?? null;
    this.words = swipeLabWordList();

    const gate = options.skipFullscreenGate
      ? { ok: true, reason: null }
      : swipeLabFullscreenGate(options.plane, options.windowGeo ?? null);
    this.fullscreenOk = gate.ok;
    if (!gate.ok) {
      this.phase = "fullscreen_blocked";
      this.statusLine = gate.reason;
      return;
    }

    if (options.skipAccuracyCheck) {
      this.phase = "lab";
      this.armWord();
    } else {
      this.phase = "accuracy_check";
      this.armAccuracyCheck();
    }
  }

  setUiDirtyCallback(cb: (() => void) | null): void {
    this.uiDirtyCallback = cb;
  }

  private markDirty(): void {
    this.uiDirtyCallback?.();
  }

  setShowGazeDot(show: boolean): void {
    this.showGazeDot = show;
    this.markDirty();
  }

  toggleGazeDot(): void {
    this.showGazeDot = !this.showGazeDot;
    this.markDirty();
  }

  async initDecoder(timeoutMs = 15_000): Promise<void> {
    if (!this.fullscreenOk) return;
    const timed = new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error("decoder init timed out")),
        timeoutMs,
      );
    });
    try {
      await Promise.race([
        this.decoder.init({ keys: this.keysDeg }),
        timed,
      ]);
      this.decoderReady = true;
      this.lastError = null;
    } catch (err) {
      this.decoderReady = false;
      this.lastError =
        err instanceof Error
          ? `decoder error: ${err.message}`
          : "decoder error";
    }
    this.markDirty();
  }

  /** Test hook. */
  setDecodeImpl(
    impl: (
      trace: GazeTrace,
    ) => Promise<{
      candidates: import("../decoder/types").DecoderV2Candidate[];
      latencyMs: number;
    }>,
  ): void {
    this.decodeImpl = impl;
  }

  markDecoderReadyForTest(): void {
    this.decoderReady = true;
  }

  getGeometry(): SwipeLabGeometryPx {
    return this.geo;
  }

  getKeysDeg(): KeyCentreMap {
    return this.keysDeg;
  }

  getSelfcalState(): OnlineAffineState {
    return this.selfcalState;
  }

  getOracleState(): OnlineAffineState {
    return this.oracleState;
  }

  pushGazePoint(point: SwipeLabGazePointIn): void {
    if (this.disposed || !this.fullscreenOk) return;
    this.queue.push(point);
    void this.drainQueue();
  }

  confirmAccuracySpace(tMs = performance.now()): void {
    if (this.phase !== "accuracy_check") return;
    this.accuracy.confirmSpace(tMs);
    const snap = this.accuracy.getSnapshot();
    this.statusLine = snap.instruction;
    if (snap.phase === "done") {
      this.keyboardAccuracyMedianDeg = snap.medianErrDeg;
      this.phase = "lab";
      this.armWord();
    }
    this.markDirty();
  }

  getUiState(): SwipeLabUiState {
    const word = this.words[this.wordIndex] ?? null;
    const hz = this.samplesPerSecond();
    return {
      phase: this.phase,
      promptWord:
        this.phase === "lab" || this.phase === "feedback"
          ? (word?.word ?? null)
          : null,
      wordIndex: this.wordIndex,
      wordTotal: this.words.length,
      practice: word?.practice ?? false,
      feedback: this.feedback,
      statusLine: this.statusLine,
      gazePx: this.gazePx,
      showGazeDot: this.showGazeDot,
      accuracy:
        this.phase === "accuracy_check" ? this.accuracy.getSnapshot() : null,
      geometry: this.geo,
      diagnostics: {
        decoderReady: this.decoderReady,
        decodeInFlight: this.decodeInFlight,
        samplesPerSecond: hz,
        facePresent: this.lastFacePresent,
        calibrationSource: this.calibrationSource,
        refreshMedianDeg: this.refreshMedianDeg,
        keyboardAccuracyMedianDeg: this.keyboardAccuracyMedianDeg,
        regionPhase: this.regions.getSnapshot().phase,
        lastError: this.lastError,
        geometryAlign: this.geometryAlign,
      },
    };
  }

  buildBundle(): SwipeLabBundle {
    return {
      schemaVersion: 1,
      task: "05.4",
      createdAtMs: Date.now(),
      appGitSha: this.appGitSha,
      calibrationSource: this.calibrationSource,
      keyboardCheckMedianDeg: this.keyboardAccuracyMedianDeg,
      refreshMedianDeg: this.refreshMedianDeg,
      practiceWordCount: SWIPE_LAB_PRACTICE_COUNT,
      scoredWordCount: SWIPE_LAB_SCORED_COUNT,
      words: structuredClone(this.wordRows),
      totals: computeSwipeLabTotals(this.wordRows),
      affinesEvery10: structuredClone(this.affineSnapshots),
      traces: structuredClone(this.traces),
    };
  }

  dispose(): void {
    this.disposed = true;
    this.decoder.dispose();
    this.uiDirtyCallback = null;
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

  private armWord(): void {
    this.regions.reset();
    this.buffer = [];
    this.retryingInvalid = false;
    const word = this.words[this.wordIndex];
    this.statusLine = word
      ? word.practice
        ? `Practice ${this.wordIndex + 1}/${SWIPE_LAB_PRACTICE_COUNT}: look at the word, then swipe`
        : `Word ${this.wordIndex - SWIPE_LAB_PRACTICE_COUNT + 1}/${SWIPE_LAB_SCORED_COUNT}`
      : null;
    this.markDirty();
  }

  private samplesPerSecond(): number {
    const now = this.sampleTimesMs[this.sampleTimesMs.length - 1];
    if (now == null) return 0;
    const windowMs = 1000;
    const cutoff = now - windowMs;
    let n = 0;
    for (let i = this.sampleTimesMs.length - 1; i >= 0; i -= 1) {
      if (this.sampleTimesMs[i]! < cutoff) break;
      n += 1;
    }
    return n;
  }

  private async drainQueue(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length && !this.disposed) {
        const point = this.queue.shift()!;
        this.processPoint(point);
      }
    } finally {
      this.draining = false;
    }
  }

  private processPoint(point: SwipeLabGazePointIn): void {
    this.sampleTimesMs.push(point.tMs);
    if (this.sampleTimesMs.length > 120) this.sampleTimesMs.shift();
    this.lastFacePresent = point.facePresent;

    const localPx = planeNormToPx(point.planeNorm, {
      left: 0,
      top: 0,
      width: this.localPlane.width,
      height: this.localPlane.height,
    });
    this.gazePx = { x: localPx.x, y: localPx.y };
    const deg = planeNormToDegrees(point.planeNorm, this.localPlane, this.angularCtx);

    if (this.phase === "accuracy_check") {
      this.accuracy.pushSample({
        tMs: point.tMs,
        xDeg: deg.x_deg,
        yDeg: deg.y_deg,
      });
      const snap = this.accuracy.getSnapshot();
      this.statusLine = snap.instruction;
      if (snap.phase === "done") {
        this.keyboardAccuracyMedianDeg = snap.medianErrDeg;
        this.phase = "lab";
        this.armWord();
      }
      this.markDirty();
      return;
    }

    if (this.phase === "feedback") {
      if (
        this.feedbackUntilMs != null &&
        point.tMs >= this.feedbackUntilMs
      ) {
        this.feedback = null;
        this.feedbackUntilMs = null;
        this.advanceWord();
      }
      this.markDirty();
      return;
    }

    if (this.phase !== "lab" || this.decodeInFlight) {
      this.markDirty();
      return;
    }

    const sample: SwipeLabRegionSample = {
      tMs: point.tMs,
      xPx: localPx.x,
      yPx: localPx.y,
      xDeg: deg.x_deg,
      yDeg: deg.y_deg,
      facePresent: point.facePresent,
    };
    this.buffer.push(sample);

    for (const ev of this.regions.step(this.geo, sample)) {
      if (ev.type === "swipe_start") {
        this.swipeEntryIndex = ev.entryIndex;
      } else if (ev.type === "swipe_end") {
        void this.finishSwipe(ev.lastInsideIndex);
      } else if (ev.type === "swipe_invalid") {
        void this.handleInvalid("too_long");
      }
    }
    this.markDirty();
  }

  private async finishSwipe(lastInsideIndex: number): Promise<void> {
    const word = this.words[this.wordIndex];
    if (!word) return;
    const start = Math.max(0, this.swipeEntryIndex);
    const end = Math.min(this.buffer.length - 1, lastInsideIndex);
    const slice = this.buffer.slice(start, end + 1);
    const trace: GazeTrace = {
      t_ms: slice.map((s) => s.tMs),
      x_deg: slice.map((s) => s.xDeg),
      y_deg: slice.map((s) => s.yDeg),
    };
    const fixations = detectFixationsFromTrace(trace, {
      minDurationMs: V2_30_PARAMS.min_duration_ms,
      dispersionDeg: V2_30_PARAMS.dispersion_deg,
      smoothSamples: V2_30_PARAMS.smooth_samples,
    });
    if (fixations.length < INTERACTION.swipeLabMinFixations) {
      await this.handleInvalid("too_few_fixations");
      return;
    }

    this.decodeInFlight = true;
    this.markDirty();
    try {
      const triple = await decodeSwipeLabTriple({
        trace,
        target: word.word,
        keys: this.keysDeg,
        decode: this.decodeImpl,
        selfcalState: this.selfcalState,
        oracleState: this.oracleState,
      });
      this.selfcalState = triple.selfcalState;
      this.oracleState = triple.oracleState;

      const pack = (v: typeof triple.static) => ({
        top1: v.top1,
        top3: v.top3,
        targetRank: v.targetRank,
        decodeLatencyMs: v.decodeLatencyMs,
      });
      const row: SwipeLabWordRow = {
        target: word.word,
        length: word.word.length,
        frequencyRank: word.frequencyRank,
        durationMs:
          slice.length > 1
            ? slice[slice.length - 1]!.tMs - slice[0]!.tMs
            : 0,
        sampleCount: slice.length,
        fixationCount: fixations.length,
        valid: true,
        practice: word.practice,
        static: pack(triple.static),
        selfcal: pack(triple.selfcal),
        oracle: pack(triple.oracle),
      };
      this.wordRows.push(row);
      this.traces.push({
        target: word.word,
        points: slice.map(
          (s): SwipeLabTracePoint => ({
            tMs: s.tMs,
            xDeg: s.xDeg,
            yDeg: s.yDeg,
          }),
        ),
      });

      const scoredDone = this.wordRows.filter((r) => !r.practice && r.valid)
        .length;
      if (scoredDone > 0 && scoredDone % 10 === 0) {
        this.affineSnapshots.push({
          afterWordIndex: scoredDone,
          selfcal: [...this.selfcalState.matrix],
          oracle: [...this.oracleState.matrix],
        });
      }

      const top1 = triple.selfcal.top1 ?? "—";
      const correct = triple.selfcal.targetRank === 1;
      this.feedback = { top1, correct };
      this.phase = "feedback";
      this.feedbackUntilMs =
        (slice[slice.length - 1]?.tMs ?? performance.now()) +
        INTERACTION.swipeLabFeedbackMs;
      this.statusLine = correct ? `✓ ${top1}` : `✗ ${top1}`;
      this.buffer = [];
      this.regions.reset();
    } catch (err) {
      this.lastError =
        err instanceof Error ? err.message : "decode failed";
    } finally {
      this.decodeInFlight = false;
      this.markDirty();
    }
  }

  private async handleInvalid(
    reason: "too_few_fixations" | "too_long",
  ): Promise<void> {
    const word = this.words[this.wordIndex];
    if (!word) return;
    if (!this.retryingInvalid) {
      this.retryingInvalid = true;
      this.statusLine =
        reason === "too_long"
          ? "Swipe too long — try again"
          : "Too few fixations — try again";
      this.buffer = [];
      this.regions.reset();
      this.markDirty();
      return;
    }
    // Second invalid → record and advance.
    this.wordRows.push({
      target: word.word,
      length: word.word.length,
      frequencyRank: word.frequencyRank,
      durationMs: 0,
      sampleCount: 0,
      fixationCount: 0,
      valid: false,
      practice: word.practice,
      static: null,
      selfcal: null,
      oracle: null,
    });
    this.retryingInvalid = false;
    this.buffer = [];
    this.regions.reset();
    this.advanceWord();
  }

  private advanceWord(): void {
    this.wordIndex += 1;
    if (this.wordIndex >= this.words.length) {
      this.phase = "complete";
      this.statusLine = "Swipe lab complete — export when ready.";
      this.markDirty();
      return;
    }
    this.phase = "lab";
    this.armWord();
  }
}
