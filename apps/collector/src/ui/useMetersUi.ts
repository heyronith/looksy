import { useEffect, useState } from "react";
import type { MeterSnapshot } from "../capture/captureController";
import type { MetersRef } from "./types";

export const METERS_UI_INTERVAL_MS = 200;

/**
 * Throttled (~5 Hz) view of the latest meters. The capture pipeline writes
 * into `metersRef` at frame rate; only components calling this hook (MeterHud,
 * PositionOverlay, PositionScreen) re-render, and only on the 200 ms tick.
 */
export function useMetersUi(metersRef: MetersRef): MeterSnapshot | null {
  const [metersUi, setMetersUi] = useState<MeterSnapshot | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = metersRef.current;
      setMetersUi((prev) => (prev === next ? prev : next));
    }, METERS_UI_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [metersRef]);
  return metersUi;
}
