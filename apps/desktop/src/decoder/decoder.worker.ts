/**
 * Decoder module worker (Task 05.3): loads the lexicon same-origin (offline)
 * and runs DecoderV2 off the main thread. Protocol: {@link HostToDecoder} /
 * {@link DecoderToHost}; requests are handled strictly in arrival order.
 */

/// <reference lib="webworker" />

import { DecoderService, type HostToDecoder } from "./decoderService";

export type { DecoderToHost, HostToDecoder } from "./decoderService";

declare const self: DedicatedWorkerGlobalScope;

const service = new DecoderService(async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`lexicon fetch failed (${res.status}): ${url}`);
  return res.text();
});

let queue: Promise<void> = Promise.resolve();

self.onmessage = (ev: MessageEvent<HostToDecoder>) => {
  const msg = ev.data;
  queue = queue.then(async () => {
    self.postMessage(await service.handle(msg));
  });
};
