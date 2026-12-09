import { useEffect, useLayoutEffect, useRef } from "react";

/** Always-current ref for a value (avoids effect deps on changing callbacks). */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  // Layout effects of the whole tree run before any passive effect, so effects
  // and event handlers always see the value from the latest committed render.
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Run once on mount. */
export function useMountEffect(fn: () => void | (() => void)): void {
  const fnRef = useLatest(fn);
  useEffect(() => fnRef.current(), [fnRef]);
}
