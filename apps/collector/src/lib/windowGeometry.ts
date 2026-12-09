/** Browser window geometry snapshot (collector — no Tauri). */
export type WindowGeometrySnapshot = {
  outerX: number;
  outerY: number;
  outerWidth: number;
  outerHeight: number;
  innerWidth: number;
  innerHeight: number;
  scaleFactor: number;
  fullscreen: boolean;
  decorations: boolean;
};

export function readBrowserWindowGeometry(): WindowGeometrySnapshot {
  return {
    outerX: window.screenX,
    outerY: window.screenY,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scaleFactor: window.devicePixelRatio || 1,
    fullscreen: !!document.fullscreenElement,
    decorations: true,
  };
}
