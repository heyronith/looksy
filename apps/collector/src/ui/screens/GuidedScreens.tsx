import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { CaptureController } from "../../capture/captureController";
import type { CollectorKeyboardGeometry } from "../../geometry/collectorKeyboard";
import { scaledMs, type TestFlags } from "../../lib/testFlags";
import {
  guidedPracticeWords,
  guidedScoredWordsForSpeed,
} from "../../session/sessionPlan";
import type { CollectorSessionList } from "../../words/generatedLists";
import { useScreenEntry } from "../acceptance";
import { useLatest } from "../hooks";
import { nextFrame, sleep } from "../timing";
import { SPEEDS, type GuidedProgress } from "../types";
import { KeyboardView } from "./KeyboardView";

export function GuidedDemoScreen(props: {
  speedMs: number;
  flags: TestFlags;
  frozen: boolean;
  onDone: () => void;
}) {
  useScreenEntry("guided_demo");
  const { speedMs, frozen } = props;
  const timeScale = props.flags.timeScale;
  const [demoLetter, setDemoLetter] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const flagsRef = useLatest(props.flags);
  const onDoneRef = useLatest(props.onDone);
  const word = "cat";

  // Frozen → stop; unfrozen → replay the demo from the top.
  useEffect(() => {
    if (frozen) return;
    let cancelled = false;
    const f: TestFlags = { ...flagsRef.current, timeScale };
    const run = async () => {
      for (let li = 0; li < word.length; li++) {
        if (cancelled) return;
        setDemoLetter(li);
        await sleep(scaledMs(speedMs, f));
      }
      for (const n of [3, 2, 1]) {
        if (cancelled) return;
        setCountdown(n);
        await sleep(scaledMs(1000, f));
      }
      if (cancelled) return;
      setCountdown(null);
      onDoneRef.current();
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [speedMs, frozen, timeScale, flagsRef, onDoneRef]);

  return (
    <div className="screen" data-testid="guided-demo-screen">
      <p className="prompt">
        {word.split("").map((ch, i) => (
          <span key={i} className={i === demoLetter ? "current" : undefined}>
            {ch}
          </span>
        ))}
      </p>
      {countdown != null ? (
        <p style={{ fontSize: 72 }} data-testid="demo-countdown">
          {countdown}
        </p>
      ) : (
        <p style={{ color: "var(--fg-dim)" }}>Demo · {speedMs} ms/letter</p>
      )}
    </div>
  );
}

export function GuidedScreen(props: {
  geo: CollectorKeyboardGeometry;
  session: CollectorSessionList | undefined;
  prog: GuidedProgress;
  setProg: Dispatch<SetStateAction<GuidedProgress>>;
  capture: CaptureController | null;
  flags: TestFlags;
  frozen: boolean;
  redoWord: boolean;
  shortVerify: boolean;
  longVerify: boolean;
  onSpeedComplete: () => void;
}) {
  useScreenEntry("guided");
  const { prog, frozen, shortVerify, longVerify, session } = props;
  const timeScale = props.flags.timeScale;
  const acceptance = props.flags.acceptance;
  const autoReady = shortVerify || longVerify || acceptance;

  const practice = session ? guidedPracticeWords(session) : [];
  const scored = session ? guidedScoredWordsForSpeed(session, prog.speedIdx) : [];
  const longList = session
    ? session.guided.slice(0, Math.min(120, session.guided.length))
    : [];
  // Acceptance + production: practice then per-speed scored. verifyShort = practice only.
  const list = shortVerify
    ? practice
    : longVerify
      ? longList
      : prog.practiceDone
        ? scored
        : practice;
  const word = list[prog.wordIdx];
  const wordId = word?.id ?? null;
  const isPractice = shortVerify || longVerify ? true : !prog.practiceDone;
  const speedMs = shortVerify
    ? 300
    : longVerify
      ? 450
      : (SPEEDS[prog.speedIdx] ?? 450);
  const awaitingReady = !autoReady && !prog.practiceDone && !word;

  const [ring, setRing] = useState(1);
  const wordRef = useLatest(word);
  const captureRef = useLatest(props.capture);
  const flagsRef = useLatest(props.flags);
  const setProgRef = useLatest(props.setProg);
  const onCompleteRef = useLatest(props.onSpeedComplete);
  const completedKey = useRef<number | null>(null);

  // Letter loop for the current word. Primitive deps only; restarts the same
  // word from its first letter after a freeze (pause / rest / fullscreen).
  useEffect(() => {
    const w = wordRef.current;
    if (!w) return;
    if (frozen) {
      captureRef.current?.setTag({ highlightKey: null });
      return;
    }
    let cancelled = false;
    const f: TestFlags = { ...flagsRef.current, timeScale };
    const letters = w.word.split("");
    const cap = captureRef.current;
    cap?.setTag({
      phase: "guided",
      wordId: w.id,
      practice: isPractice,
      highlightKey: letters[0] ?? null,
    });
    const run = async () => {
      for (let li = 0; li < letters.length; li++) {
        if (cancelled) return;
        setProgRef.current((p) => ({ ...p, letterIdx: li }));
        await nextFrame();
        await nextFrame();
        if (cancelled) return;
        cap?.setTag({
          highlightKey: letters[li]!,
          highlightPaintPerfMs: performance.now(),
          wordId: w.id,
          practice: isPractice,
          phase: "guided",
        });
        const start = performance.now();
        const dur = scaledMs(speedMs, f);
        for (;;) {
          await nextFrame();
          if (cancelled) return;
          const t = Math.min(1, (performance.now() - start) / dur);
          setRing(1 - t);
          if (t >= 1) break;
        }
      }
      await sleep(scaledMs(shortVerify ? 200 : longVerify ? 400 : 1000, f));
      if (cancelled) return;
      setProgRef.current((p) => ({
        ...p,
        wordIdx: p.wordIdx + 1,
        letterIdx: 0,
      }));
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    wordId,
    speedMs,
    frozen,
    isPractice,
    timeScale,
    shortVerify,
    longVerify,
    wordRef,
    captureRef,
    flagsRef,
    setProgRef,
  ]);

  // Acceptance: auto-advance past practice → Ready without a click.
  useEffect(() => {
    if (!acceptance || prog.practiceDone || prog.speedIdx !== 0) return;
    if (prog.wordIdx < practice.length) return;
    setProgRef.current((p) => ({
      ...p,
      practiceDone: true,
      wordIdx: 0,
      letterIdx: 0,
    }));
  }, [
    acceptance,
    prog.practiceDone,
    prog.speedIdx,
    prog.wordIdx,
    practice.length,
    setProgRef,
  ]);

  // Block finished — do not treat end-of-practice as done while waiting for Ready.
  const finished =
    !word && (prog.practiceDone || shortVerify || longVerify);
  useEffect(() => {
    if (!finished) return;
    if (completedKey.current === prog.speedIdx) return;
    completedKey.current = prog.speedIdx;
    onCompleteRef.current();
  }, [finished, prog.speedIdx, onCompleteRef]);

  if (awaitingReady) {
    return (
      <div className="screen" data-testid="guided-screen">
        <p className="prompt">…</p>
        <KeyboardView geo={props.geo} lit={null} ring={0} />
        <button
          className="btn"
          data-primary
          type="button"
          onClick={() =>
            props.setProg((p) => ({
              ...p,
              practiceDone: true,
              wordIdx: 0,
              letterIdx: 0,
            }))
          }
        >
          Ready?
        </button>
      </div>
    );
  }

  if (!word) return null;
  return (
    <div className="screen" data-testid="guided-screen" data-word-id={word.id}>
      <p className="prompt">
        {word.word.split("").map((ch, i) => (
          <span key={i} className={i === prog.letterIdx ? "current" : undefined}>
            {ch}
          </span>
        ))}
      </p>
      <KeyboardView
        geo={props.geo}
        lit={frozen ? null : (word.word[prog.letterIdx] ?? null)}
        ring={ring}
      />
      {props.redoWord ? (
        <p style={{ color: "var(--warn)" }}>Resumed — redo this word</p>
      ) : isPractice && !shortVerify && !longVerify ? (
        <p style={{ color: "var(--fg-dim)" }}>Practice (not scored)</p>
      ) : null}
    </div>
  );
}
