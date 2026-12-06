/**
 * Host for eye-swipe keyboard / typing-test after C4 calibration (Task 05.3a).
 * Gaze is pushed from the video pump via session ref — not React state.
 */

import { useEffect, useRef, useState } from "react";
import { EyeSwipeKeyboard } from "./EyeSwipeKeyboard";
import {
  EyeSwipeSession,
  type EyeSwipeMode,
  type EyeSwipeUiState,
} from "./eyeSwipeSession";
import {
  buildTypingTestExport,
  typingTestExportJson,
  typingTestPassesAggregateGuard,
} from "./typingTestExport";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";

type Props = {
  mode: EyeSwipeMode;
  viewportWidth: number;
  viewportHeight: number;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
  appGitSha: string;
  /** Parent holds this ref and pushes GazeEngine points into the session. */
  sessionRef: React.MutableRefObject<EyeSwipeSession | null>;
  showGazeDot: boolean;
  onToggleGazeDot: () => void;
  onExit: () => void;
  onExportTypingTest?: (json: string) => Promise<void>;
};

const EMPTY_UI: EyeSwipeUiState = {
  text: "",
  candidates: [],
  prompt: null,
  pad: null,
  dwellTargetId: null,
  dwellProgress: 0,
  gazePx: null,
  statusLine: "Loading decoder…",
  phase: "keyboard",
};

export function EyeSwipeHost({
  mode,
  viewportWidth,
  viewportHeight,
  plane,
  ctx,
  physical,
  appGitSha,
  sessionRef,
  showGazeDot,
  onToggleGazeDot,
  onExit,
  onExportTypingTest,
}: Props) {
  const localSession = useRef<EyeSwipeSession | null>(null);
  const dirtyRef = useRef(false);
  const [ui, setUi] = useState<EyeSwipeUiState>(EMPTY_UI);
  const [ready, setReady] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  useEffect(() => {
    const session = new EyeSwipeSession({
      viewportWidth,
      viewportHeight,
      plane,
      ctx,
      physical,
      mode,
      appGitSha,
    });
    localSession.current = session;
    sessionRef.current = session;
    session.setUiDirtyCallback(() => {
      dirtyRef.current = true;
    });
    let cancelled = false;
    void (async () => {
      try {
        await session.initDecoder();
        if (!cancelled) {
          setReady(true);
          dirtyRef.current = true;
        }
      } catch (err) {
        if (!cancelled) {
          setUi((u) => ({
            ...u,
            statusLine:
              err instanceof Error
                ? err.message.slice(0, 160)
                : "decoder init failed",
          }));
        }
      }
    })();
    return () => {
      cancelled = true;
      session.setUiDirtyCallback(null);
      session.dispose();
      if (sessionRef.current === session) sessionRef.current = null;
      localSession.current = null;
    };
  }, [
    viewportWidth,
    viewportHeight,
    plane,
    ctx,
    physical,
    mode,
    appGitSha,
    sessionRef,
  ]);

  // UI at most once per animation frame.
  useEffect(() => {
    if (!ready) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      const s = localSession.current;
      if (s) setUi(s.getUiState());
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  async function onExport() {
    const bundle = localSession.current?.buildTypingTestBundle();
    if (!bundle || !onExportTypingTest) return;
    const payload = buildTypingTestExport({ bundle });
    const json = typingTestExportJson(payload);
    if (!typingTestPassesAggregateGuard(json)) {
      setExportNote("Export blocked by aggregate guard.");
      return;
    }
    await onExportTypingTest(json);
    setExportNote("Typing-test export saved.");
  }

  return (
    <>
      <EyeSwipeKeyboard
        viewportWidth={viewportWidth}
        viewportHeight={viewportHeight}
        text={ui.text}
        candidates={ui.candidates}
        prompt={ui.prompt}
        showGazeDot={showGazeDot}
        gazePx={ui.gazePx}
        pad={ui.pad}
        dwellTargetId={ui.dwellTargetId}
        dwellProgress={ui.dwellProgress}
        statusLine={ui.statusLine}
      />
      <div
        style={{
          position: "fixed",
          top: 8,
          right: 12,
          zIndex: 10001,
          display: "flex",
          gap: 8,
        }}
      >
        <button type="button" className="ghost-btn" onClick={onToggleGazeDot}>
          Gaze dot {showGazeDot ? "on" : "off"}
        </button>
        {mode === "typing_test" && ui.phase === "complete" ? (
          <button
            type="button"
            className="ghost-btn"
            onClick={() => void onExport()}
          >
            Export test
          </button>
        ) : null}
        <button type="button" className="ghost-btn" onClick={onExit}>
          Exit
        </button>
      </div>
      {exportNote ? (
        <p
          style={{
            position: "fixed",
            bottom: 36,
            left: 16,
            zIndex: 10001,
            opacity: 0.8,
          }}
        >
          {exportNote}
        </p>
      ) : null}
    </>
  );
}
