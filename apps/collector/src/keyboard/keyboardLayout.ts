/**
 * Minimal key rect type for collector (ported from desktop keyboardLayout).
 */
export type KeyId = string;
export type KeyRectPx = {
  id: KeyId;
  label: string;
  kind: "letter" | "action" | "pad";
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
};
