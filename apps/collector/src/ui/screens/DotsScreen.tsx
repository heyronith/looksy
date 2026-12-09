import { useEffect, useRef, useState } from "react";
import type { CaptureController } from "../../capture/captureController";
import { scaledMs, type TestFlags } from "../../lib/testFlags";
import { useScreenEntry } from "../acceptance";
import { useLatest } from "../hooks";
import { DOT_POSITIONS } from "../types";

const CLEAR_DOT_TAG = {
  dotIndex: null,
  dotTargetNormX: null,
  dotTargetNormY: null,
  dotTargetPxX: null,
  dotTargetPxY: null,
  dotTargetMmX: null,
  dotTargetMmY: null,
  dotPhase: null,
  dotPaintPerfMs: null,
} as const;

/**
 * 13-dot check. The loop effect depends only on primitives
 * (`fast`, `timeScale`, `phaseKey`); everything else is read from refs so a
 * parent re-render can never restart the sequence. While `frozen` the loop
 * does not advance (the current dwell/glide restarts once unfrozen).
 */
export function DotsScreen(props: {
  phaseKey: "dots" | "dots2";
  fast: boolean;
  timeScale: number;
  flags: TestFlags;
  frozen: boolean;
  capture: CaptureController | null;
  pxPerMm: number | null;
  onDone: () => void;
}) {
  useScreenEntry(props.phaseKey);
  const { fast, timeScale, phaseKey } = props;
  const [i, setI] = useState(0);
  const [progress, setProgress] = useState(0);
  const [pos, setPos] = useState<{ x: number; y: number }>({
    x: DOT_POSITIONS[0]![0],
    y: DOT_POSITIONS[0]![1],
  });
  const boxRef = useRef<HTMLDivElement>(null);
  const frozenRef = useLatest(props.frozen);
  const captureRef = useLatest(props.capture);
  const pxPerMmRef = useLatest(props.pxPerMm);
  const flagsRef = useLatest(props.flags);
  const onDoneRef = useLatest(props.onDone);

  useEffect(() => {
    let cancelled = false;
    const f: TestFlags = { ...flagsRef.current, timeScale };
    const dwellMs = scaledMs(fast ? 350 : 1200, f);
    const glideMs = scaledMs(fast ? 80 : 300, f);

    const nextFrame = () =>
      new Promise<number>((r) => requestAnimationFrame((t) => r(t)));
    const waitUnfrozen = async () => {
      while (!cancelled && frozenRef.current) await nextFrame();
    };
    /** Resolves after the just-committed React state has been painted. */
    const afterPaint = async () => {
      await nextFrame();
      await nextFrame();
      return performance.now();
    };

    const tagTarget = (
      idx: number,
      target: readonly [number, number],
      dotPhase: "dwell" | "glide",
      paintPerfMs: number,
    ) => {
      const rect = boxRef.current?.getBoundingClientRect();
      const pxX = rect ? rect.left + target[0] * rect.width : null;
      const pxY = rect ? rect.top + target[1] * rect.height : null;
      const ppm = pxPerMmRef.current;
      captureRef.current?.setTag({
        phase: phaseKey,
        dotIndex: idx,
        dotTargetNormX: target[0],
        dotTargetNormY: target[1],
        dotTargetPxX: pxX,
        dotTargetPxY: pxY,
        dotTargetMmX: pxX != null && ppm ? pxX / ppm : null,
        dotTargetMmY: pxY != null && ppm ? pxY / ppm : null,
        dotPhase,
        dotPaintPerfMs: paintPerfMs,
      });
    };

    /**
     * Run one dwell/glide segment. If a freeze interrupts it, wait for the
     * unfreeze and run the segment again from the start.
     */
    const segment = async (
      kind: "dwell" | "glide",
      idx: number,
      from: readonly [number, number],
      to: readonly [number, number],
      durMs: number,
    ) => {
      for (;;) {
        await waitUnfrozen();
        if (cancelled) return;
        if (kind === "dwell") {
          setI(idx);
          setPos({ x: to[0], y: to[1] });
          setProgress(0);
        } else {
          setPos({ x: from[0], y: from[1] });
        }
        const paintMs = await afterPaint();
        if (cancelled) return;
        if (frozenRef.current) continue;
        tagTarget(idx, to, kind === "dwell" ? "dwell" : "glide", paintMs);

        let elapsed = 0;
        let last = performance.now();
        let interrupted = false;
        while (elapsed < durMs) {
          await nextFrame();
          if (cancelled) return;
          if (frozenRef.current) {
            interrupted = true;
            break;
          }
          const tNow = performance.now();
          elapsed += Math.min(tNow - last, 100);
          last = tNow;
          const t = Math.min(1, elapsed / durMs);
          if (kind === "dwell") setProgress(t);
          else
            setPos({
              x: from[0] + (to[0] - from[0]) * t,
              y: from[1] + (to[1] - from[1]) * t,
            });
        }
        if (!interrupted) return;
      }
    };

    const run = async () => {
      for (let d = 0; d < DOT_POSITIONS.length; d++) {
        const target = DOT_POSITIONS[d]!;
        await segment("dwell", d, target, target, dwellMs);
        if (cancelled) return;
        if (d < DOT_POSITIONS.length - 1) {
          const next = DOT_POSITIONS[d + 1]!;
          await segment("glide", d + 1, target, next, glideMs);
          if (cancelled) return;
        }
      }
      captureRef.current?.setTag({ ...CLEAR_DOT_TAG });
      if (!cancelled) onDoneRef.current();
    };
    void run();
    return () => {
      cancelled = true;
      // useLatest ref (always current), not a DOM node.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      captureRef.current?.setTag({ ...CLEAR_DOT_TAG });
    };
  }, [fast, timeScale, phaseKey, flagsRef, frozenRef, captureRef, pxPerMmRef, onDoneRef]);

  const scale = 1 - progress * 0.85;
  return (
    <div
      className="screen"
      ref={boxRef}
      data-testid="dots-screen"
      style={{ position: "relative" }}
    >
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
