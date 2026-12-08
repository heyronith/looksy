/** Chrome-only gate for collector (Task 06.0). */
export function isChrome(): boolean {
  if (typeof navigator === "undefined") return true; // tests
  const ua = navigator.userAgent;
  const isChromium = /\bChrome\//.test(ua) || /\bCriOS\//.test(ua);
  const isEdge = /\bEdg\//.test(ua);
  const isOpera = /\bOPR\//.test(ua);
  return isChromium && !isEdge && !isOpera;
}
