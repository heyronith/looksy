import { useEffect, useRef, useState, type RefObject } from "react";
import { readTestFlags, scaledMs } from "../../lib/testFlags";
import { useLatest, useMountEffect } from "../hooks";
import { useMetersUi } from "../useMetersUi";
import type { MetersRef } from "../types";
import { PositionOverlay } from "./PositionOverlay";

export function PositionScreen(props: {
  videoRef: RefObject<HTMLVideoElement | null>;
  metersRef: MetersRef;
  onStartCapture: () => void;
  onRetry: () => void;
  onContinue: () => void;
  captureError: string | null;
  verifyShort?: boolean;
}) {
  const meters = useMetersUi(props.metersRef);
  const [ready, setReady] = useState(false);
  const started = useRef(false);
  const onStartRef = useLatest(props.onStartCapture);
  const [flags] = useState(() => readTestFlags());

  useMountEffect(() => {
    if (started.current) return;
    started.current = true;
    onStartRef.current();
  });

  const positionReady =
    !props.captureError &&
    Boolean(
      meters?.allGreen ||
        (props.verifyShort &&
          meters?.faceCentreNormX != null &&
          (meters.liveHz ?? 0) >= 20),
    );
  const needMs = scaledMs(props.verifyShort ? 600 : 2000, flags);

  useEffect(() => {
    if (!positionReady) {
      const t = window.setTimeout(() => setReady(false), 0);
      return () => window.clearTimeout(t);
    }
    const since = performance.now();
    const id = window.setInterval(() => {
      if (performance.now() - since >= needMs) {
        setReady(true);
        window.clearInterval(id);
      }
    }, Math.min(100, Math.max(10, needMs / 4)));
    return () => window.clearInterval(id);
  }, [positionReady, needMs]);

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
          <PositionOverlay metersRef={props.metersRef} videoRef={props.videoRef} />
          <div
            data-testid="meter-values"
            style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--fg-dim)" }}
          >
            face {meters?.faceOk ? "ok" : "—"} · dist{" "}
            {meters?.distanceMm?.toFixed(0) ?? "—"}mm · bright{" "}
            {meters?.eyeBrightness?.toFixed(0) ?? "—"} · contrast{" "}
            {meters?.eyeContrast?.toFixed(0) ?? "—"}
          </div>
          <button
            className="btn"
            data-primary
            type="button"
            disabled={!ready || !positionReady}
            onClick={props.onContinue}
          >
            Continue
          </button>
        </>
      )}
    </div>
  );
}
