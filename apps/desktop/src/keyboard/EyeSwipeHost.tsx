/**
 * Host for eye-swipe keyboard / typing-test after C4 calibration (Task 05.3).
 */

import { useEffect, useRef, useState } from "react";
import { EyeSwipeKeyboard } from "./EyeSwipeKeyboard";
import { EyeSwipeSession, type EyeSwipeMode } from "./eyeSwipeSession";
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
  /** wet_refit plane-norm gaze stream */
  gaze:
    | {
        tMs: number;
        planeNorm: { x: number; y: number };
        facePresent: boolean;
      }
    | null;
  showGazeDot: boolean;
  onToggleGazeDot: () => void;
  onExit: () => void;
  onExportTypingTest?: (json: string) => Promise<void>;
};

export function EyeSwipeHost({
  mode,
  viewportWidth,
  viewportHeight,
  plane,
  ctx,
  physical,
  appGitSha,
  gaze,
  showGazeDot,
  onToggleGazeDot,
  onExit,
  onExportTypingTest,
}: Props) {
  const sessionRef = useRef<EyeSwipeSession | null>(null);
  const [ui, setUi] = useState({
    text: "",
    candidates: [] as string[],
    prompt: null as string | null,
    pad: null as import("./keyboardLayout").KeyRectPx | null,
    dwellTargetId: null as string | null,
    dwellProgress: 0,
    gazePx: null as { x: number; y: number } | null,
    statusLine: "Loading decoder…" as string | null,
    phase: "keyboard" as "keyboard" | "complete",
  });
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
    sessionRef.current = session;
    let cancelled = false;
    void (async () => {
      try {
        await session.initDecoder();
        if (!cancelled) {
          setReady(true);
          setUi(session.getUiState());
        }
      } catch (err) {
        if (!cancelled) {
          setUi((u) => ({
            ...u,
            statusLine:
              err instanceof Error ? err.message.slice(0, 160) : "decoder init failed",
          }));
        }
      }
    })();
    return () => {
      cancelled = true;
      session.dispose();
      sessionRef.current = null;
    };
  }, [
    viewportWidth,
    viewportHeight,
    plane,
    ctx,
    physical,
    mode,
    appGitSha,
  ]);

  useEffect(() => {
    if (!ready || !gaze || !sessionRef.current) return;
    void sessionRef.current.onGaze(gaze).then(setUi);
  }, [gaze, ready]);

  async function onExport() {
    const bundle = sessionRef.current?.buildTypingTestBundle();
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
          <button type="button" className="ghost-btn" onClick={() => void onExport()}>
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
