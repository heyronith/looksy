import canonicalQwerty from "@looksy-fixtures/qwerty_us_layout_v1.json";
import { parseKeyboardLayoutV1 } from "./contracts";
import type { KeyboardLayout } from "./types";

/**
 * Canonical US QWERTY layout from the shared fixture.
 * Do not hand-author a second geometry here — edit the fixture (Rust embeds the same file).
 */
export function loadCanonicalQwertyLayout(): KeyboardLayout {
  return parseKeyboardLayoutV1(canonicalQwerty);
}
