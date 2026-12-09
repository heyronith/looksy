import { useEffect, useState } from "react";
import type { MeterSnapshot } from "../capture/captureController";
import type { MetersRef } from "./types";

export const METERS_UI_INTERVAL_MS = 200;

/**
 * Throttled (~5 Hz) view of the latest meters. The capture pipeline writes
 * into `metersRef` at frame rate; only components calling this hook (MeterHud,
 * PositionOverlay, PositionScreen, PauseOverlay) re-render, and only on the
 * 200 ms tick (plus an immediate sync on mount so overlays never flash blank).
 */
export function useMetersUi(metersRef: MetersRef): MeterSnapshot | null {
  const [metersUi, setMetersUi] = useState<MeterSnapshot | null>(null);
  useEffect(() => {
    const sync = () => {
      const next = metersRef.current;
      setMetersUi((prev) => (prev === next ? prev : next));
    };
    const t0 = window.setTimeout(sync, 0);
    const id = window.setInterval(sync, METERS_UI_INTERVAL_MS);
    return () => {
      window.clearTimeout(t0);
      window.clearInterval(id);
    };
  }, [metersRef]);
  return metersUi;
}
