/** Chrome-only gate for collector (Task 06.0). */
export function isChrome(): boolean {
  if (typeof navigator === "undefined") return true; // tests
  const ua = navigator.userAgent;
  // Match Chrome/ and HeadlessChrome/ (Playwright CI); exclude Edge/Opera.
  const isChromium = /Chrome\//.test(ua) || /CriOS\//.test(ua);
  const isEdge = /\bEdg\//.test(ua);
  const isOpera = /\bOPR\//.test(ua);
  return isChromium && !isEdge && !isOpera;
}
