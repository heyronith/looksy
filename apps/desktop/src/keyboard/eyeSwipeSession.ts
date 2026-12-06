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

export type EyeSwipeMode = "free" | "typing_test";

export type GazePointIn = {
  tMs: number;
  planeNorm: { x: number; y: number };
  facePresent: boolean;
};

export type EyeSwipeUiState = {
  text: string;
  candidates: string[];
  prompt: string | null;
  pad: KeyRectPx | null;
  dwellTargetId: string | null;
  dwellProgress: number;
  gazePx: { x: number; y: number } | null;
  statusLine: string | null;
  phase: "keyboard" | "complete";
};

export class EyeSwipeSession {
  private text = "";
  private candidates: string[] = [];
  private reverse = new ReverseCrossingMachine();
  private candidateMachine = new CandidateReplaceMachine();
  private decoder = new DecoderClient();
  private geo: KeyboardGeometryPx;
  private plane: PlaneBounds;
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
  private phase: "keyboard" | "complete" = "keyboard";
  private appGitSha: string;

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

  constructor(options: {
    viewportWidth: number;
    viewportHeight: number;
    plane: PlaneBounds;
    ctx: AngularGeometryContext;
    physical: PhysicalDisplayConfig;
    mode: EyeSwipeMode;
    appGitSha?: string;
  }) {
    this.geo = computeKeyboardGeometryPx(
      options.viewportWidth,
      options.viewportHeight,
    );
    this.plane = options.plane;
    this.angularCtx = resolveAngularCtx(
      options.physical,
      options.plane,
      options.ctx,
    );
    this.mode = options.mode;
    this.appGitSha = options.appGitSha ?? "unknown";
    this.keysDeg = letterKeyCentresFromGeometry({
      letters: this.geo.letters,
      plane: options.plane,
      ctx: options.ctx,
      physical: options.physical,
    });
    if (options.mode === "typing_test") {
      this.phrases = [...practicePhrases(), ...scoredPhrases()];
      this.armPhrase();
    }
  }

  /** Override decoder for tests (e.g. slow mock). */
  setDecodeImpl(
    fn: (
      trace: { t_ms: number[]; x_deg: number[]; y_deg: number[] },
    ) => Promise<{ candidates: DecoderV2Candidate[]; latencyMs: number }>,
  ): void {
    this.decodeImpl = fn;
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

  async initDecoder(): Promise<void> {
    await this.decoder.init({ keys: this.keysDeg });
  }

  dispose(): void {
    this.queue = [];
    this.decoder.dispose();
  }

  getUiState(): EyeSwipeUiState {
    const snap = this.reverse.getSnapshot();
    return {
      text: this.text,
      candidates: this.candidates,
      prompt:
        this.mode === "typing_test" && this.phraseIndex < this.phrases.length
          ? `${this.practiceDone ? "Phrase" : "Practice"} ${this.practiceDone ? this.phraseIndex - PRACTICE_PHRASE_COUNT + 1 : this.phraseIndex + 1}: ${this.phrases[this.phraseIndex]}`
          : null,
      pad: snap.pad,
      dwellTargetId: snap.dwellTargetId,
      dwellProgress: snap.dwellProgress,
      gazePx: this.gazePx,
      statusLine: this.statusLine,
      phase: this.phase,
    };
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
    if (this.phase !== "keyboard") {
      this.samplesProcessed += 1;
      return;
    }
    const px = planeNormToPx(options.planeNorm, this.plane);
    this.gazePx = px;
    const deg = planeNormToDegrees(
      options.planeNorm,
      this.plane,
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

    // Reverse-crossing updates the moving median; candidates use smoothed px.
    const events = this.reverse.step(this.geo, sample);
    for (const e of events) {
      this.handleEvent(e, options.tMs);
    }
    // Task 05.3e: suspend candidate-bar replacement during a reverse-crossing gesture.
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
    this.decodeInFlight = true;
    this.markUiDirty();
    try {
      const { candidates, latencyMs } = await this.decodeImpl(trace);
      this.decodeLatencies.push(latencyMs);
      this.applyDecode(candidates, samples);
    } catch (err) {
      this.statusLine =
        err instanceof Error ? err.message.slice(0, 120) : "decode failed";
    } finally {
      this.decodeInFlight = false;
      this.markUiDirty();
    }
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
      },
    };
  }
}
