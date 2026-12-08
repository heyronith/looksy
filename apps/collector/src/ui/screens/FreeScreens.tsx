import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { CaptureController } from "../../capture/captureController";
import type { CollectorKeyboardGeometry } from "../../geometry/collectorKeyboard";
import { scaledMs, type TestFlags } from "../../lib/testFlags";
import {
  freePracticeWords,
  freeScoredItems,
  isPhraseWord,
  type FreeItem,
} from "../../session/sessionPlan";
import type { CollectorSessionList } from "../../words/generatedLists";
import { useScreenEntry } from "../acceptance";
import { useLatest } from "../hooks";
import { sleep } from "../timing";
import type { FreeProgress } from "../types";
import { KeyboardView } from "./KeyboardView";

const DEMO_WORD = "home";

/**
 * Free-block demo: a ghost dot visits the real key centres of the demo word's
 * letters (needs the live keyboard geometry).
 */
export function FreeDemoScreen(props: {
  geo: CollectorKeyboardGeometry;
  flags: TestFlags;
  frozen: boolean;
  onDone: () => void;
}) {
  useScreenEntry("free_demo");
  const { frozen } = props;
  const timeScale = props.flags.timeScale;
  const [letter, setLetter] = useState(-1);
  const flagsRef = useLatest(props.flags);
  const onDoneRef = useLatest(props.onDone);

  // Frozen → stop; unfrozen → replay from the top.
  useEffect(() => {
    if (frozen) return;
    let cancelled = false;
    const f: TestFlags = { ...flagsRef.current, timeScale };
    const total = scaledMs(10000, f);
    const perLetter = total / DEMO_WORD.length;
    const run = async () => {
      await sleep(Math.min(scaledMs(400, f), perLetter));
      for (let li = 0; li < DEMO_WORD.length; li++) {
        if (cancelled) return;
        setLetter(li);
        await sleep(perLetter);
      }
      if (cancelled) return;
      onDoneRef.current();
    };
    void run();
    return () => {
      cancelled = true;
      setLetter(-1);
    };
  }, [frozen, timeScale, flagsRef, onDoneRef]);

  return (
    <div className="screen" data-testid="free-demo-screen">
      <p className="prompt">{DEMO_WORD}</p>
      <p style={{ color: "var(--fg-dim)" }}>
        press Space, look at each letter in turn, press Space
      </p>
      <div className={`space-icon${letter >= 0 ? " rec" : ""}`}>
        <span className="dot" />
      </div>
      <KeyboardView
        geo={props.geo}
        lit={null}
        ring={0}
        ghost={letter >= 0 ? (DEMO_WORD[letter] ?? null) : null}
      />
    </div>
  );
}

export function FreeScreen(props: {
  geo: CollectorKeyboardGeometry;
  session: CollectorSessionList | undefined;
  prog: FreeProgress;
  setProg: Dispatch<SetStateAction<FreeProgress>>;
  capture: CaptureController | null;
  flags: TestFlags;
  frozen: boolean;
  redoWord: boolean;
  shortVerify: boolean;
  longVerify: boolean;
  onToast: (m: string) => void;
  onDone: () => void;
}) {
  useScreenEntry("free");
  const { prog, frozen, shortVerify, longVerify, session } = props;
  const timeScale = props.flags.timeScale;
  const acceptance = props.flags.acceptance;
  /** Auto Space cadence for verify/long/acceptance harnesses. */
  const auto = shortVerify || longVerify || acceptance;

  const practice = useMemo<FreeItem[]>(
    () => (session ? freePracticeWords(session) : []),
    [session],
  );
  // Production / acceptance: ALL remaining free words + ALL 10 phrases.
  const scoredAll = useMemo<FreeItem[]>(
    () => (session ? freeScoredItems(session) : []),
    [session],
  );
  const longItems = useMemo<FreeItem[]>(
    () =>
      session
        ? [
            ...session.free.slice(0, 30),
            ...scoredAll.filter(isPhraseWord).slice(0, 15),
          ]
        : [],
    [session, scoredAll],
  );
  // Acceptance + production scored path: full free list. verifyShort = practice only.
  const items = shortVerify
    ? practice
    : longVerify
      ? longItems
      : prog.practiceDone
        ? scoredAll
        : practice;
  const item = items[prog.wordIdx];
  const itemId = item?.id ?? null;
  const awaitingReady = !auto && !prog.practiceDone && !item;
  // Do not treat end-of-practice as done while acceptance auto-Ready is pending.
  const finished =
    !item && (prog.practiceDone || shortVerify || longVerify);
  // Acceptance still tags practice vs scored correctly.
  const isPractice = shortVerify || longVerify ? true : !prog.practiceDone;
  const recording = prog.recording;

  const captureRef = useLatest(props.capture);
  const flagsRef = useLatest(props.flags);
  const setProgRef = useLatest(props.setProg);
  const onToastRef = useLatest(props.onToast);
  const onDoneRef = useLatest(props.onDone);
  const doneOnce = useRef(false);
  const itemRef = useLatest(item);

  // Tag the capture with the current word.
  useEffect(() => {
    const it = itemRef.current;
    if (!it) return;
    captureRef.current?.setTag({
      phase: "free",
      wordId: it.id,
      practice: isPractice,
      highlightKey: null,
    });
  }, [itemId, isPractice, props.capture, itemRef, captureRef]);

  // Acceptance: auto-advance past practice → Ready without a click.
  useEffect(() => {
    if (!acceptance || prog.practiceDone) return;
    if (prog.wordIdx < practice.length) return;
    setProgRef.current((p) => ({
      ...p,
      practiceDone: true,
      wordIdx: 0,
      recording: false,
    }));
  }, [acceptance, prog.practiceDone, prog.wordIdx, practice.length, setProgRef]);

  // Auto Space cadence (verify / long / acceptance). Stops while frozen.
  useEffect(() => {
    if (!auto || !itemId || frozen) return;
    const f: TestFlags = { ...flagsRef.current, timeScale };
    // Acceptance needs ≥~2 frames/word at ~30 Hz after time-scale (≈70ms+).
    const dwell = scaledMs(
      longVerify ? 7500 : acceptance ? 2000 : 700,
      f,
    );
    captureRef.current?.pulseEvent("space");
    setProgRef.current((p) => ({ ...p, recording: true }));
    const t = window.setTimeout(() => {
      captureRef.current?.pulseEvent("space");
      setProgRef.current((p) => ({
        ...p,
        recording: false,
        wordIdx: p.wordIdx + 1,
      }));
    }, dwell);
    return () => window.clearTimeout(t);
  }, [
    itemId,
    auto,
    longVerify,
    acceptance,
    frozen,
    timeScale,
    flagsRef,
    captureRef,
    setProgRef,
  ]);

  // Manual Space / R handling.
  useEffect(() => {
    if (auto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        if (frozen) return;
        if (awaitingReady) {
          setProgRef.current((p) => ({
            ...p,
            practiceDone: true,
            wordIdx: 0,
            recording: false,
          }));
          return;
        }
        if (!itemRef.current) return;
        captureRef.current?.pulseEvent("space");
        if (!recording) {
          setProgRef.current((p) => ({ ...p, recording: true }));
        } else {
          setProgRef.current((p) => ({
            ...p,
            recording: false,
            wordIdx: p.wordIdx + 1,
          }));
        }
        return;
      }
      if (e.code === "Enter" && awaitingReady && !frozen) {
        e.preventDefault();
        setProgRef.current((p) => ({
          ...p,
          practiceDone: true,
          wordIdx: 0,
          recording: false,
        }));
        return;
      }
      if (e.key.toLowerCase() === "r" && recording && !frozen) {
        captureRef.current?.pulseEvent("r");
        onToastRef.current("marked, retype");
        setProgRef.current((p) => ({ ...p, recording: false }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recording, frozen, auto, awaitingReady, itemRef, captureRef, setProgRef, onToastRef]);

  // Block finished.
  useEffect(() => {
    if (!finished || doneOnce.current) return;
    doneOnce.current = true;
    onDoneRef.current();
  }, [finished, onDoneRef]);

  if (awaitingReady) {
    return (
      <div className="screen" data-testid="free-screen">
        <button
          className="btn"
          data-primary
          type="button"
          onClick={() =>
            props.setProg((p) => ({
              ...p,
              practiceDone: true,
              wordIdx: 0,
              recording: false,
            }))
          }
        >
          Ready?
        </button>
      </div>
    );
  }

  if (!item) return null;
  const phrase = isPhraseWord(item) ? item : null;

  return (
    <div className="screen" data-testid="free-screen" data-word-id={item.id}>
      <p style={{ color: "var(--fg-dim)", fontSize: 13 }}>
        Look at each letter as if typing. Press Space when done.
      </p>
      {phrase ? (
        <p className="prompt">
          {phrase.phrase.split(/\s+/).map((w, i) => (
            <span key={i}>
              {i > 0 ? " " : null}
              <span className={i === phrase.phraseWordIndex ? "current" : undefined}>
                {w}
              </span>
            </span>
          ))}
        </p>
      ) : (
        <p className="prompt">{item.word}</p>
      )}
      <div className={`space-icon${recording ? " rec" : ""}`} data-recording={recording}>
        <span className="dot" />
      </div>
      <KeyboardView geo={props.geo} lit={null} ring={0} />
      {props.redoWord ? (
        <p style={{ color: "var(--warn)" }}>Resumed — redo this word</p>
      ) : isPractice && !auto ? (
        <p style={{ color: "var(--fg-dim)" }}>Practice</p>
      ) : null}
    </div>
  );
}
